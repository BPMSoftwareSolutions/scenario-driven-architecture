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
