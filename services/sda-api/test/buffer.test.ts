import test from 'node:test';
import assert from 'node:assert/strict';
import { RunBuffer } from '../src/buffer.js';
import { EVENT_KEY_PRESERVED_FIELDS } from '../src/config.js';

test('cursors are monotonic and after is exclusive', () => {
  const buffer = new RunBuffer({ runId: 'run-1', now: () => new Date('2026-09-23T00:00:00.000Z') });
  const first = buffer.append('run.admitted', { object: 'capability' });
  const second = buffer.append('observation', { value: 2 });
  const third = buffer.append('run.exited', { exitCode: 0 });
  assert.deepEqual([first.cursor, second.cursor, third.cursor], [1, 2, 3]);
  assert.deepEqual(
    [first.eventId, second.eventId, third.eventId],
    ['urn:sda-api:run-event:run-1:1', 'urn:sda-api:run-event:run-1:2', 'urn:sda-api:run-event:run-1:3'],
    'every event carries its source-assigned identity'
  );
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
  assert.equal(page.retainedFrom, 1);
  assert.equal(page.evictedCount, 0);
  assert.equal(page.partial, false);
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
  assert.equal(page.retainedFrom, 1);
  assert.equal(page.evictedCount, 0);
  assert.equal(page.partial, false);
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

test('retention evicts oldest cursors and reports a gap with its reason', () => {
  const buffer = new RunBuffer({ runId: 'run-4', maxEvents: 2 });
  buffer.append('a', {});
  buffer.append('b', {});
  buffer.append('c', {});
  assert.equal(buffer.oldestCursor, 2);
  assert.equal(buffer.retainedEvents, 2);
  assert.equal(buffer.evictedCount, 1);
  assert.equal(buffer.partial, true);

  const fromStart = buffer.after(0);
  assert.deepEqual(fromStart.gap, { requestedAfter: 0, oldestCursor: 2, reason: 'retention', evictedCount: 1 });
  assert.equal(fromStart.retainedFrom, 2);
  assert.equal(fromStart.evictedCount, 1);
  assert.equal(fromStart.partial, true);
  assert.deepEqual(
    fromStart.events.map((event) => event.cursor),
    [2, 3]
  );

  const caughtUp = buffer.after(1);
  assert.equal(caughtUp.gap, undefined);
  assert.equal(caughtUp.partial, true, 'a page inside the retained window still reports the run is partial');
  assert.deepEqual(
    caughtUp.events.map((event) => event.cursor),
    [2, 3]
  );
});

test('a late viewer sees the eviction counts and the partial flag on every page', () => {
  const buffer = new RunBuffer({ runId: 'run-4b', maxEvents: 3 });
  for (const kind of ['a', 'b', 'c', 'd', 'e']) buffer.append(kind, {});
  assert.equal(buffer.latestCursor, 5);
  assert.equal(buffer.oldestCursor, 3);
  assert.equal(buffer.retainedEvents, 3);
  assert.equal(buffer.evictedCount, 2);
  assert.equal(buffer.partial, true);

  const late = buffer.after(0);
  assert.deepEqual(late.gap, { requestedAfter: 0, oldestCursor: 3, reason: 'retention', evictedCount: 2 });
  assert.deepEqual(
    late.events.map((event) => event.cursor),
    [3, 4, 5]
  );
  assert.equal(late.retainedFrom, 3);
  assert.equal(late.evictedCount, 2);
  assert.equal(late.partial, true);

  const inside = buffer.after(2);
  assert.equal(inside.gap, undefined, 'no gap is raised when the requested cursor is inside the retained window');
  assert.equal(inside.partial, true, 'the page still discloses that earlier records were evicted');
  assert.equal(inside.retainedFrom, 3);

  const tail = buffer.after(5);
  assert.equal(tail.events.length, 0);
  assert.equal(tail.partial, true, 'even an empty tail page carries the partiality of the run');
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

// The declared key-preserved fields (eventKeyPreservation.fields in the interface authority).
const KEY_FIELDS = EVENT_KEY_PRESERVED_FIELDS;

function keyedTestimony(): Record<string, unknown> {
  return {
    testimonyType: 'cell-execution-testimony.v1',
    kind: 'testimony',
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

test('evidence members never ride the lane, at any payload size', () => {
  const buffer = new RunBuffer({ runId: 'run-evidence', payloadByteBound: 4096 });
  const event = buffer.append('cell-execution-testimony.v1', {
    testimonyType: 'cell-execution-testimony.v1',
    cellId: 'cell:provider:price',
    disposition: 'completed',
    status: 'ok',
    inputShape: { symbol: 'string' },
    providerEvidence: { httpStatus: 200 }
  });
  assert.equal(event.truncated, undefined);
  assert.deepEqual(event.payload, {
    testimonyType: 'cell-execution-testimony.v1',
    cellId: 'cell:provider:price',
    disposition: 'completed',
    status: 'ok'
  });
  assert.ok(event.evidenceRef, 'the full record stays addressable by reference');
  assert.equal(event.evidenceRef.ref, event.eventId, 'the reference addresses the event it was separated from');
  assert.deepEqual(buffer.references(), [event.evidenceRef]);
});

test('a declared evidence record kind keeps only its key fields on the lane', () => {
  const buffer = new RunBuffer({ runId: 'run-evidence-kind' });
  const event = buffer.append('provider-exchange-shape.v1', {
    observationType: 'provider-exchange-shape.v1',
    cellId: 'cell:provider:price',
    requestShape: { url: 'string' },
    responseShape: { price: 'number' }
  });
  assert.deepEqual(event.payload, { cellId: 'cell:provider:price' });
  assert.ok(event.evidenceRef);
});

test('an event without evidence members is unchanged and carries no reference', () => {
  const buffer = new RunBuffer({ runId: 'run-plain' });
  const payload = { testimonyType: 'edge-execution-testimony.v1', edgeId: 'edge:a', admissionDisposition: 'admitted' };
  const event = buffer.append('edge-execution-testimony.v1', payload);
  assert.equal(event.payload, payload);
  assert.equal(event.evidenceRef, undefined);
  assert.deepEqual(buffer.references(), []);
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
