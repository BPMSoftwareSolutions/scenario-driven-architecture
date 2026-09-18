import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyCredential } from '../../../runtimes/node/secret-vault-provider.mjs';
import { createGovernedEffectContext } from '../../../runtimes/node/native-mechanic-primitives.mjs';
import {
  KernelInstallError, artifactDigestOf, buildManifest, collectStagedDependencies, defaultInstallRoot,
  hostRid, manifestDigestOf, provisionKernel, stableJson, switchEstate, verifyInstall
} from './kernel-install.mjs';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..');

test('host rid and default roots follow the install matrix', () => {
  assert.equal(hostRid('win32', 'x64'), 'win-x64');
  assert.equal(hostRid('darwin', 'arm64'), 'osx-arm64');
  assert.equal(hostRid('linux', 'x64'), 'linux-x64');
  assert.throws(() => hostRid('sunos', 'x64'), error => error instanceof KernelInstallError && error.code === 'KERNEL_RID_UNSUPPORTED');
  assert.equal(defaultInstallRoot({ LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local' }, 'win32'), path.join('C:\\Users\\dev\\AppData\\Local', 'sfx', 'kernel'));
  assert.ok(defaultInstallRoot({ XDG_DATA_HOME: '/data' }, 'linux').replaceAll('\\', '/').endsWith('sfx/kernel'));
});

test('stable json and manifest digest exclude the audit fields', () => {
  assert.equal(stableJson({ b: 1, a: [2, { d: null, c: 'x' }] }), '{"a":[2,{"c":"x","d":null}],"b":1}');
  const manifest = buildManifest({
    rid: 'win-x64', language: 'node', revision: 'a'.repeat(40), sourceState: 'clean',
    publishCommand: 'publish', artifactDigest: `sha256:${'b'.repeat(64)}`,
    entryPoint: 'entry.mjs', entryInterpreter: process.execPath, entryArgs: ['--stdin-envelope'],
    observationStatus: 'OFFERED', vaultStatus: 'OBSERVED', conformanceReceipt: 'receipt.json'
  });
  assert.equal(manifest.manifestType, 'sfx-kernel-install-manifest.v1');
  assert.equal(manifest.manifestDigest, manifestDigestOf(manifest));
  const { manifestDigest, publishedAt, ...rest } = manifest;
  assert.equal(manifestDigestOf({ ...rest }), manifestDigest);
});

test('artifact digest is path and content bound', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sfx-install-test-'));
  try {
    fs.writeFileSync(path.join(root, 'b.txt'), 'second');
    fs.writeFileSync(path.join(root, 'a.txt'), 'first');
    const baseline = artifactDigestOf(root);
    fs.writeFileSync(path.join(root, 'a.txt'), 'changed');
    assert.notEqual(artifactDigestOf(root), baseline);
    fs.writeFileSync(path.join(root, 'a.txt'), 'first');
    assert.equal(artifactDigestOf(root), baseline);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('verify fails closed on a digest mismatch and switch points the estate at the install', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sfx-install-test-'));
  try {
    const staging = path.join(root, 'staging');
    fs.mkdirSync(path.join(staging, 'languages'), { recursive: true });
    fs.writeFileSync(path.join(staging, 'KernelEntry.mjs'), 'export {};\n');
    const artifactDigest = artifactDigestOf(staging);
    const installDir = path.join(root, artifactDigest.slice('sha256:'.length));
    fs.renameSync(staging, installDir);
    const manifest = buildManifest({
      rid: 'win-x64', language: 'node', revision: 'a'.repeat(40), sourceState: 'clean',
      publishCommand: 'publish', artifactDigest, entryPoint: 'KernelEntry.mjs',
      entryInterpreter: process.execPath,
      entryArgs: ['{installRoot}/KernelEntry.mjs', '--stdin-envelope'],
      observationStatus: 'OFFERED', vaultStatus: 'OBSERVED', conformanceReceipt: 'receipt.json'
    });
    fs.writeFileSync(path.join(installDir, 'kernel-install-manifest.json'), JSON.stringify(manifest, null, 2));

    assert.equal(verifyInstall({ installRoot: installDir }).status, 'VERIFIED');

    const estate = path.join(root, 'estate');
    fs.mkdirSync(estate);
    fs.writeFileSync(path.join(estate, 'sfx.config.json'), JSON.stringify({
      configurationType: 'sfx-project.v1',
      deliveries: { 'database-memory': { type: 'process', command: 'old', cwd: '.', args: [] } }
    }, null, 2));
    const switched = switchEstate({ estate, installRoot: root });
    const config = JSON.parse(fs.readFileSync(path.join(estate, 'sfx.config.json'), 'utf8'));
    assert.equal(switched.kernelLanguage, 'node');
    assert.equal(config.deliveries['database-memory'].command, process.execPath);
    assert.deepEqual(config.deliveries['database-memory'].args, [`${installDir}/KernelEntry.mjs`, '--stdin-envelope']);
    assert.equal(config.deliveries['database-memory'].cwd, installDir);

    fs.writeFileSync(path.join(installDir, 'tampered.txt'), 'tampered');
    assert.throws(() => verifyInstall({ installRoot: installDir }),
      error => error instanceof KernelInstallError && error.code === 'KERNEL_INSTALL_DIGEST_MISMATCH');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the staged runtime dependency set is present and recorded in the manifest', () => {
  const staged = collectStagedDependencies(REPOSITORY_ROOT);
  const names = staged.map(entry => entry.name);
  for (const required of ['mssql', 'mammoth', 'pdf-parse', '@cucumber/gherkin', '@cucumber/messages', '@sda/semantic-execution-graph-resolver']) {
    assert.ok(names.includes(required), `${required} is a declared runtime dependency`);
  }
  const mssql = staged.find(entry => entry.name === 'mssql');
  assert.match(mssql.version, /^\d+\.\d+\.\d+/);
  assert.equal(mssql.kind, 'npm-module');
  assert.ok(staged.every(entry => entry.kind === 'npm-module' || entry.kind === 'npm-module-optional'));
  const manifest = buildManifest({
    rid: 'win-x64', language: 'node', revision: 'a'.repeat(40), sourceState: 'clean',
    publishCommand: 'publish', artifactDigest: `sha256:${'b'.repeat(64)}`,
    entryPoint: 'entry.mjs', entryInterpreter: process.execPath, entryArgs: ['--stdin-envelope'],
    observationStatus: 'OFFERED', vaultStatus: 'OBSERVED', conformanceReceipt: 'receipt.json',
    stagedDependencies: staged
  });
  assert.deepEqual(manifest.stagedDependencies, staged);
  assert.equal(manifest.manifestDigest, manifestDigestOf(manifest));
});

test('a missing required runtime dependency fails staging closed while an absent optional stays silent', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sfx-install-deps-'));
  try {
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
      dependencies: { mssql: '12.7.0' }, optionalDependencies: { '@primno/dpapi': '2.0.1' }
    }));
    assert.throws(() => collectStagedDependencies(root),
      error => error instanceof KernelInstallError && error.code === 'KERNEL_RUNTIME_DEPENDENCY_MISSING'
        && error.details.missing.includes('mssql'));
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
      dependencies: {}, optionalDependencies: { '@primno/dpapi': '2.0.1' }
    }));
    assert.deepEqual(collectStagedDependencies(root), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('provision stores the stdin secret through the realization, refuses overwrite, and seals without one', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sfx-install-provision-'));
  const locator = path.join(root, 'vault');
  const realization = {
    realizationId: 'conformance-keystore',
    releaseKeyHandle: () => ({ vaultId: 'vault-conformance', keyVersion: 1, keyBytes: Buffer.alloc(32, 7) })
  };
  const environmentDecoy = process.env.DB_CONNECTION_STRING;
  process.env.DB_CONNECTION_STRING = 'environment-decoy-never-stored';
  try {
    const options = { storeLocator: locator };
    const first = await provisionKernel(options, 'provision-sentinel', { realization });
    assert.equal(first.status, 'PROVISIONED');
    assert.equal(first.referenceName, 'DB_CONNECTION_STRING');
    assert.equal(first.realization, 'conformance-keystore');

    const effectContext = createGovernedEffectContext({ credentialStoreRealization: realization });
    const applied = await applyCredential({
      operation: 'apply', storeLocator: locator, allowedReferenceNames: ['DB_CONNECTION_STRING'],
      maximumSecretBytes: 8192,
      referencePolicy: [{
        referenceName: 'DB_CONNECTION_STRING', requestingCapabilityIds: ['provision-conformance'],
        endpointAuthorityDigests: ['provision-conformance'], effectScopes: ['provision-conformance'],
        lifetimeMilliseconds: 60000, injectionRule: { id: 'provision-conformance.v1', headerName: 'x-provision' }
      }]
    }, {
      credentialReference: 'DB_CONNECTION_STRING', invocationIdentity: 'provision-conformance',
      requestingCapabilityId: 'provision-conformance', endpointAuthorityDigest: 'provision-conformance',
      effectScope: 'provision-conformance'
    }, { rootExecutionId: 'provision-conformance.execution' }, effectContext);
    assert.equal(applied.disposition, 'CREDENTIAL_BOUND');
    assert.equal(effectContext.credentialBindings.get(applied.opaqueBindingId).credential, 'provision-sentinel');
    assert.equal(fs.readFileSync(path.join(locator, 'vault.json'), 'utf8').includes('provision-sentinel'), false);
    assert.equal(fs.readFileSync(path.join(locator, 'vault.json'), 'utf8').includes('environment-decoy-never-stored'), false);

    await assert.rejects(() => provisionKernel(options, 'provision-sentinel', { realization }),
      error => error instanceof KernelInstallError && error.code === 'CREDENTIAL_ALREADY_PROVISIONED');
    const replaced = await provisionKernel({ ...options, replace: true }, 'provision-sentinel-two', { realization });
    assert.equal(replaced.replacement, true);
    await assert.rejects(() => provisionKernel({ storeLocator: path.join(root, 'sealed-vault') }, 'provision-sentinel', { realization: null }),
      error => error instanceof KernelInstallError && error.code === 'VAULT_SEALED');
  } finally {
    if (environmentDecoy === undefined) delete process.env.DB_CONNECTION_STRING;
    else process.env.DB_CONNECTION_STRING = environmentDecoy;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
