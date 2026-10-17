import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The canonical boot data-access authority schema is projected into the three
// bootstrap homes so each kernel validates the same contract. The projected
// document is the canonical bytes plus the projection marker; the homes are
// what the runtimes load, so drift here refuses every invocation at boot.
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const canonicalRelative = 'kernel/schemas/sda-kernel-boot-data-access-authority.v1.schema.json';
const homes = [
  'languages/csharp/src/ScenarioKernel/bootstrap/sda-kernel-boot-data-access-authority.v1.schema.json',
  'languages/python/src/scenario_kernel/kernel/bootstrap/sda-kernel-boot-data-access-authority.v1.schema.json',
  'languages/typescript/src/kernel/bootstrap/sda-kernel-boot-data-access-authority.v1.schema.json'
];

export function projectBootstrapAuthoritySchema(canonicalText) {
  if (canonicalText.includes('"x-projected-from"')) return canonicalText;
  const lines = canonicalText.split('\n');
  const idIndex = lines.findIndex(line => line.includes('"$id"'));
  if (idIndex < 0) throw new Error('BOOTSTRAP_AUTHORITY_SCHEMA_ID_MISSING');
  lines.splice(idIndex + 1, 0, `  "x-projected-from": "${canonicalRelative}",`);
  return lines.join('\n');
}

export function projectionState() {
  const canonicalText = fs.readFileSync(path.join(repositoryRoot, canonicalRelative), 'utf8');
  const projected = projectBootstrapAuthoritySchema(canonicalText);
  return homes.map(relative => {
    const absolute = path.join(repositoryRoot, relative);
    let observed = null;
    try {
      observed = fs.readFileSync(absolute, 'utf8');
    } catch {
      observed = null;
    }
    return { relative, absolute, projected, observed, matches: observed === projected };
  });
}

function main(arguments_) {
  const check = arguments_.includes('--check');
  const state = projectionState();
  let drift = false;
  for (const entry of state) {
    if (entry.matches) {
      console.log(`PROJECTED ${entry.relative}`);
      continue;
    }
    drift = true;
    if (check) {
      console.error(`PROJECTION_DRIFT ${entry.relative}`);
      continue;
    }
    fs.writeFileSync(entry.absolute, entry.projected);
    console.log(`WROTE ${entry.relative}`);
  }
  if (check && drift) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
