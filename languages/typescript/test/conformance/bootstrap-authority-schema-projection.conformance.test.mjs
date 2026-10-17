import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectBootstrapAuthoritySchema } from '../../../../tools/scripts/project-kernel-bootstrap-authority-schemas.mjs';

// The boot data-access authority schema is one canonical document projected
// byte-for-byte into the three bootstrap homes. Each kernel validates its own
// home at boot, so drift between a home and the canonical contract refuses
// every invocation. This vector pins the projection and the admission
// privilege the declared-change grant provisioning depends on.
const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const canonicalRelative = 'kernel/schemas/sda-kernel-boot-data-access-authority.v1.schema.json';
const homes = [
  'languages/csharp/src/ScenarioKernel/bootstrap/sda-kernel-boot-data-access-authority.v1.schema.json',
  'languages/python/src/scenario_kernel/kernel/bootstrap/sda-kernel-boot-data-access-authority.v1.schema.json',
  'languages/typescript/src/kernel/bootstrap/sda-kernel-boot-data-access-authority.v1.schema.json'
];
const canonicalText = fs.readFileSync(path.join(repositoryRoot, canonicalRelative), 'utf8');
const projected = projectBootstrapAuthoritySchema(canonicalText);

test('every bootstrap home is the canonical authority schema plus the projection marker', () => {
  for (const relative of homes) {
    const observed = fs.readFileSync(path.join(repositoryRoot, relative), 'utf8');
    assert.equal(observed, projected, `PROJECTION_DRIFT ${relative}`);
    assert.deepEqual(JSON.parse(observed), JSON.parse(projected), `PROJECTED_JSON_INVALID ${relative}`);
  }
});

test('the projected authority schema declares the admission grantExecuteTo privilege', () => {
  const schema = JSON.parse(projected);
  const privileges = schema.$defs.changeAdmission.properties.privileges;
  assert.equal(privileges.additionalProperties, false);
  assert.equal(privileges.properties.grantExecuteTo.$ref, '#/$defs/identifier');
  assert.ok(privileges.properties.grantExecuteTo.description.length > 0,
    'the declared privilege carries its justification');
});
