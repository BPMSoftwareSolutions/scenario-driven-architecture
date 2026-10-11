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
  ACCEPTANCE_RECEIPT_NAME, ACCEPTANCE_RECEIPT_TYPE,
  KernelInstallError, RIDS, acceptKernel,
  acceptanceEnvironment, artifactDigestOf, buildManifest, collectStagedDependencies, defaultInstallRoot,
  deliveryCommand, hostRid, installKernel, manifestDigestOf, nodeBootConfiguration, nodeEntryArgs,
  nodePermissionFlag,
  provisionKernel, readDeclaredVaultReferences, resolveInstallRoot, stableJson,
  switchEstate, verifyInstall
} from './kernel-install.mjs';

const DECLARED_CREDENTIAL_REFERENCES = Object.freeze([
  'DB_CONNECTION_STRING', 'RAPID_API_KEY', 'LOC_OPENAI_API_KEY', 'LOC_GEMINI_API_KEY', 'sidefx-connection-string'
]);
const DECLARED_BOOT_REFERENCE = 'DB_CONNECTION_STRING';

function declaredEstate(root) {
  const estate = path.join(root, 'estate');
  fs.mkdirSync(path.join(estate, 'config'), { recursive: true });
  fs.writeFileSync(path.join(estate, 'config', 'kernel-vault-references.json'), `${JSON.stringify({
    declarationType: 'sfx-kernel-vault-references.v1',
    bootCredentialReference: DECLARED_BOOT_REFERENCE,
    credentialReferences: DECLARED_CREDENTIAL_REFERENCES
  }, null, 2)}\n`);
  return estate;
}

const HELLO_OBSERVED = 'sha256:20864ba25e20de3698d3affd2303f6064a7f50528ae79db9c33f24847a7f70ba';
const HELLO_CANONICAL = 'sha256:8b859397e5bf18f8d24580ecfb3859fedc09f4150a69b40f7447273cbb014931';
const HELLO_REALIZED = 'sha256:f7655bd9b1897fb19e823a226f0e9538f7ec9f6c85a0374c0f0f866b999a72de';
const EQUITY_OBSERVED = 'sha256:c507678e9cd9600d502a2f86f3fbc9d0c102270be93a571926efc605c19879eb';
const OBJECTIVE_OBSERVED = 'sha256:26c85c04c7ed278950d5d108b8568232cb00a742ebb7f3db3c76a8fc0accfb73';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..');
// The Node runtime is declared and installed by the TypeScript home, so that is
// the tree the staging gate reads -- the repository root declares no packages.
const NODE_DEPENDENCY_ROOT = path.join(REPOSITORY_ROOT, 'languages', 'typescript');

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
    assert.ok(args.includes(nodePermissionFlag()), `${rid} carries the Node permission model`);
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
    assert.deepEqual(args.filter(arg => arg.startsWith('--allow-fs-write=')),
      hostOs === 'linux' ? [`--allow-fs-write=${path.join(sfxRoot, 'vault')}`] : [],
      `${rid} grants only its admitted ciphertext write root`);
    const manifest = buildManifest({
      rid, language: 'node', revision: 'a'.repeat(40), sourceState: 'clean',
      publishCommand: 'publish', artifactDigest: `sha256:${'b'.repeat(64)}`,
      entryPoint: 'languages/typescript/src/kernel/bootstrap/entry.mjs',
      entryInterpreter: process.execPath, entryArgs: args,
      observationStatus: 'OFFERED', vaultStatus: 'OWED', conformanceReceipt: 'receipt.json',
      credentialReferences: DECLARED_CREDENTIAL_REFERENCES, bootCredentialReference: DECLARED_BOOT_REFERENCE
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
  assert.ok(args.includes(nodePermissionFlag()));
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
    observationStatus: 'OFFERED', vaultStatus: 'OBSERVED', conformanceReceipt: 'receipt.json',
    credentialReferences: DECLARED_CREDENTIAL_REFERENCES, bootCredentialReference: DECLARED_BOOT_REFERENCE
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
      observationStatus: 'OFFERED', vaultStatus: 'OBSERVED', conformanceReceipt: 'receipt.json',
      credentialReferences: DECLARED_CREDENTIAL_REFERENCES, bootCredentialReference: DECLARED_BOOT_REFERENCE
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

    // The freshly installed digest root itself is an admitted install: switch
    // admits it directly instead of searching for a child manifest.
    const switchedDirect = switchEstate({ estate, installRoot: installDir });
    assert.equal(switchedDirect.installRoot, installDir);
    assert.equal(switchedDirect.deliveryType, 'process');

    // The resident delivery form translates the closed-envelope argument; the
    // admitted manifest and its acceptance process-form are untouched.
    const switchedResident = switchEstate({ estate, installRoot: installDir, deliveryType: 'resident' });
    assert.equal(switchedResident.deliveryType, 'resident');
    const residentConfig = JSON.parse(fs.readFileSync(path.join(estate, 'sfx.config.json'), 'utf8'));
    assert.deepEqual(residentConfig.deliveries['database-memory'], {
      type: 'resident', command: process.execPath, cwd: installDir,
      args: [`${installDir}/KernelEntry.mjs`, '--resident-envelopes']
    });
    assert.equal(JSON.parse(fs.readFileSync(path.join(installDir, 'kernel-install-manifest.json'), 'utf8'))
      .entryArgs.includes('--stdin-envelope'), true);
    assert.equal(deliveryCommand(JSON.parse(fs.readFileSync(path.join(installDir, 'kernel-install-manifest.json'), 'utf8')),
      installDir).args.includes('--stdin-envelope'), true);

    assert.throws(() => switchEstate({ estate, installRoot: installDir, deliveryType: 'stream' }),
      error => error instanceof KernelInstallError && error.code === 'USAGE_ERROR');
    const switchedProcess = switchEstate({ estate, installRoot: installDir, deliveryType: 'process' });
    assert.equal(switchedProcess.deliveryType, 'process');
    const processConfig = JSON.parse(fs.readFileSync(path.join(estate, 'sfx.config.json'), 'utf8'));
    assert.deepEqual(processConfig.deliveries['database-memory'].args, [`${installDir}/KernelEntry.mjs`, '--stdin-envelope']);

    fs.writeFileSync(path.join(installDir, 'tampered.txt'), 'tampered');
    assert.throws(() => verifyInstall({ installRoot: installDir }),
      error => error instanceof KernelInstallError && error.code === 'KERNEL_INSTALL_DIGEST_MISMATCH');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('installers resolve only declared tools from outside their home, never a package manager', () => {
  const installHome = path.join(REPOSITORY_ROOT, 'languages');
  const installerSources = [
    path.join(installHome, 'typescript', 'src', 'kernel', 'install', 'kernel-install.mjs'),
    path.join(installHome, 'python', 'src', 'scenario_kernel', 'kernel', 'install', 'kernel_install.py'),
    ...fs.readdirSync(path.join(installHome, 'csharp', 'src', 'ScenarioKernel', 'Install'))
      .filter(name => name.endsWith('.cs'))
      .map(name => path.join(installHome, 'csharp', 'src', 'ScenarioKernel', 'Install', name))
  ];
  // The only tools an installer may resolve outside its own home, each named
  // and reported: git for source provenance, the .NET SDK (dotnet) that
  // publishes the self-contained C# kernel, and the tracked Node lifecycle seam
  // in provider add. Any other bare command -- above all a package manager --
  // fails this guard.
  const declared = new Set(['git', 'dotnet', 'node']);
  const extractors = [
    /\b(?:exec|execFile|execFileSync|execSync|spawn|spawnSync)\(\s*['"]([^'"]+)['"]/g,
    /\bProcessStartInfo\(\s*"([^"]+)"/g,
    /subprocess\.(?:run|Popen|check_call|check_output)\(\s*\[?\s*["']([^"']+)["']/g
  ];
  for (const file of installerSources) {
    const source = fs.readFileSync(file, 'utf8');
    for (const extractor of extractors)
      for (const match of source.matchAll(extractor))
        assert.ok(declared.has(match[1]),
          `${path.relative(REPOSITORY_ROOT, file)} invokes undeclared global tool '${match[1]}'`);
  }
  // The Node home's TypeScript build is realized by the compiler that home
  // declares and installs, run by the interpreter already executing the
  // installer: a missing or broken global npm cannot fail an install.
  const nodeInstaller = fs.readFileSync(installerSources[0], 'utf8');
  assert.doesNotMatch(nodeInstaller, /['"](?:npm|npx|yarn|pnpm|corepack|pip|pip3|poetry|uv|bun)['"]/);
  assert.match(nodeInstaller, /'typescript', 'bin', 'tsc'/);
  assert.match(nodeInstaller, /spawnSync\(process\.execPath/);
  assert.ok(fs.existsSync(path.join(installHome, 'typescript', 'node_modules', 'typescript', 'bin', 'tsc')),
    'the TypeScript home contains the compiler its build path uses');
});

test('the staged runtime dependency set is present and recorded in the manifest', () => {
  const staged = collectStagedDependencies(NODE_DEPENDENCY_ROOT);
  const names = staged.map(entry => entry.name);
  for (const required of ['mssql', 'ajv', 'typescript', '@sda/semantic-execution-graph-resolver']) {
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
    credentialReferences: DECLARED_CREDENTIAL_REFERENCES, bootCredentialReference: DECLARED_BOOT_REFERENCE,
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
    const options = { storeLocator: locator, estate: declaredEstate(root) };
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
    await assert.rejects(() => provisionKernel(
      { storeLocator: path.join(root, 'sealed-vault'), estate: declaredEstate(root) }, 'provision-sentinel', { realization: null }),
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

function declaredSuite(helloObservedDigest) {
  return {
    suiteType: 'sfx-kernel-acceptance-suite.v1',
    suiteId: 'node-conformance-suite',
    invocations: [
      {
        id: 'declared-hello', command: 'capability invoke declared-hello', operation: 'invoke',
        request: { object: 'capability', verb: 'invoke', subject: 'conformance-hello', input: {} },
        observed: [
          { name: 'observedPathDigest', path: 'result.observedPathDigest' },
          { name: 'canonicalGraphDigest', path: 'evidence.graph.canonicalGraphDigest' },
          { name: 'realizedGraphDigest', path: 'evidence.graph.realizedGraphDigest' }
        ],
        expect: [{
          label: 'recorded-parity', conditions: [
            { condition: 'equals', path: 'observedPathDigest', value: helloObservedDigest },
            { condition: 'equals', path: 'canonicalGraphDigest', value: HELLO_CANONICAL },
            { condition: 'equals', path: 'realizedGraphDigest', value: HELLO_REALIZED }
          ]
        }]
      },
      {
        id: 'declared-equity', command: 'capability invoke declared-equity', operation: 'invoke',
        request: { object: 'capability', verb: 'invoke', subject: 'conformance-equity', input: {} },
        observed: [
          { name: 'observedPathDigest', path: 'result.observedPathDigest' },
          { name: 'outcomeVariant', path: 'result.outcomeVariant' },
          { name: 'payload', path: 'result.outcome.payload' },
          { name: 'symbol', path: 'result.outcome.payload.symbol' },
          { name: 'observedPrice', path: 'result.outcome.payload.observedPrice' },
          { name: 'marketState', path: 'result.outcome.payload.marketState' },
          { name: 'reasonCode', path: 'result.outcome.reasonCode' }
        ],
        expect: [
          { label: 'resolved-live', conditions: [
            { condition: 'equals', path: 'observedPathDigest', value: EQUITY_OBSERVED },
            { condition: 'equals', path: 'outcomeVariant', value: 'EQUITY_RESOLVED_VARIANT' },
            { condition: 'equals', path: 'symbol', value: 'DECLARED_SYMBOL' },
            { condition: 'number-greater-than', path: 'observedPrice', value: 0 },
            { condition: 'present', path: 'marketState' }
          ] },
          { label: 'declared-unavailable', conditions: [
            { condition: 'equals', path: 'observedPathDigest', value: EQUITY_OBSERVED },
            { condition: 'equals', path: 'outcomeVariant', value: 'EQUITY_UNAVAILABLE_VARIANT' },
            { condition: 'empty', path: 'payload' },
            { condition: 'present', path: 'reasonCode' }
          ] }
        ]
      },
      {
        id: 'declared-objective', command: 'capability observe declared-objective', operation: 'observe',
        request: { object: 'capability', verb: 'observe', subject: 'conformance-objective', observationAltitudes: ['scenario'] },
        observed: [
          { name: 'observedPathDigest', path: 'observedPathDigest' },
          { name: 'overlay', path: 'overlay' },
          { name: 'story', path: 'story' }
        ],
        expect: [{
          label: 'recorded-observation', conditions: [
            { condition: 'equals', path: 'observedPathDigest', value: OBJECTIVE_OBSERVED },
            { condition: 'present', path: 'overlay' },
            { condition: 'present', path: 'story' }
          ]
        }]
      }
    ]
  };
}

function fakeInstall(root, helloObservedDigest, responseHelloDigest = helloObservedDigest) {
  const staging = path.join(root, 'staging');
  fs.mkdirSync(staging, { recursive: true });
  fs.writeFileSync(path.join(staging, 'kernel-acceptance-suite.json'),
    `${JSON.stringify(declaredSuite(helloObservedDigest), null, 2)}\n`);
  fs.writeFileSync(path.join(staging, 'fake-entry.mjs'), `import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
if (process.env.DB_CONNECTION_STRING !== undefined || process.env.RAPID_API_KEY !== undefined) process.exit(9);
const envelope = JSON.parse(fs.readFileSync(0, 'utf8'));
const root = path.dirname(fileURLToPath(import.meta.url));
const responses = JSON.parse(fs.readFileSync(path.join(root, 'responses.json'), 'utf8'));
const response = responses[envelope.request.subject];
if (response === undefined) process.exit(3);
process.stdout.write(response);
`);
  fs.writeFileSync(path.join(staging, 'responses.json'), JSON.stringify({
    'conformance-hello': fakeDelivery({
      result: {
        observedPathDigest: responseHelloDigest,
        outcome: { contractId: 'declared-hello-contract.v1', payload: { message: 'Hello, World!' } }
      },
      evidence: { graph: { canonicalGraphDigest: HELLO_CANONICAL, realizedGraphDigest: HELLO_REALIZED } }
    }),
    'conformance-equity': fakeDelivery({
      result: {
        observedPathDigest: EQUITY_OBSERVED,
        outcomeVariant: 'EQUITY_RESOLVED_VARIANT',
        outcome: { contractId: 'declared-equity-contract.v1',
          payload: { symbol: 'DECLARED_SYMBOL', observedPrice: 354.065, marketState: 'REGULAR' } }
      }
    }),
    'conformance-objective': fakeDelivery({
      observedPathDigest: OBJECTIVE_OBSERVED,
      overlay: { counts: { plannedCells: 716, observedCells: 716 } },
      story: { scenario: { scenarioId: 'declared-objective' } },
      result: {},
      evidence: {}
    })
  }, null, 2));
  const artifactDigest = artifactDigestOf(staging);
  const installDir = path.join(root, artifactDigest.slice('sha256:'.length));
  fs.renameSync(staging, installDir);
  const manifest = buildManifest({
    rid: 'win-x64', language: 'node', revision: 'a'.repeat(40), sourceState: 'clean',
    publishCommand: 'publish', artifactDigest, entryPoint: 'fake-entry.mjs',
    entryInterpreter: process.execPath, entryArgs: ['{installRoot}/fake-entry.mjs'],
    observationStatus: 'OFFERED', vaultStatus: 'OBSERVED', conformanceReceipt: 'receipt.json',
    credentialReferences: DECLARED_CREDENTIAL_REFERENCES, bootCredentialReference: DECLARED_BOOT_REFERENCE
  });
  fs.writeFileSync(path.join(installDir, 'kernel-install-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return { installDir, manifest };
}

test('accept runs the installed entry and writes a manifest-stamped receipt', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sfx-accept-'));
  const decoy = process.env.RAPID_API_KEY;
  process.env.RAPID_API_KEY = 'acceptance-decoy-never-observed';
  try {
    const { installDir, manifest } = fakeInstall(root, HELLO_OBSERVED);
    const accepted = acceptKernel({ installRoot: installDir });
    assert.equal(accepted.status, 'ACCEPTED');
    assert.equal(accepted.receiptPath, path.join(installDir, ACCEPTANCE_RECEIPT_NAME));
    const receipt = JSON.parse(fs.readFileSync(accepted.receiptPath, 'utf8'));
    assert.equal(receipt.receiptType, ACCEPTANCE_RECEIPT_TYPE);
    assert.equal(receipt.status, 'ACCEPTED');
    assert.equal(receipt.manifestDigest, manifest.manifestDigest);
    assert.equal(receipt.artifactDigest, manifest.artifactDigest);
    assert.equal(receipt.suite.suiteId, 'node-conformance-suite');
    assert.match(receipt.suite.suiteDigest, /^sha256:[0-9a-f]{64}$/);
    assert.equal(receipt.invocations.length, 3);
    assert.ok(receipt.invocations.every(invocation => invocation.matched));
    assert.deepEqual(receipt.credentialEnvironment.scrubbed, manifest.vaultRealization.credentialReferences);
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

test('accept evaluates a declared document passed in options', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sfx-accept-document-'));
  try {
    const { installDir } = fakeInstall(root, HELLO_OBSERVED);
    const document = declaredSuite(HELLO_OBSERVED);
    document.invocations.push({
      id: 'declared-hello-again', command: 'capability invoke declared-hello-again', operation: 'invoke',
      request: { object: 'capability', verb: 'invoke', subject: 'conformance-hello', input: {} },
      observed: [{ name: 'observedPathDigest', path: 'result.observedPathDigest' }],
      expect: [{ label: 'recorded-parity', conditions: [
        { condition: 'equals', path: 'observedPathDigest', value: HELLO_OBSERVED }
      ] }]
    });
    const accepted = acceptKernel({ installRoot: installDir, suiteDocument: document });
    assert.equal(accepted.receipt.invocations.length, 4);
    assert.ok(accepted.receipt.invocations.every(invocation => invocation.matched));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('accept fails closed on a mismatch and records the rejection', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sfx-accept-'));
  try {
    const { installDir } = fakeInstall(root, HELLO_OBSERVED, `sha256:${'0'.repeat(64)}`);
    assert.throws(() => acceptKernel({ installRoot: installDir }),
      error => error instanceof KernelInstallError && error.code === 'ACCEPTANCE_REJECTED' && error.exitCode === 4);
    const receipt = JSON.parse(fs.readFileSync(path.join(installDir, ACCEPTANCE_RECEIPT_NAME), 'utf8'));
    assert.equal(receipt.status, 'REJECTED');
    assert.equal(receipt.invocations.find(invocation => invocation.id === 'declared-hello').matched, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the manifest declares the estate-declared vault credential references acceptance scrubs', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sfx-install-declared-'));
  try {
    const declared = readDeclaredVaultReferences(declaredEstate(root));
    assert.deepEqual(declared.credentialReferences, DECLARED_CREDENTIAL_REFERENCES);
    assert.equal(declared.bootCredentialReference, DECLARED_BOOT_REFERENCE);
    const manifest = buildManifest({
      rid: 'win-x64', language: 'node', revision: 'a'.repeat(40), sourceState: 'clean',
      publishCommand: 'publish', artifactDigest: `sha256:${'b'.repeat(64)}`,
      entryPoint: 'entry.mjs', entryInterpreter: process.execPath, entryArgs: ['--stdin-envelope'],
      observationStatus: 'OFFERED', vaultStatus: 'OBSERVED', conformanceReceipt: 'receipt.json',
      credentialReferences: declared.credentialReferences, bootCredentialReference: declared.bootCredentialReference
    });
    assert.deepEqual(manifest.vaultRealization.credentialReferences, DECLARED_CREDENTIAL_REFERENCES);
    assert.equal(manifest.vaultRealization.bootCredentialReference, DECLARED_BOOT_REFERENCE);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('install and provision fail closed when the estate declares no vault roster', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sfx-install-undeclared-'));
  try {
    assert.throws(() => readDeclaredVaultReferences(undefined),
      error => error instanceof KernelInstallError && error.code === 'KERNEL_VAULT_REFERENCES_NOT_DECLARED');
    assert.throws(() => readDeclaredVaultReferences(path.join(root, 'no-estate')),
      error => error instanceof KernelInstallError && error.code === 'KERNEL_VAULT_REFERENCES_NOT_DECLARED');
    assert.throws(() => readDeclaredVaultReferences(root),
      error => error instanceof KernelInstallError && error.code === 'KERNEL_VAULT_REFERENCES_NOT_DECLARED');

    const empty = path.join(root, 'empty-estate');
    fs.mkdirSync(path.join(empty, 'config'), { recursive: true });
    fs.writeFileSync(path.join(empty, 'config', 'kernel-vault-references.json'), `${JSON.stringify({
      declarationType: 'sfx-kernel-vault-references.v1', credentialReferences: []
    }, null, 2)}\n`);
    assert.throws(() => readDeclaredVaultReferences(empty),
      error => error instanceof KernelInstallError && error.code === 'KERNEL_VAULT_REFERENCES_NOT_DECLARED');

    assert.throws(() => installKernel({ rid: 'win-x64', outputDir: path.join(root, 'install'), sourceRoot: REPOSITORY_ROOT }),
      error => error instanceof KernelInstallError && error.code === 'KERNEL_VAULT_REFERENCES_NOT_DECLARED');
    assert.throws(() => buildManifest({
      rid: 'win-x64', language: 'node', revision: 'a'.repeat(40), sourceState: 'clean',
      publishCommand: 'publish', artifactDigest: `sha256:${'b'.repeat(64)}`,
      entryPoint: 'entry.mjs', entryInterpreter: process.execPath, entryArgs: ['--stdin-envelope'],
      observationStatus: 'OFFERED', vaultStatus: 'OBSERVED', conformanceReceipt: 'receipt.json'
    }), error => error instanceof KernelInstallError && error.code === 'KERNEL_VAULT_REFERENCES_NOT_DECLARED');

    const realization = {
      realizationId: 'conformance-keystore',
      releaseKeyHandle: () => ({ vaultId: 'vault-conformance', keyVersion: 1, keyBytes: Buffer.alloc(32, 7) })
    };
    await assert.rejects(
      () => provisionKernel({ storeLocator: path.join(root, 'undeclared-vault') }, 'provision-sentinel', { realization }),
      error => error instanceof KernelInstallError && error.code === 'CREDENTIAL_REFERENCE_NOT_DECLARED');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('acceptance environment scrubs every declared credential name and resolve prefers a manifest', () => {
  const { environment, present } = acceptanceEnvironment(
    { PATH: '/bin', RAPID_API_KEY: 'decoy', db_connection_string: 'decoy' },
    ['RAPID_API_KEY', 'DB_CONNECTION_STRING']);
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
