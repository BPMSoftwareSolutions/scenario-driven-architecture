import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CommandTimeline, timingProgram, beginSpan, timed } from '../../src/kernel/bootstrap/command-timeline.mjs';
import { outputProgram } from '../../src/kernel/bootstrap/command-output.mjs';
import { GraphTokenScheduler } from '../../runtimes/node/semantic-execution-graph/scheduler.js';

for (const [family, load] of [['command-timing', timingProgram], ['command-output', outputProgram]]) {
  const corpus = JSON.parse(fs.readFileSync(new URL(`../../../../conformance/corpus/sej/${family}.v1.json`, import.meta.url)));
  for (const vector of corpus.vectors) test(family + ': ' + vector.id, () => {
    if (vector.refused) {
      assert.throws(() => load().execute(vector.entry, vector.input), { code: vector.refused });
      return;
    }
    assert.deepEqual(load().execute(vector.entry, vector.input), vector.expected);
  });
}

for (const [setting, humanLines] of [['summary', 1], ['detail', 4], ['quiet', 0]]) {
  test(`console ${setting} preserves every captured span`, async () => {
    const lines = [], timeline = new CommandTimeline({ write: text => lines.push(text) }, false, 0, undefined, { setting, capture: true });
    const root = timeline.open('kernel-command');
    await timed('read', async () => {});
    root.status = 'completed'; root.close();
    assert.equal(lines.filter(line => line.startsWith('SFX_TIMING ')).length, 4);
    assert.equal(lines.filter(line => line.startsWith('TIMING ')).length, humanLines);
    assert.equal(timeline.snapshot().length, 2);
  });
}
test('startup, async children and self time reconcile without double counting', async () => {
  let now = 0;
  const lines = [], timeline = new CommandTimeline({ write: text => lines.push(text) }, true, 20, () => now);
  const root = timeline.open('kernel-command'); root.start = 0; timeline.recordStartup();
  now = 10;
  await timed('database-session', async () => {
    now = 15;
    await timed('database-connect', async () => { await Promise.resolve(); now = 20; });
    now = 40;
  });
  now = 100; root.status = 'completed'; root.close();
  const records = timeline.snapshot();
  assert.equal(records.at(-1).durationMilliseconds, 120);
  assert.equal(records.at(-1).selfMilliseconds, 70);
  assert.equal(records.reduce((sum, r) => sum + r.selfMilliseconds, 0), 120);
  assert.equal(beginSpan('after-command'), undefined);
});
test('a completed async phase cannot become the parent of a later sibling', async () => {
  const timeline = new CommandTimeline({ write() {} }, true);
  const root = timeline.open('kernel-command', true);
  await timed('command-vocabulary', async () => { await Promise.resolve(); });
  await timed('command-delivery', async () => { await Promise.resolve(); });
  root.close();
  assert.deepEqual(timeline.snapshot().slice(0, 2).map(r => r.parentSpanId), [root.id, root.id]);
});
test('failed async work preserves its error and closes the span', async () => {
  const timeline = new CommandTimeline({ write() {} }, true);
  const root = timeline.open('kernel-command');
  await assert.rejects(timed('read', async () => { throw new Error('original'); }), /original/);
  root.close();
  assert.equal(timeline.snapshot()[0].status, 'failed');
});
test('a decomposed parent retains the provider wait across its return edge', async () => {
  const fixture = JSON.parse(fs.readFileSync(new URL('../../../../conformance/execution-graph/fixtures/graph-host-effect.plan.v3.json', import.meta.url)));
  let now = 0;
  const scheduler = new GraphTokenScheduler(fixture.plan.canonicalGraph, fixture.plan.realizationOverlay, {
    rootExecutionId: fixture.rootExecutionId, monotonic: () => now,
    providers: { 'host:effect-provider': async input => { now += 50; return { outcomeValue: input, outcomeVariant: 'SUCCESS' }; } }
  });
  const result = await scheduler.execute(fixture.input);
  assert.equal(result.cellTestimony.length, 2);
  assert.deepEqual(result.cellTestimony.map(cell => cell.durationMilliseconds), [50, 50]);
});
