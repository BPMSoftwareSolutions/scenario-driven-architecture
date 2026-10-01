import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { isVaultSecretServiceCommand } from './process-restriction.mjs';
import { nodeEntryArgs } from '../install/kernel-install.mjs';

test('Linux vault lookup admits only the selected vault reference', () => {
  const vault = { storeLocator: path.resolve('selected-vault'), realization: { providerProfileId: 'linux-secret-service-credential-store-provider' } };
  const reference = createHash('sha256').update(vault.storeLocator.toLowerCase()).digest('hex').slice(0, 32);
  const args = ['lookup', 'service', 'sfx-credential-vault', 'key', reference];
  assert.equal(isVaultSecretServiceCommand('secret-tool', args, vault), true);
  for (const bad of [['lookup'], [...args, 'extra'], ['store', ...args.slice(1)], [...args.slice(0, 4), 'other-key']])
    assert.equal(isVaultSecretServiceCommand('secret-tool', bad, vault), false);
  assert.equal(isVaultSecretServiceCommand('sh', args, vault), false);
  assert.equal(isVaultSecretServiceCommand('secret-tool', args, { ...vault, realization: {} }), false);
  const grants = nodeEntryArgs('/installed', 'linux').filter(value => value.startsWith('--allow-fs-write='));
  assert.equal(grants.length, 1);
  assert.match(grants[0], /[/\\]sfx[/\\]vault$/);
});
