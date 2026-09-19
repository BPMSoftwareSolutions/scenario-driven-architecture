import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyCredential } from '../../../runtimes/node/secret-vault-provider.mjs';
import { createGovernedEffectContext } from '../../../runtimes/node/native-mechanic-primitives.mjs';
import {
  ACCEPTANCE_RECEIPT_NAME, ACCEPTANCE_RECEIPT_TYPE, CREDENTIAL_ENVIRONMENT_NAMES, EQUITY_OBSERVED_PATH_DIGEST,
  KernelInstallError, OBJECTIVE_OBSERVED_PATH_DIGEST, RIDS, SAY_HELLO_WORLD_CANONICAL_GRAPH_DIGEST,
  SAY_HELLO_WORLD_OBSERVED_PATH_DIGEST, SAY_HELLO_WORLD_REALIZED_GRAPH_DIGEST, acceptKernel,
  acceptanceEnvironment, artifactDigestOf, buildManifest, collectStagedDependencies, defaultInstallRoot,
  deliveryCommand, hostRid, manifestDigestOf, nodeBootConfiguration, nodeEntryArgs, provisionKernel, resolveInstallRoot, stableJson,
  switchEstate, verifyInstall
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

test('a non-Windows manifest resolves the Node entry command under the permission model', () => {
  const installRoot = path.join(os.tmpdir(), 'sfx-node-accept-resolve');
  for (const rid of ['osx-x64', 'osx-arm64', 'linux-x64', 'linux-arm64']) {
    const hostOs = RIDS[rid].hostOs;
    const args = nodeEntryArgs(installRoot, hostOs);
    assert.ok(Array.isArray(args) && args.length > 0, `${rid} records entry args`);
    assert.ok(args.includes('--experimental-permission'), `${rid} carries the Node permission model`);
    const sfxRoot = hostOs === 'macos'
      ? path.join(os.homedir(), 'Library', 'Application Support', 'sfx')
      : path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), '.local', 'share'), 'sfx');
    assert.deepEqual(args.filter(arg => arg.startsWith('--allow-fs-read=')), [
      '--allow-fs-read={installRoot}/languages',
      '--allow-fs-read={installRoot}/node_modules',
      '--allow-fs-read={installRoot}/kernel',
      '--allow-fs-read={installRoot}/kernel-host.json',
      '--allow-fs-read={installRoot}/package.json',
      `--allow-fs-read=${path.join(sfxRoot, 'vault')}`,
      `--allow-fs-read=${path.join(sfxRoot, 'credential-vault-keys')}`
    ], `${rid} grants the install root, authority and vault reads`);
    assert.deepEqual(args.filter(arg => arg.startsWith('--allow-fs-write=')), [],
      `${rid} grants no filesystem write`);
    const manifest = buildManifest({
      rid, language: 'node', revision: 'a'.repeat(40), sourceState: 'clean',
      publishCommand: 'publish', artifactDigest: `sha256:${'b'.repeat(64)}`,
      entryPoint: 'languages/typescript/src/kernel/bootstrap/entry.mjs',
      entryInterpreter: process.execPath, entryArgs: args,
      observationStatus: 'OFFERED', vaultStatus: 'OWED', conformanceReceipt: 'receipt.json'
    });
    const resolved = deliveryCommand(manifest, installRoot);
    assert.equal(resolved.command, process.execPath);
    assert.deepEqual(resolved.args.slice(-4), [
      `${installRoot}/languages/typescript/src/kernel/bootstrap/entry.mjs`,
      '--stdin-envelope', '--config', 'kernel-host.json'
    ]);
    assert.equal(resolved.entryPath,
      path.resolve(installRoot, 'languages/typescript/src/kernel/bootstrap/entry.mjs'));
  }
});

test('macOS installs declare one host vault and grant only its read roots', () => {
  const boot = nodeBootConfiguration('macos');
  assert.equal(boot.credentialStoreRealization.providerProfileId, 'macos-keychain-credential-store-provider');
  assert.equal(boot.credentialVaultStoreLocator, '~/Library/Application Support/sfx/vault');
  assert.equal(boot.credentialVaultLocatorBindings['%LOCALAPPDATA%\\sfx\\vault'], boot.credentialVaultStoreLocator);
  const args = nodeEntryArgs('/installed', 'macos');
  assert.ok(args.includes('--experimental-permission'));
  assert.deepEqual(args.filter(arg => arg.startsWith('--allow-fs-write=')), []);
  assert.ok(args.includes(
    `--allow-fs-read=${path.join(os.homedir(), 'Library', 'Application Support', 'sfx', 'vault')}`));
  const permissionProbe = spawnSync(process.execPath, [...args.slice(0, -4), '-e',
    `console.log(JSON.stringify([
      process.permission.has('fs.write'),
      process.permission.has('fs.write', ${JSON.stringify(path.join(os.homedir(), 'Library', 'Application Support', 'sfx', 'vault', 'vault.json'))}),
      process.permission.has('fs.write', '/installed/languages'),
      process.permission.has('fs.read', '/installed/embodiments')
    ]))`], { encoding: 'utf8' });
  assert.equal(permissionProbe.status, 0, permissionProbe.stderr);
  assert.deepEqual(JSON.parse(permissionProbe.stdout), [false, false, false, false]);
  for (const host of ['windows', 'linux']) {
    assert.equal(nodeBootConfiguration(host).credentialStoreRealization.providerProfileId,
      host === 'windows' ? 'windows-credential-store-provider' : 'linux-secret-service-credential-store-provider');
  }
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

function fakeDelivery(outcome) {
  return JSON.stringify({ deliveryType: 'sfx-command-delivery.v1', disposition: 'terminated', outcome });
}

function fakeInstall(root, helloObservedDigest) {
  const staging = path.join(root, 'staging');
  fs.mkdirSync(staging, { recursive: true });
  fs.writeFileSync(path.join(staging, 'fake-entry.mjs'), `import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
if (process.env.DB_CONNECTION_STRING !== undefined || process.env.RAPID_API_KEY !== undefined) process.exit(9);
const envelope = JSON.parse(fs.readFileSync(0, 'utf8'));
const root = path.dirname(fileURLToPath(import.meta.url));
const subject = envelope.request.subject;
const file = subject === 'say-hello-world' ? 'hello.json'
  : subject === 'resolve-equity-market-price-evidence' ? 'equity.json' : 'objective.json';
process.stdout.write(fs.readFileSync(path.join(root, file), 'utf8'));
`);
  fs.writeFileSync(path.join(staging, 'hello.json'), fakeDelivery({
    result: {
      observedPathDigest: helloObservedDigest,
      outcome: { contractId: 'hello-world-greeting.v1', payload: { message: 'Hello, World!' } }
    },
    evidence: { graph: {
      canonicalGraphDigest: SAY_HELLO_WORLD_CANONICAL_GRAPH_DIGEST,
      realizedGraphDigest: SAY_HELLO_WORLD_REALIZED_GRAPH_DIGEST
    } }
  }));
  fs.writeFileSync(path.join(staging, 'equity.json'), fakeDelivery({
    result: {
      observedPathDigest: EQUITY_OBSERVED_PATH_DIGEST,
      outcomeVariant: 'EQUITY_MARKET_PRICE_EVIDENCE_RESOLVED',
      outcome: { contractId: 'equity-market-price-evidence.v1',
        payload: { symbol: 'AVGO', region: 'US', observedPrice: 354.065, marketState: 'REGULAR' } }
    }
  }));
  fs.writeFileSync(path.join(staging, 'objective.json'), fakeDelivery({
    observedPathDigest: OBJECTIVE_OBSERVED_PATH_DIGEST,
    overlay: { counts: { plannedCells: 716, observedCells: 716 } },
    story: { scenario: { scenarioId: 'request-capability-from-objective' } },
    result: {},
    evidence: {}
  }));
  const artifactDigest = artifactDigestOf(staging);
  const installDir = path.join(root, artifactDigest.slice('sha256:'.length));
  fs.renameSync(staging, installDir);
  const manifest = buildManifest({
    rid: 'win-x64', language: 'node', revision: 'a'.repeat(40), sourceState: 'clean',
    publishCommand: 'publish', artifactDigest, entryPoint: 'fake-entry.mjs',
    entryInterpreter: process.execPath, entryArgs: ['{installRoot}/fake-entry.mjs'],
    observationStatus: 'OFFERED', vaultStatus: 'OBSERVED', conformanceReceipt: 'receipt.json'
  });
  fs.writeFileSync(path.join(installDir, 'kernel-install-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return { installDir, manifest };
}

test('accept runs the installed entry and writes a manifest-stamped receipt', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sfx-accept-'));
  const decoy = process.env.RAPID_API_KEY;
  process.env.RAPID_API_KEY = 'acceptance-decoy-never-observed';
  try {
    const { installDir, manifest } = fakeInstall(root, SAY_HELLO_WORLD_OBSERVED_PATH_DIGEST);
    const accepted = acceptKernel({ installRoot: installDir });
    assert.equal(accepted.status, 'ACCEPTED');
    assert.equal(accepted.receiptPath, path.join(installDir, ACCEPTANCE_RECEIPT_NAME));
    const receipt = JSON.parse(fs.readFileSync(accepted.receiptPath, 'utf8'));
    assert.equal(receipt.receiptType, ACCEPTANCE_RECEIPT_TYPE);
    assert.equal(receipt.status, 'ACCEPTED');
    assert.equal(receipt.manifestDigest, manifest.manifestDigest);
    assert.equal(receipt.artifactDigest, manifest.artifactDigest);
    assert.equal(receipt.invocations.length, 3);
    assert.ok(receipt.invocations.every(invocation => invocation.matched));
    assert.deepEqual(receipt.credentialEnvironment.scrubbed, [...CREDENTIAL_ENVIRONMENT_NAMES]);
    assert.ok(receipt.credentialEnvironment.presentBeforeScrub.includes('RAPID_API_KEY'));
    assert.equal(receipt.credentialEnvironment.vaultOnly, true);

    // The acceptance receipt is install metadata: the admitted tree still verifies.
    assert.equal(verifyInstall({ installRoot: installDir }).status, 'VERIFIED');
  } finally {
    if (decoy === undefined) delete process.env.RAPID_API_KEY;
    else process.env.RAPID_API_KEY = decoy;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('accept fails closed on a mismatch and records the rejection', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sfx-accept-'));
  try {
    const { installDir } = fakeInstall(root, `sha256:${'0'.repeat(64)}`);
    assert.throws(() => acceptKernel({ installRoot: installDir }),
      error => error instanceof KernelInstallError && error.code === 'ACCEPTANCE_REJECTED' && error.exitCode === 4);
    const receipt = JSON.parse(fs.readFileSync(path.join(installDir, ACCEPTANCE_RECEIPT_NAME), 'utf8'));
    assert.equal(receipt.status, 'REJECTED');
    assert.equal(receipt.invocations.find(invocation => invocation.id === 'invoke-say-hello-world').matched, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('acceptance environment scrubs every credential name and resolve prefers a manifest', () => {
  const { environment, present } = acceptanceEnvironment({ PATH: '/bin', RAPID_API_KEY: 'decoy', db_connection_string: 'decoy' });
  assert.deepEqual(environment, { PATH: '/bin' });
  assert.deepEqual(present.sort(), ['RAPID_API_KEY', 'db_connection_string']);
  assert.throws(() => deliveryCommand({ entryPoint: 'entry.mjs', entryInterpreter: process.execPath, entryArgs: null }, os.tmpdir()),
    error => error instanceof KernelInstallError && error.code === 'KERNEL_ACCEPTANCE_ENTRY_NOT_RESOLVED');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sfx-accept-resolve-'));
  try {
    const older = path.join(root, 'a'.repeat(64));
    const newer = path.join(root, 'b'.repeat(64));
    fs.mkdirSync(older);
    fs.mkdirSync(newer);
    fs.writeFileSync(path.join(older, 'kernel-install-manifest.json'), '{}');
    fs.writeFileSync(path.join(newer, 'kernel-install-manifest.json'), '{}');
    const past = new Date(Date.now() - 300000);
    fs.utimesSync(path.join(older, 'kernel-install-manifest.json'), past, past);
    assert.equal(resolveInstallRoot({ installRoot: root }).installRoot, newer);
    assert.equal(resolveInstallRoot({ manifest: path.join(older, 'kernel-install-manifest.json') }).installRoot, older);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
