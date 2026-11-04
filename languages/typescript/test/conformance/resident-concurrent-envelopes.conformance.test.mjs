import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { runResidentDelivery } from '../../src/kernel/bootstrap/resident-delivery.mjs';
import { DELIVERY_TYPE, ENVELOPE_ID_MEMBER } from '../../src/kernel/bootstrap/delivery-transport.mjs';
import { residentBounds } from '../../src/kernel/bootstrap/runtime-configuration.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvePlatformBinding } from '../../src/kernel/bootstrap/mechanic-registry.mjs';
import { DECLARED_READ_PORT_ID } from '../../src/kernel/bootstrap/declared-read-port.mjs';

const REPOSITORY_ROOT_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

// Resident delivery R2, as every kernel replays it
// (conformance/corpus/resident-delivery/concurrent-envelopes.v1.json): tagged
// envelopes run at once up to the declared bound, each on its own session, and
// each answer carries its id; an untagged envelope is served alone. The
// carrier is a test executor that holds an envelope as its vector says.

const REPOSITORY_ROOT = new URL('../../../../', import.meta.url);
const corpus = JSON.parse(readFileSync(new URL('conformance/corpus/resident-delivery/concurrent-envelopes.v1.json', REPOSITORY_ROOT), 'utf8'));

// The output the kernel writes, line by line, signalling each tagged answer.
function observedOutput() {
  const lines = [];
  const waiters = new Map();
  const signal = id => {
    if (!waiters.has(id)) { let resolve; const promise = new Promise(done => { resolve = done; }); waiters.set(id, { promise, resolve }); }
    return waiters.get(id);
  };
  let pending = '';
  const began = new Map();
  const beginning = name => {
    if (!began.has(name)) { let resolve; const promise = new Promise(done => { resolve = done; }); began.set(name, { promise, resolve }); }
    return began.get(name);
  };
  return {
    lines,
    written: id => signal(id).promise,
    began: name => beginning(name).promise,
    begin: name => beginning(name).resolve(),
    write(text) {
      pending += text;
      let end;
      while ((end = pending.indexOf('\n')) >= 0) {
        const line = JSON.parse(pending.slice(0, end));
        pending = pending.slice(end + 1);
        lines.push(line);
        if (typeof line[ENVELOPE_ID_MEMBER] === 'string') signal(line[ENVELOPE_ID_MEMBER]).resolve();
      }
      return true;
    }
  };
}

const line = declared => JSON.stringify({ deliveryType: DELIVERY_TYPE, operation: 'capability compile',
  request: { object: 'capability', verb: 'compile', subject: declared.name },
  ...(declared.id === undefined ? {} : { [ENVELOPE_ID_MEMBER]: declared.id }) }) + '\n';

for (const vector of corpus.vectors) {
  test(`resident concurrent envelopes: ${vector.vectorId}`, async () => {
    const output = observedOutput();
    let sessions = 0;
    const exit = await runResidentDelivery({
      stdin: Readable.from([vector.envelopes.map(line).join('')]),
      stdout: output,
      timeoutMs: vector.timeoutMs,
      concurrentEnvelopes: vector.bound,
      openSession: () => { sessions += 1; return { close: async () => {} }; },
      executeEnvelope: async envelope => {
        const name = envelope.request.subject;
        output.begin(name);
        const hold = vector.envelopes.find(item => item.name === name).hold;
        if (hold?.until !== undefined) await output.written(hold.until);
        if (hold?.untilStarted !== undefined) await output.began(hold.untilStarted);
        if (hold?.ms !== undefined) await new Promise(done => setTimeout(done, hold.ms).unref());
        return { disposition: 'terminated', outcome: { envelope: name } };
      }
    });

    assert.equal(exit, vector.expect.exit);
    assert.equal(output.lines.length, vector.expect.lines.length);
    vector.expect.lines.forEach((expected, index) => {
      const actual = output.lines[index];
      assert.equal(actual[ENVELOPE_ID_MEMBER] ?? null, expected.envelopeId);
      if (expected.disposition !== undefined) assert.equal(actual.disposition, expected.disposition);
      if (expected.errorCode !== undefined) assert.equal(actual.errorCode, expected.errorCode);
    });
    if (vector.expect.sessionsInFlight !== undefined) assert.equal(sessions, vector.expect.sessionsInFlight);
  });
}

test('resident concurrent envelopes: the bound is host configuration with its declared range', () => {
  // R2: resident.concurrentEnvelopes, an integer from 1 to 64; absent, one.
  assert.equal(residentBounds({}).concurrentEnvelopes, 1);
  assert.equal(residentBounds({ concurrentEnvelopes: 8 }).concurrentEnvelopes, 8);
  for (const refused of [{ concurrentEnvelopes: 0 }, { concurrentEnvelopes: 65 }, { other: 1 }, { concurrentEnvelopes: '2' }])
    assert.throws(() => residentBounds(refused), error => error.message === 'RUNTIME_CONFIGURATION_REJECTED');
});


test('resident concurrent envelopes: a provider module\'s state is seen by concurrent envelopes', async () => {
  // R1 under R2: two envelopes in flight at once resolve one host provider
  // module through the generic resolver, and each sees the other's count.
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sda-shared-state-'));
  try {
    const module = path.join(directory, 'shared-state-provider.mjs');
    fs.writeFileSync(module, 'let calls = 0;\nexport function read() {\n  calls += 1;\n  return { recordsets: [], calls };\n}\n');
    const providerAuthorityPath = path.join(directory, 'provider-authority.json');
    fs.writeFileSync(providerAuthorityPath, JSON.stringify({ eventPorts: [{ platformCapabilityId: DECLARED_READ_PORT_ID,
      kind: 'direct', invocation: 'configuration', providerModule: module, providerExport: 'read' }] }));
    const output = observedOutput();
    const seen = {};
    const exit = await runResidentDelivery({
      stdin: Readable.from([line({ name: 'a', id: 'a' }) + line({ name: 'b', id: 'b' })]),
      stdout: output,
      timeoutMs: 60000,
      concurrentEnvelopes: 2,
      openSession: () => ({ close: async () => {} }),
      executeEnvelope: async envelope => {
        const name = envelope.request.subject;
        const resolved = await resolvePlatformBinding({ platformCapabilityId: DECLARED_READ_PORT_ID },
          { sdaRoot: REPOSITORY_ROOT_PATH, providerAuthorityPath });
        seen[name] = (await resolved.mechanic({}, { readId: 'execution-delivery' }, {})).calls;
        if (name === 'a') await output.written('b');
        return { disposition: 'terminated', outcome: { envelope: name } };
      }
    });

    assert.equal(exit, 0);
    assert.deepEqual(Object.values(seen).sort(), [1, 2]);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
