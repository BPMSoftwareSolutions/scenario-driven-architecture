import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import Ajv2020 from 'ajv/dist/2020.js';
import { validateDatabaseCommand } from '../../src/kernel/bootstrap/command-carrier.mjs';
import { CLOSED_FRAME, OPENED_FRAME, admitDeliveryObservation }
  from '../../src/kernel/bootstrap/delivery-observation.mjs';
import { executeResidentEnvelope } from '../../src/kernel/bootstrap/entry.mjs';
import { createObservationChannel, observationBounds } from '../../src/kernel/bootstrap/observation-channel.mjs';
import { runResidentDelivery } from '../../src/kernel/bootstrap/resident-delivery.mjs';

// The shared delivery observation sampling corpus
// (conformance/corpus/delivery-observation-sampling/vectors.v1.json): the
// admission decision and the envelope refusal (S1, S10); the frames,
// counts, result lines and exits of resident deliveries through the real
// observation channel (S2-S8); and the channel's asynchronous emission with a
// stalled writer: execution and results never wait, a full queue drops and
// counts, the drain deadline holds (S11, S12). Frames are checked against
// their declared schema.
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

const takeEverything = Object.freeze({ record: () => true, frame: () => {} });

// The kernel's own verdict on each member is the conformance suite
// delivery-observation-well-formed.v1; this holds the contract's member schema
// to the same declared verdicts.
test('delivery observation: the member schema agrees with the declared verdicts', () => {
  assert.deepEqual(contract.deliveryObservationSchema, readJson('kernel/schemas/delivery-observation.v1.schema.json'));
  assert.ok(contract.deliveryMembers.includes('observation'));
  for (const vector of corpus.admission) {
    if (vector.observationAbsent === true) continue;
    assert.equal(memberSchema(vector.observation), vector.expect.wellFormed, vector.vectorId);
  }
});

test('delivery observation: admission vectors decide the delivery, its sink and its frames', () => {
  for (const vector of corpus.admission) {
    const decision = admitDeliveryObservation(observeEnvelope('admission', vector),
      { processObservation: vector.processObservation, processSink: () => true, channel: takeEverything });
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
  if (line.observationType === CLOSED_FRAME)
    return `closed:${line.records}${line.dropped > 0 ? `;dropped:${line.dropped}` : ''}${reference}`;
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

// A channel writer that blocks every write until it is released.
function gatedWriter({ open = false } = {}) {
  const written = [];
  let release;
  const gate = open ? Promise.resolve() : new Promise(resolve => { release = resolve; });
  return {
    write: async line => { await gate; written.push(line); },
    release: () => release?.(),
    channel: () => written.join('').split('\n').filter(Boolean).map(line => JSON.parse(line.slice('SFX_OBSERVATION '.length)))
  };
}

async function runDeliveries(vector, observationChannel, processObservation) {
  const output = [];
  const steps = [...vector.envelopes];
  const machineLine = value => 'SFX_OBSERVATION ' + JSON.stringify(value) + '\n';
  const channel = { record: value => observationChannel.record(machineLine(value)),
    frame: value => observationChannel.frame(machineLine(value)) };
  const exit = await runResidentDelivery({
    stdin: Readable.from(vector.envelopes.map((step, index) =>
      JSON.stringify(observeEnvelope(step.subject ?? `delivery-${index}`, step)) + '\n')),
    stdout: { write: chunk => { output.push(chunk); return true; } }, timeoutMs: 5_000,
    observation: { processObservation, processSink: channel.record, channel },
    executeEnvelope: (envelope, delivery) => stubbedEnvelope(steps.shift())(envelope, delivery)
  });
  return { exit, output };
}

const lineKinds = output => output.map(line => JSON.parse(line).disposition === 'failed' ? 'failed' : 'result');

function assertFrames(channel, vectorId) {
  for (const line of channel) {
    if (line.observationType !== OPENED_FRAME && line.observationType !== CLOSED_FRAME) continue;
    assert.ok(frameSchema(line), `${vectorId}: ${JSON.stringify(frameSchema.errors)}`);
    assert.ok(!Number.isNaN(Date.parse(line.observedAt)), vectorId);
  }
}

test('delivery observation: delivery vectors frame, count and close each sampled delivery', async () => {
  for (const vector of corpus.deliveries) {
    const writer = gatedWriter({ open: true });
    const observationChannel = createObservationChannel({ write: writer.write });
    const { exit, output } = await runDeliveries(vector, observationChannel, vector.processObservation);
    assert.equal(await observationChannel.drain(), true, vector.vectorId);
    const channel = writer.channel();
    assertFrames(channel, vector.vectorId);
    assert.deepEqual(channel.map(token), vector.expect.channel, vector.vectorId);
    assert.deepEqual(lineKinds(output), vector.expect.lines, vector.vectorId);
    if (Array.isArray(vector.expect.equalLines))
      assert.equal(output[vector.expect.equalLines[0]], output[vector.expect.equalLines[1]], vector.vectorId);
    assert.equal(exit, vector.expect.exit, vector.vectorId);
  }
});

test('delivery observation: channel vectors never wait on a stalled writer', async () => {
  for (const vector of corpus.channel) {
    const writer = gatedWriter();
    const observationChannel = createObservationChannel({ write: writer.write, bounds: vector.bounds });
    try {
      // Every delivery finishes and writes its result while the writer cannot
      // write a single line.
      const { exit, output } = await runDeliveries(vector, observationChannel, false);
      assert.deepEqual(lineKinds(output), vector.expect.linesWhileStalled, vector.vectorId);
      assert.equal(exit, vector.expect.exit, vector.vectorId);
      if (vector.neverReleased !== true) writer.release();
      assert.equal(await observationChannel.drain(), vector.expect.drained, vector.vectorId);
      if (Array.isArray(vector.expect.channel)) {
        const channel = writer.channel();
        assertFrames(channel, vector.vectorId);
        assert.deepEqual(channel.map(token), vector.expect.channel, vector.vectorId);
      }
    } finally { writer.release(); }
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
    { processObservation: true, processSink: () => true, channel: takeEverything });
  const sampled = admitDeliveryObservation({ ...envelope, observation: { sample: true } },
    { processObservation: false, processSink: () => true, channel: takeEverything });
  assert.equal(await run({ onObservation: unsampled.observe, declaredTelemetry: unsampled.sampled }), 0);
  assert.equal(await run({ onObservation: sampled.observe, declaredTelemetry: sampled.sampled }), 1);
});

test('delivery observation: the channel bounds are host configuration with declared ranges', () => {
  assert.equal(observationBounds(undefined), undefined);
  assert.deepEqual(observationBounds({ queueEvents: 64, queueBytes: 2048, drainDeadlineMs: 100 }),
    { queueEvents: 64, queueBytes: 2048, drainDeadlineMs: 100 });
  assert.deepEqual(observationBounds({ queueEvents: 7 }), { queueEvents: 7, queueBytes: 1048576, drainDeadlineMs: 2000 });
  for (const refused of [{ queueEvents: 0 }, { queueBytes: 63 }, { drainDeadlineMs: 60001 }, { queueEvents: '64' },
    { queueEvents: 1.5 }, { queue: 64 }, [], null]) {
    assert.throws(() => observationBounds(refused), /RUNTIME_CONFIGURATION_REJECTED/, JSON.stringify(refused));
  }
});
