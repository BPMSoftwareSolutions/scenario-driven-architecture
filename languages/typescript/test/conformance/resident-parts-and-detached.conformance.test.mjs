import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { detachedEnvelope, runResidentDelivery } from '../../src/kernel/bootstrap/resident-delivery.mjs';
import { ENVELOPE_ID_MEMBER } from '../../src/kernel/bootstrap/delivery-transport.mjs';
import { readNodeMechanicRegistry, resolveSchedulerProviders } from '../../src/kernel/bootstrap/mechanic-registry.mjs';
import { residentBounds } from '../../src/kernel/bootstrap/runtime-configuration.mjs';

// Resident delivery R3 and R4, as every kernel replays them
// (conformance/corpus/resident-delivery/parts-and-detached.v1.json): a
// delivery's parts are written before its final answer, in order; a stream
// continues as new envelopes; a detached delivery runs after its starter
// answered and its answer reaches its then delivery. The test executor acts
// through the kernel's own part and detached-delivery providers.

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const corpus = JSON.parse(readFileSync(path.join(REPOSITORY_ROOT, 'conformance/corpus/resident-delivery/parts-and-detached.v1.json'), 'utf8'));

const named = name => ({ operation: 'capability invoke', request: { object: 'capability', verb: 'invoke', subject: name } });

// The detach action's declared request, with each named envelope built.
const detachRequest = action => ({ envelope: named(action.envelope),
  ...(action.continues === undefined ? {} : { continues: action.continues }),
  ...(action.afterMs === undefined ? {} : { afterMs: action.afterMs }),
  ...(action.then === undefined ? {} : { then: named(action.then) }) });

const observed = (line, member) => member === 'envelopeId' ? line[ENVELOPE_ID_MEMBER] ?? null
  : member === 'envelope' ? line.outcome?.envelope : line[member];

function matches(expected, actual, label) {
  for (const [member, value] of Object.entries(expected)) assert.deepEqual(observed(actual, member) ?? null, value, `${label}: ${member}`);
}

for (const vector of corpus.vectors) {
  test(`resident parts and detached deliveries: ${vector.vectorId}`, async () => {
    const providers = await resolveSchedulerProviders(REPOSITORY_ROOT, {});
    const part = providers['sda-kernel-delivery-part.v1'];
    const detach = providers['sda-kernel-detached-delivery.v1'];
    const lines = [];
    let pending = '';
    const ran = [];
    const started = {};
    const inputs = {};
    const exit = await runResidentDelivery({
      stdin: Readable.from([vector.input.map(item => JSON.stringify(detachedEnvelope(named(item.name), item.id)) + '\n').join('')]),
      stdout: { write: text => { pending += text; let end; while ((end = pending.indexOf('\n')) >= 0) { lines.push(JSON.parse(pending.slice(0, end))); pending = pending.slice(end + 1); } return true; } },
      timeoutMs: 60000,
      detachedDeliveries: vector.detachedDeliveries,
      sdaRoot: REPOSITORY_ROOT,
      openSession: () => ({ close: async () => {} }),
      executeEnvelope: async envelope => {
        const name = envelope.request.subject;
        ran.push(name);
        started[name] = lines.length;
        inputs[name] = envelope.request.input;
        for (const action of vector.actions[name] ?? []) {
          if (Object.hasOwn(action, 'part')) await part(structuredClone(action.part), {});
          if (action.detach !== undefined) await detach(detachRequest(action.detach), {});
          if (action.hold !== undefined) await new Promise(done => setTimeout(done, action.hold));
        }
        return { disposition: 'terminated', outcome: { envelope: name } };
      }
    });

    assert.equal(exit, vector.expect.exit);
    assert.equal(lines.length, vector.expect.lines.length, JSON.stringify(lines));
    vector.expect.lines.forEach((expected, index) => matches(expected, lines[index], `line ${index}`));
    assert.deepEqual(ran, vector.expect.ran);
    for (const [name, line] of Object.entries(vector.expect.startedAfterLine ?? {}))
      assert.ok(started[name] > line, `${name} began before line ${line} was written`);
    for (const [name, input] of Object.entries(vector.expect.inputs ?? {})) matches(input, inputs[name], name);
  });
}

test('resident parts and detached deliveries: outside a resident delivery both ports refuse', async () => {
  const providers = await resolveSchedulerProviders(REPOSITORY_ROOT, {});
  await assert.rejects(providers['sda-kernel-delivery-part.v1']('head', {}), error => error.message === 'DELIVERY_PART_NOT_BOUND');
  await assert.rejects(providers['sda-kernel-detached-delivery.v1']({ envelope: named('job') }, {}),
    error => error.message === 'DETACHED_DELIVERY_NOT_BOUND');
});

test('resident parts and detached deliveries: the built-in registry binds both ports by their overlay rules', async () => {
  const registry = await readNodeMechanicRegistry(REPOSITORY_ROOT);
  for (const mechanic of ['sda-kernel-delivery-part.v1', 'sda-kernel-detached-delivery.v1'])
    assert.ok(registry.overlayBindings.some(rule => rule.mechanicId === mechanic && rule.providerProfileId === mechanic), mechanic);
});

test('resident parts and detached deliveries: the detached bound is host configuration with its declared range', () => {
  // R4: resident.detachedDeliveries, an integer from 0 to 256; absent, none offered.
  assert.equal(residentBounds({}).detachedDeliveries, 0);
  assert.equal(residentBounds({ detachedDeliveries: 16 }).detachedDeliveries, 16);
  for (const refused of [{ detachedDeliveries: -1 }, { detachedDeliveries: 257 }])
    assert.throws(() => residentBounds(refused), error => error.message === 'RUNTIME_CONFIGURATION_REJECTED');
});
