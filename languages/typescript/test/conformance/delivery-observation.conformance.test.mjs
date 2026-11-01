import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import Ajv2020 from 'ajv/dist/2020.js';
import { validateDatabaseCommand } from '../../src/kernel/bootstrap/command-carrier.mjs';
import { CLOSED_FRAME, OPENED_FRAME, admitDeliveryObservation, wellFormedDeliveryObservation }
  from '../../src/kernel/bootstrap/delivery-observation.mjs';
import { executeResidentEnvelope } from '../../src/kernel/bootstrap/entry.mjs';
import { runResidentDelivery } from '../../src/kernel/bootstrap/resident-delivery.mjs';

// The shared delivery observation sampling corpus
// (conformance/corpus/delivery-observation-sampling/vectors.v1.json): the
// admission decision and the envelope member check (S1, S10), then the frames,
// record counts, result lines and exits of resident deliveries (S2-S8) with a
// stub executor. Frames are checked against their declared schema.
const REPOSITORY_ROOT = new URL('../../../../', import.meta.url);
const readJson = name => JSON.parse(readFileSync(new URL(name, REPOSITORY_ROOT), 'utf8'));

const corpus = readJson('conformance/corpus/delivery-observation-sampling/vectors.v1.json');
const contract = readJson('kernel/contracts/cli/cli-invocation-contract.v1.json');
const operations = readJson('conformance/corpus/kernel/cli-invocation-contract.v1.json').authorities.operations;
const ajv = new Ajv2020({ strict: false, validateFormats: false });
const memberSchema = ajv.compile(readJson('kernel/schemas/delivery-observation.v1.schema.json'));
const frameSchema = ajv.compile(readJson('kernel/schemas/observation-stream-frame.v1.schema.json'));

function observeEnvelope(subject, vector) {
  const envelope = { deliveryType: 'sfx-command-delivery.v1', operation: 'observe',
    request: { object: 'capability', verb: 'observe', subject, input: {}, observationAltitudes: ['scenario'] } };
  if (Object.hasOwn(vector, 'observation') && vector.observationAbsent !== true)
    envelope.observation = structuredClone(vector.observation);
  return envelope;
}

test('delivery observation: the member schema and the admission check agree', () => {
  assert.deepEqual(contract.deliveryObservationSchema, readJson('kernel/schemas/delivery-observation.v1.schema.json'));
  assert.ok(contract.deliveryMembers.includes('observation'));
  for (const vector of corpus.admission) {
    if (vector.observationAbsent === true) continue;
    assert.equal(memberSchema(vector.observation), vector.expect.wellFormed, vector.vectorId);
    assert.equal(wellFormedDeliveryObservation(vector.observation), vector.expect.wellFormed, vector.vectorId);
  }
});

test('delivery observation: admission vectors decide the delivery, its sink and its frames', () => {
  for (const vector of corpus.admission) {
    const decision = admitDeliveryObservation(observeEnvelope('admission', vector),
      { processObservation: vector.processObservation, processSink: () => {}, channel: () => {} });
    assert.equal(decision.sampled, vector.expect.sampled, vector.vectorId);
    assert.equal(decision.framed, vector.expect.framed, vector.vectorId);
    assert.equal(decision.ref ?? null, vector.expect.ref, vector.vectorId);
    assert.equal(decision.observe !== undefined, decision.sampled, vector.vectorId);
  }
});

test('delivery observation: envelope validation refuses exactly the malformed members', () => {
  for (const vector of corpus.admission) {
    let refusal = null;
    try { validateDatabaseCommand(observeEnvelope('say-hello-world', vector), operations, contract); }
    catch (error) { refusal = error.message; }
    assert.equal(refusal, vector.expect.wellFormed === false ? 'DELIVERY_PROTOCOL_REJECTED' : null, vector.vectorId);
  }
});

const token = line => {
  const reference = typeof line.ref === 'string' ? `@${line.ref}` : '';
  if (line.observationType === OPENED_FRAME) return `opened${reference}`;
  if (line.observationType === CLOSED_FRAME) return `closed:${line.records}${reference}`;
  return 'record';
};

function stubbedEnvelope(step) {
  return async (envelope, delivery) => {
    if (step.behavior === 'begin-failure') {
      const error = new Error('LOCK_TIMEOUT: the model-write applock was not granted.');
      error.code = 'LOCK_TIMEOUT';
      throw error;
    }
    if (step.behavior === 'fatal') {
      const error = new Error('The resident session could not revert the declared impersonation.');
      Object.assign(error, { code: 'SESSION_POLICY_IMPERSONATION_NOT_REVERTIBLE', exitCode: 4, fatal: true });
      throw error;
    }
    for (let index = 0; index < (step.records ?? 0); index += 1) {
      delivery.observe?.({ observationType: 'fixture-record.v1', index,
        ...(Array.isArray(step.roots) ? { rootExecutionId: step.roots[index % step.roots.length] } : {}) });
    }
    if (step.behavior === 'execution-failure') {
      const error = new Error('DELIVERY_FIXTURE_FAILED: the fixture execution failed.');
      error.code = 'DELIVERY_FIXTURE_FAILED';
      throw error;
    }
    return { disposition: 'terminated', outcome: { subject: envelope.request.subject } };
  };
}

test('delivery observation: delivery vectors frame, count and close each sampled delivery', async () => {
  for (const vector of corpus.deliveries) {
    const channel = [];
    const output = [];
    const steps = [...vector.envelopes];
    const lines = vector.envelopes.map((step, index) =>
      JSON.stringify(observeEnvelope(step.subject ?? `delivery-${index}`, step)) + '\n');
    const exit = await runResidentDelivery({
      stdin: Readable.from(lines), stdout: { write: chunk => { output.push(chunk); return true; } }, timeoutMs: 5_000,
      observation: { processObservation: vector.processObservation, processSink: value => channel.push(value),
        channel: value => channel.push(value) },
      executeEnvelope: (envelope, delivery) => stubbedEnvelope(steps.shift())(envelope, delivery)
    });
    for (const line of channel) {
      if (line.observationType !== OPENED_FRAME && line.observationType !== CLOSED_FRAME) continue;
      assert.ok(frameSchema(line), `${vector.vectorId}: ${JSON.stringify(frameSchema.errors)}`);
      assert.ok(!Number.isNaN(Date.parse(line.observedAt)), vector.vectorId);
    }
    assert.deepEqual(channel.map(token), vector.expect.channel, vector.vectorId);
    assert.deepEqual(output.map(line => JSON.parse(line).disposition === 'failed' ? 'failed' : 'result'),
      vector.expect.lines, vector.vectorId);
    if (Array.isArray(vector.expect.equalLines))
      assert.equal(output[vector.expect.equalLines[0]], output[vector.expect.equalLines[1]], vector.vectorId);
    assert.equal(exit, vector.expect.exit, vector.vectorId);
  }
});

test('delivery observation: only a sampled resident delivery resolves the telemetry authority', async () => {
  const envelope = observeEnvelope('resident-conformance', {});
  const run = async ({ onObservation, declaredTelemetry }) => {
    let resolutions = 0;
    const session = { run: async invoke => invoke(async () => { throw new Error('RESIDENT_READ_RUNNER_REACHED'); }, {}, {}) };
    await assert.rejects(executeResidentEnvelope(envelope, {
      session, onObservation, declaredTelemetry, processEvidence: { spawnDeclared: undefined }, setupTime: 0,
      outputContext: {}, readTelemetry: async () => { resolutions += 1; return value => value; }
    }), error => error.message === 'RESIDENT_READ_RUNNER_REACHED');
    return resolutions;
  };
  const unsampled = admitDeliveryObservation({ ...envelope, observation: { sample: false } },
    { processObservation: true, processSink: () => {}, channel: () => {} });
  const sampled = admitDeliveryObservation({ ...envelope, observation: { sample: true } },
    { processObservation: false, processSink: () => {}, channel: () => {} });
  assert.equal(await run({ onObservation: unsampled.observe, declaredTelemetry: unsampled.sampled }), 0);
  assert.equal(await run({ onObservation: sampled.observe, declaredTelemetry: sampled.sampled }), 1);
});
