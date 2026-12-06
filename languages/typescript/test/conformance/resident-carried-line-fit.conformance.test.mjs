import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { CARRIED_LINE_BYTES, fitAnswer, fitObservation, size } from '../../src/kernel/bootstrap/carried-line-fit.mjs';
import { MAXIMUM_RESIDENT_LINE_BYTES, runResidentDelivery } from '../../src/kernel/bootstrap/resident-delivery.mjs';
import { DELIVERY_TYPE, ENVELOPE_ID_MEMBER } from '../../src/kernel/bootstrap/delivery-transport.mjs';
import { createObservationChannel, machineRecordLine } from '../../src/kernel/bootstrap/observation-channel.mjs';

// Resident delivery R7, as every kernel replays it
// (conformance/corpus/resident-delivery/carried-line-fit.v1.json): an answer
// over the carried line is written without its execution record, an
// observation record over it as its identifying members, and either keeps
// what it would have written as byteLength. The resident output and the
// observation channel write through the same functions.

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const corpus = JSON.parse(readFileSync(path.join(REPOSITORY_ROOT, 'conformance/corpus/resident-delivery/carried-line-fit.v1.json'), 'utf8'));

// Compared member by member, in order.
const written = value => JSON.stringify(value);

test('resident carried line fit: the carried line is half the resident line', () => {
  assert.equal(CARRIED_LINE_BYTES, corpus.carriedLineBytes);
  assert.equal(CARRIED_LINE_BYTES, MAXIMUM_RESIDENT_LINE_BYTES / 2);
});

for (const [set, fit] of [['answers', fitAnswer], ['observations', fitObservation]]) {
  for (const vector of corpus[set]) {
    test(`resident carried line fit: ${set}: ${vector.vectorId}`, () => {
      assert.equal(size(vector.value), vector.size);
      const actual = fit(structuredClone(vector.value), vector.bound);
      assert.deepEqual(actual, vector.expect);
      assert.equal(written(actual), written(vector.expect));
    });
  }
}

const filler = bytes => 'x'.repeat(bytes);

test('resident carried line fit: the resident output writes an oversized answer without its execution record', async () => {
  let text = '';
  const exit = await runResidentDelivery({
    stdin: Readable.from([JSON.stringify({ deliveryType: DELIVERY_TYPE, operation: 'capability invoke',
      request: { object: 'capability', verb: 'invoke', subject: 'oversized' }, [ENVELOPE_ID_MEMBER]: 'env-1' }) + '\n']),
    stdout: { write: chunk => { text += chunk; return true; } },
    timeoutMs: 60000,
    openSession: () => ({ close: async () => {} }),
    executeEnvelope: async () => ({ disposition: 'terminated', outcome: { result: {
      disposition: 'completed', outcome: { status: 'VERIFIED' }, cellTestimony: [filler(CARRIED_LINE_BYTES)] } } })
  });

  assert.equal(exit, 0);
  assert.ok(text.endsWith('\n'));
  assert.equal(text.indexOf('\n'), text.length - 1, 'one line');
  assert.ok(Buffer.byteLength(text, 'utf8') < 1024, String(text.length));
  const line = JSON.parse(text);
  assert.equal(line[ENVELOPE_ID_MEMBER], 'env-1');
  assert.equal(line.disposition, 'terminated');
  assert.equal(line.truncated, true);
  assert.ok(line.byteLength > CARRIED_LINE_BYTES);
  assert.equal(line.outcome.result.outcome.status, 'VERIFIED');
  assert.equal(line.outcome.result.disposition, 'completed');
  assert.equal(Object.hasOwn(line.outcome.result, 'cellTestimony'), false);
});

test('resident carried line fit: the channel writes an oversized record as its identifying members', async () => {
  const lines = [];
  const channel = createObservationChannel({ write: async line => { lines.push(line); } });
  // Shortened before it is queued, so the record counts against the queue's
  // 1 MiB default as written.
  assert.equal(channel.record(machineRecordLine(
    { observationType: 'cell.completed', cellId: 'c1', payload: filler(CARRIED_LINE_BYTES) })), true);
  assert.equal(await channel.drain(), true);

  const text = lines.join('');
  assert.ok(text.startsWith('SFX_OBSERVATION '));
  const record = JSON.parse(text.slice('SFX_OBSERVATION '.length));
  assert.equal(record.observationType, 'cell.completed');
  assert.equal(record.cellId, 'c1');
  assert.equal(record.truncated, true);
  assert.ok(record.byteLength > CARRIED_LINE_BYTES);
  assert.equal(Object.hasOwn(record, 'payload'), false);
});
