// Optional historical comparison; never imported by a production host.
// Requires the baseline commit locally (a shallow checkout may need fetching).
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = new URL('../../../../', import.meta.url);
const revision = '52f4186d93d3efc60b5c7bcfbf6b55b6c2dbc56c';
const source = 'languages/typescript/src/kernel/install/kernel-acceptance.mjs';
const code = execFileSync('git', ['show', revision + ':' + source], { cwd: fileURLToPath(root), encoding: 'utf8' })
  .replace("'./kernel-install.mjs'", JSON.stringify(new URL('languages/typescript/src/kernel/install/kernel-install.mjs', root).href));
const legacy = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const current = await import(new URL(source, root).href);
const corpus = JSON.parse(fs.readFileSync(new URL('conformance/corpus/sej/kernel-acceptance.v1.json', root), 'utf8'));
const cases = corpus.vectors.filter(v => v.entry === 'evaluate-delivery' && !v.refused);
for (const v of cases) assert.deepEqual(legacy.evaluateDelivery(v.input.invocation, v.input.exitCode, v.input.standardOutput), v.expected, v.id);
const measure = host => {
  const run = v => host.evaluateDelivery(v.input.invocation, v.input.exitCode, v.input.standardOutput);
  cases.forEach(run);
  const start = performance.now();
  for (let round = 0; round < 100; round++) cases.forEach(run);
  return (performance.now() - start) / (100 * cases.length);
};
console.log(JSON.stringify({ baselineRevision: revision, node: process.version, cases: cases.length,
  decisions: 100 * cases.length, legacyMeanMs: measure(legacy), sejMeanMs: measure(current) }));
