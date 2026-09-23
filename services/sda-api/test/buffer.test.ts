import test from 'node:test';
import assert from 'node:assert/strict';
import { RunBuffer } from '../src/buffer.js';

test('cursors are monotonic and after is exclusive', () => {
  const buffer = new RunBuffer({ runId: 'run-1', now: () => new Date('2026-09-23T00:00:00.000Z') });
  const first = buffer.append('run.admitted', { object: 'capability' });
  const second = buffer.append('observation', { value: 2 });
  const third = buffer.append('run.exited', { exitCode: 0 });
  assert.deepEqual([first.cursor, second.cursor, third.cursor], [1, 2, 3]);
  assert.equal(buffer.latestCursor, 3);
  assert.equal(buffer.oldestCursor, 1);
  assert.equal(first.at, '2026-09-23T00:00:00.000Z');

  const page = buffer.after(1);
  assert.deepEqual(
    page.events.map((event) => event.cursor),
    [2, 3]
  );
  assert.equal(page.nextCursor, 3);
  assert.equal(page.latestCursor, 3);
  assert.equal(page.hasMore, false);
  assert.equal(page.gap, undefined);
});

test('an empty page keeps the caller cursor', () => {
  const buffer = new RunBuffer({ runId: 'run-2' });
  buffer.append('run.admitted', {});
  const page = buffer.after(1);
  assert.equal(page.events.length, 0);
  assert.equal(page.nextCursor, 1);
  assert.equal(page.latestCursor, 1);
  assert.equal(page.hasMore, false);
  assert.equal(page.gap, undefined);
});

test('kinds filter and limit report hasMore', () => {
  const buffer = new RunBuffer({ runId: 'run-3' });
  buffer.append('cell-execution-testimony.v1', { cell: 'a' });
  buffer.append('edge-execution-testimony.v1', { edge: 'a-b' });
  buffer.append('cell-execution-testimony.v1', { cell: 'b' });

  const cells = buffer.after(0, { kinds: ['cell-execution-testimony.v1'] });
  assert.deepEqual(
    cells.events.map((event) => event.cursor),
    [1, 3]
  );
  assert.equal(cells.nextCursor, 3);

  const limited = buffer.after(0, { limit: 2 });
  assert.deepEqual(
    limited.events.map((event) => event.cursor),
    [1, 2]
  );
  assert.equal(limited.nextCursor, 2);
  assert.equal(limited.hasMore, true);

  const tail = buffer.after(2, { limit: 2 });
  assert.deepEqual(
    tail.events.map((event) => event.cursor),
    [3]
  );
  assert.equal(tail.hasMore, false);
});

test('retention evicts oldest cursors and reports a gap', () => {
  const buffer = new RunBuffer({ runId: 'run-4', maxEvents: 2 });
  buffer.append('a', {});
  buffer.append('b', {});
  buffer.append('c', {});
  assert.equal(buffer.oldestCursor, 2);
  assert.equal(buffer.retainedEvents, 2);

  const fromStart = buffer.after(0);
  assert.deepEqual(fromStart.gap, { requestedAfter: 0, oldestCursor: 2 });
  assert.deepEqual(
    fromStart.events.map((event) => event.cursor),
    [2, 3]
  );

  const caughtUp = buffer.after(1);
  assert.equal(caughtUp.gap, undefined);
  assert.deepEqual(
    caughtUp.events.map((event) => event.cursor),
    [2, 3]
  );
});

test('oversized payloads become evidence references', () => {
  const buffer = new RunBuffer({ runId: 'run-5', payloadByteBound: 64 });
  const event = buffer.append('observation', { big: 'x'.repeat(200) });
  assert.equal(event.payload, null);
  assert.equal(event.truncated, true);
  assert.ok((event.byteLength ?? 0) > 64);
  assert.equal(event.evidenceRef?.ref, 'urn:sda-api:run-event:run-5:1');
  assert.equal(event.evidenceRef?.producer, 'sda-api-host');
  assert.equal(event.evidenceRef?.mediaType, 'application/json');
  assert.match(event.evidenceRef?.digest ?? '', /^sha256:[0-9a-f]{64}$/);
  assert.equal(event.evidenceRef?.size, event.byteLength);
  assert.deepEqual(buffer.references(), [event.evidenceRef]);
});

const KEY_FIELDS = [
  'cellId',
  'cellExecutionId',
  'rootExecutionId',
  'parentCellExecutionId',
  'edgeId',
  'destinationCellId',
  'sourceCellExecutionId',
  'semanticAddress',
  'disposition',
  'outcomeVariant',
  'cellAltitude',
  'logicalOrder',
  'selectedEdgeIds',
  'graphId',
  'canonicalGraphDigest'
] as const;

function keyedTestimony(): Record<string, unknown> {
  return {
    testimonyType: 'cell-execution-testimony.v1',
    cellId: 'cell:scenario:resolve-equity-market-price-evidence',
    cellExecutionId: 'execution:cell:1',
    rootExecutionId: 'execution:graph:resolve-equity-market-price-evidence',
    parentCellExecutionId: 'execution:cell:0',
    edgeId: 'edge:admitted:resolve-equity-market-price-evidence',
    destinationCellId: 'cell:scenario:resolve-equity-market-price-evidence',
    sourceCellExecutionId: 'execution:cell:0',
    semanticAddress: 'resolve-equity-market-price-evidence/scenario/price',
    disposition: 'completed',
    outcomeVariant: 'RESOLVED',
    cellAltitude: 'provider',
    logicalOrder: 42,
    selectedEdgeIds: ['edge:admitted:resolve-equity-market-price-evidence'],
    graphId: 'graph:resolve-equity-market-price-evidence',
    canonicalGraphDigest: 'sha256:c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00',
    inputShape: { positions: 'i'.repeat(2000) },
    outcomeShape: { prices: 'o'.repeat(2000) },
    providerEvidence: { request: 'p'.repeat(2000) }
  };
}

test('oversized payloads keep every key field and move shapes and providerEvidence behind the reference', () => {
  const buffer = new RunBuffer({ runId: 'run-keys', payloadByteBound: 256 });
  const testimony = keyedTestimony();
  const event = buffer.append('cell-execution-testimony.v1', testimony);
  assert.equal(event.truncated, true);
  assert.ok((event.byteLength ?? 0) > 256);
  assert.ok(event.evidenceRef);
  const payload = event.payload as Record<string, unknown>;
  assert.deepEqual(
    Object.keys(payload).sort(),
    [...KEY_FIELDS].sort()
  );
  for (const field of KEY_FIELDS) {
    assert.deepEqual(payload[field], testimony[field], `key field ${field} survives truncation`);
  }
  assert.equal(payload.inputShape, undefined);
  assert.equal(payload.outcomeShape, undefined);
  assert.equal(payload.providerEvidence, undefined);
  assert.equal(event.evidenceRef?.size, event.byteLength);
  assert.match(event.evidenceRef?.digest ?? '', /^sha256:[0-9a-f]{64}$/);
});

test('key fields survive even when they alone exceed the payload bound', () => {
  const buffer = new RunBuffer({ runId: 'run-keys-tiny', payloadByteBound: 64 });
  const testimony = keyedTestimony();
  const event = buffer.append('cell-execution-testimony.v1', testimony);
  assert.equal(event.truncated, true);
  const payload = event.payload as Record<string, unknown>;
  for (const field of KEY_FIELDS) {
    assert.deepEqual(payload[field], testimony[field], `key field ${field} survives a bound smaller than the keys`);
  }
  assert.equal(Buffer.byteLength(JSON.stringify(payload), 'utf8') > 64, true);
});

test('subscribers observe appended events in cursor order', () => {
  const buffer = new RunBuffer({ runId: 'run-6' });
  const observed: number[] = [];
  const unsubscribe = buffer.subscribe((event) => observed.push(event.cursor));
  buffer.append('a', {});
  buffer.append('b', {});
  unsubscribe();
  buffer.append('c', {});
  assert.deepEqual(observed, [1, 2]);
});
