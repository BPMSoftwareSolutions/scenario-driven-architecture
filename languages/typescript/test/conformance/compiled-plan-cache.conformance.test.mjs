import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compileThrough } from '../../runtimes/node/semantic-execution-graph-compilation-provider.mjs';
import { createCompiledPlanCache } from '../../runtimes/node/compiled-plan-cache.mjs';

// The compiled-plan cache (rules P1-P5 of
// kernel/semantic-authority/execution/compiled-plan-cache.semantic-authority.json):
// a plan served from the cache equals a fresh compile with the envelope's own
// input, a change to the declared sources is another plan, and the plans held
// stay within the byte budget, least recently used first out.

const sources = () => JSON.parse(fs.readFileSync(new URL('../../../../conformance/execution-graph/fixtures/graph-compilation.sources.json',
  import.meta.url), 'utf8')).sources;
const withInput = (declared, input) => ({ ...structuredClone(declared), input: structuredClone(input) });
const changed = declared => {
  const copy = structuredClone(declared);
  copy.capability.capabilityId = 'graph-compilation-fixture-changed';
  return copy;
};
const plain = value => JSON.parse(JSON.stringify(value));
const fresh = input => compileThrough(createCompiledPlanCache(0), input);

test('a compiled plan is served from the cache for the same declared sources', () => {
  const plans = createCompiledPlanCache(Number.MAX_SAFE_INTEGER);
  const declared = sources();

  compileThrough(plans, withInput(declared, { envelope: 1 }));
  const served = compileThrough(plans, withInput(declared, { envelope: 2 }));

  assert.equal(plans.misses, 1);
  assert.equal(plans.hits, 1);
  assert.deepEqual(plain(served), plain(fresh(withInput(declared, { envelope: 2 }))));
  assert.deepEqual(served.input, { envelope: 2 });
});

test('a change to the declared sources is another plan', () => {
  const plans = createCompiledPlanCache(Number.MAX_SAFE_INTEGER);
  const declared = sources();

  const first = compileThrough(plans, declared);
  const other = compileThrough(plans, changed(declared));

  assert.equal(plans.misses, 2);
  assert.equal(plans.hits, 0);
  assert.deepEqual(plain(other), plain(fresh(changed(declared))));
  assert.notEqual(first.canonicalGraphDigest, other.canonicalGraphDigest);
});

test('the cache holds plans within its budget the least recently used out', () => {
  const declared = sources();
  const measure = createCompiledPlanCache(Number.MAX_SAFE_INTEGER);
  compileThrough(measure, declared);
  const first = measure.heldBytes;
  compileThrough(measure, changed(declared));
  const second = measure.heldBytes - first;

  const plans = createCompiledPlanCache(Math.max(first, second) + 1);
  compileThrough(plans, declared);
  compileThrough(plans, changed(declared));
  compileThrough(plans, changed(declared));
  compileThrough(plans, declared);

  assert.equal(plans.count, 1);
  assert.equal(plans.hits, 1);
  assert.equal(plans.misses, 3);
  assert.ok(plans.heldBytes <= Math.max(first, second) + 1);
});

test('a plan larger than the budget is compiled and never held', () => {
  const plans = createCompiledPlanCache(0);
  const declared = sources();

  const once = compileThrough(plans, declared);
  const twice = compileThrough(plans, declared);

  assert.equal(plans.count, 0);
  assert.equal(plans.misses, 2);
  assert.deepEqual(plain(once), plain(twice));
});
