import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { loadMemoryScenario } from './load-memory-scenario.mjs';

const require = createRequire(import.meta.url);
const hash = content => 'sha256:' + crypto.createHash('sha256').update(content).digest('hex');
const origin = 'sidefx-memory://body/';
const base = 'embodiments/cap/scenarios/demo/node';
const body = base + '/body';

function plan(overrides = {}) {
  const files = [
    { relativePath: `${body}/composition.mjs`, content: "import { SCENARIO } from './scenario.mjs';\nexport function createScenario(context) {\n  return { scenario: SCENARIO, context };\n}\n" },
    { relativePath: `${body}/scenario.mjs`, content: "export const SCENARIO = 'demo';\n" },
    { relativePath: `${body}/package.json`, content: JSON.stringify({ private: true, type: 'module', dependencies: { ajv: require('ajv/package.json').version } }) }
  ].map(file => ({ ...file, digest: hash(file.content) }));
  return { files, receipts: [{ base, plan: { scenarioId: 'demo' } }], selectedScenarioId: 'demo', ...overrides };
}

test('loads a scenario body from an in-memory resource map', async () => {
  const result = await loadMemoryScenario(plan());
  assert.deepEqual(result.createScenario({ observer: null }), { scenario: 'demo', context: { observer: null } });
  assert.deepEqual(result.modules.map(module => module.id), [
    `${origin}${body}/composition.mjs`,
    `${origin}${body}/scenario.mjs`
  ]);
  assert.deepEqual(result.accesses.map(access => access.id), [
    `${origin}${body}/composition.mjs`,
    `${origin}${body}/scenario.mjs`
  ]);
  assert.deepEqual(result.externalDependencies, [{ name: 'ajv', version: require('ajv/package.json').version }]);
});

test('rejects a digest mismatch before loading any module', async () => {
  const changed = plan();
  changed.files[1] = { ...changed.files[1], digest: 'sha256:' + '0'.repeat(64) };
  await assert.rejects(loadMemoryScenario(changed), /MEMORY_RESOURCE_DIGEST_MISMATCH/);
});

test('rejects a resource collision', async () => {
  const changed = plan();
  changed.files.push({ ...changed.files[0] });
  await assert.rejects(loadMemoryScenario(changed), /MEMORY_RESOURCE_COLLISION/);
});

test('rejects an invalid resource path', async () => {
  const changed = plan();
  const file = changed.files[0];
  changed.files[0] = { ...file, relativePath: `${body}/composition.mjs?query=1` };
  await assert.rejects(loadMemoryScenario(changed), /MEMORY_RESOURCE_PATH_INVALID/);
});

test('rejects a missing selected scenario', async () => {
  await assert.rejects(loadMemoryScenario(plan({ selectedScenarioId: 'absent' })), /MEMORY_SELECTED_SCENARIO_MISSING/);
});
