import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { executeResidentEnvelope } from '../../src/kernel/bootstrap/entry.mjs';
import { MAXIMUM_RESIDENT_LINE_BYTES, readResidentLines, runResidentDelivery } from '../../src/kernel/bootstrap/resident-delivery.mjs';
import { residentBounds } from '../../src/kernel/bootstrap/runtime-configuration.mjs';

function envelope(subject) {
  return JSON.stringify({
    deliveryType: 'sfx-command-delivery.v1', operation: 'invoke',
    request: { object: 'capability', verb: 'invoke', subject }
  });
}

function collectingOutput() {
  const chunks = [];
  return { chunks, stdout: { write: chunk => { chunks.push(chunk); return true; } } };
}

test('two envelopes in one process produce two ordered compact lines and blanks are skipped', async () => {
  const { chunks, stdout } = collectingOutput();
  const observed = [];
  const teardowns = [];
  const code = await runResidentDelivery({
    stdin: Readable.from(['\uFEFF' + envelope('first') + '\r\n', '   \r\n', '\n', envelope('second') + '\n']),
    stdout, timeoutMs: 5_000, teardown: async () => { teardowns.push('teardown'); },
    executeEnvelope: async value => {
      observed.push(value.request.subject);
      return { disposition: 'terminated', outcome: { subject: value.request.subject } };
    }
  });
  assert.equal(code, 0);
  assert.deepEqual(observed, ['first', 'second']);
  assert.deepEqual(teardowns, ['teardown']);
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0], JSON.stringify({ disposition: 'terminated', outcome: { subject: 'first' } }) + '\n');
  assert.equal(chunks[1], JSON.stringify({ disposition: 'terminated', outcome: { subject: 'second' } }) + '\n');
  assert.equal(chunks[0].split('\n').length, 2, 'a resident result line is compact');
});

test('a trailing line without a newline is served and EOF exits 0', async () => {
  const { chunks, stdout } = collectingOutput();
  const observed = [];
  const code = await runResidentDelivery({
    stdin: Readable.from([envelope('only')]),
    stdout, timeoutMs: 5_000,
    executeEnvelope: async value => { observed.push(value.request.subject); return { disposition: 'terminated' }; }
  });
  assert.equal(code, 0);
  assert.deepEqual(observed, ['only']);
  assert.equal(chunks.length, 1);
});

test('empty input reaches EOF and exits 0 without output', async () => {
  const { chunks, stdout } = collectingOutput();
  const code = await runResidentDelivery({
    stdin: Readable.from([]), stdout, timeoutMs: 5_000,
    executeEnvelope: async () => { throw new Error('no envelope may execute'); }
  });
  assert.equal(code, 0);
  assert.deepEqual(chunks, []);
});

test('a protocol rejection writes a failure line and exits 2', async () => {
  for (const line of ['not json', JSON.stringify({ deliveryType: 'other.v1' }), '[]']) {
    const { chunks, stdout } = collectingOutput();
    const code = await runResidentDelivery({
      stdin: Readable.from([line + '\n']), stdout, timeoutMs: 5_000,
      executeEnvelope: async () => { throw new Error('no envelope may execute'); }
    });
    assert.equal(code, 2, line);
    assert.equal(chunks.length, 1, line);
    const failure = JSON.parse(chunks[0]);
    assert.equal(failure.disposition, 'failed');
    assert.equal(failure.errorCode, 'DELIVERY_PROTOCOL_REJECTED');
    assert.equal(failure.error.code, 'DELIVERY_PROTOCOL_REJECTED');
  }
});

test('an ordinary envelope failure writes the one-shot failure shape and the stream keeps serving', async () => {
  const { chunks, stdout } = collectingOutput();
  const error = new Error('CAPABILITY_INPUT_JSON_REJECTED: bad input');
  error.code = 'CAPABILITY_INPUT_JSON_REJECTED';
  const code = await runResidentDelivery({
    stdin: Readable.from([envelope('refused') + '\n', envelope('next') + '\n']), stdout, timeoutMs: 5_000,
    executeEnvelope: async value => {
      if (value.request.subject === 'refused') throw error;
      return { disposition: 'terminated', outcome: { subject: value.request.subject } };
    }
  });
  assert.equal(code, 0);
  assert.equal(chunks.length, 2);
  assert.deepEqual(JSON.parse(chunks[0]), {
    disposition: 'failed', errorCode: 'CAPABILITY_INPUT_JSON_REJECTED',
    error: { code: 'CAPABILITY_INPUT_JSON_REJECTED', message: 'CAPABILITY_INPUT_JSON_REJECTED: bad input' }
  });
  assert.equal(chunks[1], JSON.stringify({ disposition: 'terminated', outcome: { subject: 'next' } }) + '\n');
});

test('a fatal session condition writes the failure line and exits nonzero', async () => {
  const { chunks, stdout } = collectingOutput();
  const fatal = new Error('the declared impersonation returned no cookie');
  fatal.code = 'SESSION_POLICY_IMPERSONATION_NOT_REVERTIBLE';
  fatal.exitCode = 4;
  fatal.fatal = true;
  const code = await runResidentDelivery({
    stdin: Readable.from([envelope('fatal') + '\n', envelope('never') + '\n']), stdout, timeoutMs: 5_000,
    executeEnvelope: async () => { throw fatal; }
  });
  assert.equal(code, 4);
  assert.equal(chunks.length, 1);
  assert.equal(JSON.parse(chunks[0]).errorCode, 'SESSION_POLICY_IMPERSONATION_NOT_REVERTIBLE');
});

test('a timeout writes DELIVERY_TIMEOUT, tears down and exits 4', async () => {
  const { chunks, stdout } = collectingOutput();
  let tornDown = false;
  const code = await runResidentDelivery({
    stdin: Readable.from([envelope('slow') + '\n']), stdout, timeoutMs: 30,
    executeEnvelope: () => new Promise(() => {}),
    teardown: async () => { tornDown = true; }
  });
  assert.equal(code, 4);
  assert.equal(tornDown, true);
  const failure = JSON.parse(chunks[0]);
  assert.equal(failure.disposition, 'failed');
  assert.equal(failure.errorCode, 'DELIVERY_TIMEOUT');
  assert.equal(failure.error.code, 'DELIVERY_TIMEOUT');
});

test('the resident executor runs the envelope through the session read runner', async () => {
  const session = {
    run: async invoke => invoke(async () => { throw new Error('RESIDENT_READ_RUNNER_REACHED'); }, { pins: 1 }, {})
  };
  await assert.rejects(
    executeResidentEnvelope({ deliveryType: 'sfx-command-delivery.v1', operation: 'invoke',
      request: { object: 'capability', verb: 'invoke', subject: 'resident-conformance' } },
    { session, processEvidence: { spawnDeclared: undefined }, setupTime: 0, outputContext: {} }),
    error => error.message === 'RESIDENT_READ_RUNNER_REACHED');
});

test('a line over 8 MiB writes INPUT_TOO_LARGE and exits 2', async () => {
  const { chunks, stdout } = collectingOutput();
  const code = await runResidentDelivery({
    stdin: Readable.from(['x'.repeat(MAXIMUM_RESIDENT_LINE_BYTES + 1) + '\n']), stdout, timeoutMs: 5_000,
    executeEnvelope: async () => { throw new Error('no envelope may execute'); }
  });
  assert.equal(code, 2);
  const failure = JSON.parse(chunks[0]);
  assert.equal(failure.errorCode, 'INPUT_TOO_LARGE');
});

test("a host's declared line bound replaces 8 MiB, and a null bound reads any line", async () => {
  assert.equal(residentBounds({ concurrentEnvelopes: 2 }).maximumEnvelopeLineBytes, MAXIMUM_RESIDENT_LINE_BYTES);
  assert.equal(residentBounds({ maximumEnvelopeLineBytes: 16_777_216 }).maximumEnvelopeLineBytes, 16_777_216);
  assert.equal(residentBounds({ maximumEnvelopeLineBytes: null }).maximumEnvelopeLineBytes, null);
  for (const refused of [0, '8', 1.5, true])
    assert.throws(() => residentBounds({ maximumEnvelopeLineBytes: refused }),
      error => error.message === 'RUNTIME_CONFIGURATION_REJECTED');

  const { chunks, stdout } = collectingOutput();
  await runResidentDelivery({
    stdin: Readable.from(['x'.repeat(MAXIMUM_RESIDENT_LINE_BYTES + 1) + '\n']), stdout, timeoutMs: 5_000,
    maximumEnvelopeLineBytes: null, executeEnvelope: async () => ({ exit: 0 })
  });
  assert.notEqual(JSON.parse(chunks[0]).errorCode, 'INPUT_TOO_LARGE', 'a host that declares no bound has its line read whole');

  const line = 'y'.repeat(MAXIMUM_RESIDENT_LINE_BYTES + 4096);
  const lines = [];
  for await (const read of readResidentLines(Readable.from([line + '\n']), { maximumBytes: Infinity })) lines.push(read);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].length, line.length);
});
