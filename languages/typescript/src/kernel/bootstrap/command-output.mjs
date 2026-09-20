// Shared output policy. Hosts supply facts and bind the resolved plan.
import fs from 'node:fs';
import { loadTransformationProgram } from '../../../runtimes/node/semantic-transformation-program.mjs';

let loaded;
export function outputProgram() {
  if (!loaded) {
    const root = new URL('../../../../../kernel/semantic-authority/consumer/', import.meta.url);
    const bundle = JSON.parse(fs.readFileSync(new URL('command-output.sej.bundle.v1.json', root), 'utf8'));
    loaded = loadTransformationProgram(fs.readFileSync(new URL(bundle.authorityRef, root)),
      fs.readFileSync(new URL(bundle.profileRef, root)), bundle);
  }
  return loaded;
}
export const resolveOutput = facts => outputProgram().execute('resolve', facts);
