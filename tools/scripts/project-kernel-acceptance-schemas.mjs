#!/usr/bin/env node
// Project the acceptance contract schemas from their single source under
// kernel/schemas/ into the three resolver homes. The kernel source is the
// authority; the language copies are generated and checked, never edited.
//
//   node tools/scripts/project-kernel-acceptance-schemas.mjs          writes
//   node tools/scripts/project-kernel-acceptance-schemas.mjs --check  verifies
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE_DIRECTORY = path.join(REPOSITORY_ROOT, 'kernel', 'schemas');
const SCHEMAS = [
  'sfx-kernel-acceptance.v1.schema.json',
  'sfx-kernel-acceptance-suite.v1.schema.json'
];
const HOMES = [
  path.join('languages', 'csharp', 'src', 'ScenarioKernel', 'Install'),
  path.join('languages', 'python', 'src', 'scenario_kernel', 'kernel', 'install'),
  path.join('languages', 'typescript', 'src', 'kernel', 'install')
];

export function projectedSchema(name) {
  const source = JSON.parse(fs.readFileSync(path.join(SOURCE_DIRECTORY, name), 'utf8'));
  const projected = {};
  for (const [key, value] of Object.entries(source)) {
    projected[key] = value;
    if (key === '$id') projected['x-projected-from'] = `kernel/schemas/${name}`;
  }
  if (!('x-projected-from' in projected)) projected['x-projected-from'] = `kernel/schemas/${name}`;
  return `${JSON.stringify(projected, null, 2)}\n`;
}

export function projectionTargets() {
  return SCHEMAS.flatMap(name => HOMES.map(home => ({
    name,
    target: path.join(REPOSITORY_ROOT, home, name)
  })));
}

const check = process.argv.includes('--check');
let drifted = 0;
for (const { name, target } of projectionTargets()) {
  const expected = projectedSchema(name);
  if (check) {
    const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
    if (current !== expected) {
      console.error(`DRIFT ${path.relative(REPOSITORY_ROOT, target)}`);
      drifted++;
    }
  } else {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, expected);
    console.log(`projected ${path.relative(REPOSITORY_ROOT, target)}`);
  }
}
if (check && drifted > 0) {
  console.error(`${drifted} projected schema(s) drifted from kernel/schemas. Run the projector.`);
  process.exitCode = 1;
}
