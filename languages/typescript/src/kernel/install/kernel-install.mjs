#!/usr/bin/env node
// SideFX kernel bootstrap installer -- resolver (0) for the Node kernel.
//
// The bootstrap installer is one of the irreducible three (frontdoor/loader,
// database runner, bootstrap installer): it cannot be declared, so it lives in
// the kernel and every minimum language carries its own native body of the same
// contract. This Node body publishes the Node kernel tree, admits it by digest
// into a versioned install root, writes the install manifest and receipt, and
// switches or verifies an estate's process deliveries against it.
//
// Contract (identical in languages/python/src/scenario_kernel/kernel/install
// and languages/csharp/src/ScenarioKernel/Install):
//   install   --rid <rid> [--output-dir <dir>] [--source-root <dir>] [--allow-dirty]
//   verify    --install-root <dir>
//   switch    --estate <dir> (--manifest <file> | --install-root <dir>) [--deliveries a,b]
//   provision [--install-root <dir>] [--reference-name NAME] [--replace]
//             [--store-locator LOCATOR] [--maximum-secret-bytes N]
//             (the secret is read from stdin; never from the environment)
//   accept    [--install-root <dir>] [--manifest <file>] [--timeout MS]
//
// schema: sfx-kernel-install-manifest.v1, sfx-kernel-acceptance.v1
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createGovernedEffectContext, expandEnvironmentReferences } from '../../../runtimes/node/native-mechanic-primitives.mjs';
import { storeSecret } from '../../../runtimes/node/secret-vault-provider.mjs';

const INSTALL_ROOT = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SOURCE_ROOT = path.resolve(INSTALL_ROOT, '..', '..', '..', '..', '..');

export const MANIFEST_TYPE = 'sfx-kernel-install-manifest.v1';
export const CARRIER_CONTRACT = 'sfx-command-delivery.v1';
export const KERNEL_SPECIFICATION = 'scenario-kernel.v1';
export const OBSERVATION_PREFIX = 'SFX_OBSERVATION';
export const RECEIPT_TYPE = 'sfx-kernel-install-receipt.v1';
export const INSTALL_ROOT_TOKEN = '{installRoot}';

export const RIDS = Object.freeze({
  'win-x64': { hostOs: 'windows', hostArch: 'x64', entryPoint: 'KernelEntry.exe' },
  'osx-x64': { hostOs: 'macos', hostArch: 'x64', entryPoint: 'KernelEntry' },
  'osx-arm64': { hostOs: 'macos', hostArch: 'arm64', entryPoint: 'KernelEntry' },
  'linux-x64': { hostOs: 'linux', hostArch: 'x64', entryPoint: 'KernelEntry' },
  'linux-arm64': { hostOs: 'linux', hostArch: 'arm64', entryPoint: 'KernelEntry' }
});

const VAULT_REALIZATIONS = Object.freeze({
  windows: { providerProfileId: 'windows-credential-store-provider', keystore: 'DPAPI/CNG', storeLocator: '%LOCALAPPDATA%\\sfx\\vault', module: 'languages/typescript/runtimes/node/windows-credential-store-provider.mjs', export: 'createWindowsCredentialStoreRealization' },
  macos: { providerProfileId: 'macos-keychain-credential-store-provider', keystore: 'Keychain', storeLocator: '~/Library/Application Support/sfx/vault', module: 'languages/typescript/runtimes/node/macos-keychain-credential-store-provider.mjs', export: 'createMacosKeychainCredentialStoreRealization' },
  linux: { providerProfileId: 'linux-secret-service-credential-store-provider', keystore: 'Secret Service/TPM', storeLocator: '${XDG_DATA_HOME:-~/.local/share}/sfx/vault', module: 'languages/typescript/runtimes/node/linux-secret-service-credential-store-provider.mjs', export: 'createLinuxSecretServiceCredentialStoreRealization' }
});

export const DEFAULT_CREDENTIAL_REFERENCE = 'DB_CONNECTION_STRING';
export const DEFAULT_MAXIMUM_SECRET_BYTES = 8192;
export const RUNTIME_DEPENDENCY_SECTIONS = Object.freeze(['dependencies', 'optionalDependencies']);

export const ACCEPTANCE_RECEIPT_TYPE = 'sfx-kernel-acceptance.v1';
export const ACCEPTANCE_RECEIPT_NAME = 'kernel-acceptance-receipt.json';
export const DEFAULT_ACCEPTANCE_TIMEOUT_MS = 600_000;
export const OBJECTIVE_TEXT = "What is Broadcom's current market price?";
export const SAY_HELLO_WORLD_OBSERVED_PATH_DIGEST = 'sha256:20864ba25e20de3698d3affd2303f6064a7f50528ae79db9c33f24847a7f70ba';
export const SAY_HELLO_WORLD_CANONICAL_GRAPH_DIGEST = 'sha256:8b859397e5bf18f8d24580ecfb3859fedc09f4150a69b40f7447273cbb014931';
export const SAY_HELLO_WORLD_REALIZED_GRAPH_DIGEST = 'sha256:f7655bd9b1897fb19e823a226f0e9538f7ec9f6c85a0374c0f0f866b999a72de';
export const EQUITY_OBSERVED_PATH_DIGEST = 'sha256:c507678e9cd9600d502a2f86f3fbc9d0c102270be93a571926efc605c19879eb';
export const OBJECTIVE_OBSERVED_PATH_DIGEST = 'sha256:26c85c04c7ed278950d5d108b8568232cb00a742ebb7f3db3c76a8fc0accfb73';

// The credential names the acceptance child processes must not see. The boot
// credential and every downstream provider credential resolve through the
// declared vault realization, never through the process environment.
export const CREDENTIAL_ENVIRONMENT_NAMES = Object.freeze([
  'DB_CONNECTION_STRING', 'RAPID_API_KEY', 'LOC_OPENAI_API_KEY', 'LOC_GEMINI_API_KEY', 'sidefx-connection-string'
]);

export const ACCEPTANCE_INVOCATIONS = Object.freeze([
  {
    id: 'invoke-say-hello-world',
    command: 'capability invoke say-hello-world --input {}',
    operation: 'invoke',
    request: { object: 'capability', verb: 'invoke', subject: 'say-hello-world', input: {} }
  },
  {
    id: 'invoke-resolve-equity-market-price-evidence',
    command: 'capability invoke resolve-equity-market-price-evidence --display --input AVGO',
    operation: 'invoke',
    request: { object: 'capability', verb: 'invoke', subject: 'resolve-equity-market-price-evidence', display: true, input: 'AVGO' }
  },
  {
    id: 'observe-request-capability-from-objective',
    command: `capability observe request-capability-from-objective --input "${OBJECTIVE_TEXT}" --json`,
    operation: 'observe',
    request: {
      object: 'capability', verb: 'observe', subject: 'request-capability-from-objective',
      display: true, input: OBJECTIVE_TEXT, observationAltitudes: ['scenario']
    }
  }
]);

const RECORDED_PARITY = Object.freeze({
  fixture: 'say-hello-world',
  observedPathDigest: 'sha256:20864ba25e20de3698d3affd2303f6064a7f50528ae79db9c33f24847a7f70ba',
  canonicalGraphDigest: 'sha256:8b859397e5bf18f8d24580ecfb3859fedc09f4150a69b40f7447273cbb014931',
  realizedGraphDigest: 'sha256:f7655bd9b1897fb19e823a226f0e9538f7ec9f6c85a0374c0f0f866b999a72de'
});

const BOOT_CONFIGURATION_NAME = 'kernel-host.json';
const METADATA_FILES = new Set(['kernel-install-manifest.json', 'kernel-manifest.json', 'kernel-install-receipt.json', 'kernel-acceptance-receipt.json']);
const NODE_KERNEL_ENTRY = 'languages/typescript/src/kernel/bootstrap/entry.mjs';
const NODE_KERNEL_INPUTS = Object.freeze([
  ['languages/typescript/src/kernel', 'languages/typescript/src/kernel'],
  ['languages/typescript/runtimes/node', 'languages/typescript/runtimes/node'],
  ['languages/typescript/dist', 'languages/typescript/dist'],
  ['kernel/semantic-authority', 'kernel/semantic-authority'],
  ['node_modules', 'node_modules']
]);

const HELP = `SideFX Node kernel install (resolver 0)
Publish the Node ScenarioKernel into a digest-named, immutable install root with
an admission manifest and a receipt, then switch or verify an estate's process
deliveries against it.

  kernel-install.mjs install [--rid <rid>] [--output-dir <dir>] [options]
  kernel-install.mjs verify  --install-root <dir>
  kernel-install.mjs switch  --estate <dir> (--manifest FILE | --install-root DIR) [--deliveries a,b]
  kernel-install.mjs provision [--install-root DIR] [options]   (secret on stdin)
  kernel-install.mjs accept  [--install-root DIR] [--manifest FILE] [--timeout MS]

Options:
  --rid NAME              win-x64 | osx-x64 | osx-arm64 | linux-x64 | linux-arm64 (default: host)
  --output-dir DIR        install root (default: the host OS convention)
  --source-root DIR       SDA checkout (default: this repository)
  --kernel-language NAME  node (default: node)
  --allow-dirty           admit a working tree; the source state is recorded
  --reference-name NAME   provision: credential reference (default: DB_CONNECTION_STRING)
  --replace               provision: explicitly overwrite an existing vault entry
  --store-locator LOC     provision: declared vault locator (default: the host profile location)
  --maximum-secret-bytes N  provision: bound on the secret size (default: 8192)
  --timeout MS            accept: per-invocation bound (default: 600000)
  --help, -h              Show this help

provision stores the ground credential directly in the declared vault through
the host's credential-store realization (resolver 0). The secret is read from
standard input; the command never reads it from the environment and refuses to
overwrite an existing entry without --replace. A host whose realization is
unavailable fails closed with VAULT_SEALED.

accept runs the three recorded acceptance invocations against the admitted
entry's declared delivery command with every credential environment name
absent, compares the outcome digests, writes a manifest-stamped
sfx-kernel-acceptance.v1 receipt next to the install manifest, and exits
nonzero on any mismatch.

Exit 0: installed/already installed/verified/switched/provisioned/accepted.
Exit 2: usage. Exit 4: source, publish, integrity, vault, bootstrap-credential
or acceptance failure.
`;

export class KernelInstallError extends Error {
  constructor(code, message, exitCode = 4, details = undefined) {
    super(message);
    this.name = 'KernelInstallError';
    this.code = code;
    this.exitCode = exitCode;
    this.details = details;
  }
}

function requireValue(value, code, message, exitCode = 2) {
  if (!value) throw new KernelInstallError(code, message, exitCode);
  return value;
}

export function hostRid(platform = process.platform, architecture = process.arch) {
  const osName = platform === 'win32' ? 'win' : platform === 'darwin' ? 'osx' : platform === 'linux' ? 'linux' : null;
  const arch = architecture === 'x64' ? 'x64' : architecture === 'arm64' ? 'arm64' : null;
  if (osName === null || arch === null) throw new KernelInstallError('KERNEL_RID_UNSUPPORTED', `Unsupported host ${platform}/${architecture}.`, 2);
  const rid = `${osName}-${arch}`;
  if (!RIDS[rid]) throw new KernelInstallError('KERNEL_RID_UNSUPPORTED', `Unsupported host ${platform}/${architecture}.`, 2);
  return rid;
}

export function defaultInstallRoot(environment = process.env, platform = process.platform) {
  if (platform === 'win32') {
    const localAppData = environment.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'sfx', 'kernel');
  }
  if (platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'sfx', 'kernel');
  const dataHome = environment.XDG_DATA_HOME && environment.XDG_DATA_HOME.length > 0
    ? environment.XDG_DATA_HOME : path.join(os.homedir(), '.local', 'share');
  return path.join(dataHome, 'sfx', 'kernel');
}

export function parseArguments(argv, mode = null) {
  const values = {};
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    if (token === '--help' || token === '-h') { values.help = true; continue; }
    if (!token.startsWith('--')) throw new KernelInstallError('USAGE_ERROR', `Unknown operand ${token}. Run --help.`, 2);
    const separator = token.indexOf('=');
    const option = separator >= 0 ? token.slice(0, separator) : token;
    // Boolean flags never consume the next token; they are complete options.
    if (option === '--allow-dirty') { values.allowDirty = true; continue; }
    if (option === '--replace') { values.replace = true; continue; }
    const value = separator >= 0 ? token.slice(separator + 1) : argv[++index];
    if (value === undefined) throw new KernelInstallError('USAGE_ERROR', `Option ${option} requires a value. Run --help.`, 2);
    switch (option) {
      case '--rid': values.rid = value; break;
      case '--output-dir': values.outputDir = value; break;
      case '--source-root': values.sourceRoot = value; break;
      case '--manifest': values.manifest = value; break;
      case '--install-root': values.installRoot = value; break;
      case '--estate': values.estate = value; break;
      case '--deliveries': values.deliveries = value.split(',').map(item => item.trim()).filter(item => item.length > 0); break;
      case '--kernel-language': values.kernelLanguage = value; break;
      case '--reference-name': values.referenceName = value; break;
      case '--store-locator': values.storeLocator = value; break;
      case '--maximum-secret-bytes': {
        const parsed = Number(value);
        if (!Number.isInteger(parsed) || parsed < 1) throw new KernelInstallError('USAGE_ERROR', `${option} requires a positive integer.`, 2);
        values.maximumSecretBytes = parsed; break;
      }
      case '--timeout': {
        const parsed = Number(value);
        if (!Number.isInteger(parsed) || parsed < 1) throw new KernelInstallError('USAGE_ERROR', `${option} requires a positive integer.`, 2);
        values.timeout = parsed; break;
      }
      default: throw new KernelInstallError('USAGE_ERROR', `Unknown option ${option}. Run --help.`, 2);
    }
  }
  if (mode !== null) values.mode = mode;
  return values;
}

export function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function manifestDigestOf(manifest) {
  const { manifestDigest: _digest, publishedAt: _publishedAt, ...digestible } = manifest;
  return `sha256:${sha256Hex(Buffer.from(stableJson(digestible), 'utf8'))}`;
}

export function listFiles(root) {
  const found = [];
  const visit = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0)) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile()) found.push(path.relative(root, absolute).split(path.sep).join('/'));
    }
  };
  visit(root);
  return found.sort();
}

export function artifactDigestOf(root, excluded = METADATA_FILES) {
  const lines = [];
  for (const relative of listFiles(root)) {
    if (excluded.has(relative)) continue;
    lines.push(`${relative}\t${sha256Hex(fs.readFileSync(path.join(root, relative)))}`);
  }
  return `sha256:${sha256Hex(Buffer.from(`${lines.join('\n')}\n`, 'utf8'))}`;
}

function git(sourceRoot, args) {
  const result = spawnSync('git', ['-C', sourceRoot, ...args], { encoding: 'utf8', shell: false });
  if (result.status !== 0) return null;
  return result.stdout.trim();
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

export function buildManifest({
  rid, language, revision, sourceState, publishCommand, artifactDigest,
  entryPoint, entryInterpreter, entryArgs, observationStatus, vaultStatus, conformanceReceipt,
  stagedDependencies = []
}) {
  const profile = RIDS[rid];
  const manifest = {
    manifestType: MANIFEST_TYPE,
    kernelLanguage: language,
    kernelSpecification: KERNEL_SPECIFICATION,
    hostOs: profile.hostOs,
    hostArch: profile.hostArch,
    rid,
    entryPoint,
    entryInterpreter: entryInterpreter ?? null,
    entryArgs,
    carrierContract: CARRIER_CONTRACT,
    observationChannel: { stream: 'stderr', prefix: OBSERVATION_PREFIX, status: observationStatus },
    sdaRevision: revision,
    sourceState,
    publishCommand,
    artifactDigest,
    manifestDigest: null,
    vaultRealization: { ...VAULT_REALIZATIONS[profile.hostOs], status: vaultStatus },
    parity: { ...RECORDED_PARITY },
    conformanceReceipt,
    stagedDependencies,
    publishedAt: new Date().toISOString()
  };
  manifest.manifestDigest = manifestDigestOf(manifest);
  return manifest;
}

// The runtime dependencies the installed entry needs to connect and execute:
// the declared production dependencies (plus any optional dependency the host
// profile installed). The presence check is the staging sufficiency gate: an
// absent required module fails the install closed before any tree is admitted.
export function collectStagedDependencies(sourceRoot) {
  const workspace = readJson(path.join(sourceRoot, 'package.json'));
  const staged = [];
  const missing = [];
  for (const section of RUNTIME_DEPENDENCY_SECTIONS) {
    const required = section === 'dependencies';
    const declared = workspace[section] ?? {};
    for (const name of Object.keys(declared).sort()) {
      const installedFile = path.join(sourceRoot, 'node_modules', ...name.split('/'), 'package.json');
      if (!fs.existsSync(installedFile)) {
        if (required) missing.push(name);
        continue;
      }
      const installed = readJson(installedFile);
      staged.push({
        name,
        version: typeof installed.version === 'string' && installed.version.length > 0 ? installed.version : declared[name],
        kind: required ? 'npm-module' : 'npm-module-optional'
      });
    }
  }
  if (missing.length > 0) {
    throw new KernelInstallError('KERNEL_RUNTIME_DEPENDENCY_MISSING',
      `Runtime dependencies are not installed under ${sourceRoot}/node_modules: ${missing.join(', ')}.`, 4,
      { missing });
  }
  return staged;
}

function assertStagedDependencies(staging, stagedDependencies) {
  const missing = stagedDependencies
    .filter(dependency => !fs.existsSync(path.join(staging, 'node_modules', ...dependency.name.split('/'), 'package.json')))
    .map(dependency => dependency.name);
  if (missing.length > 0) {
    throw new KernelInstallError('KERNEL_RUNTIME_DEPENDENCY_MISSING',
      `Runtime dependencies are not staged into the install tree: ${missing.join(', ')}.`, 4, { missing });
  }
}

export function buildCompatibilityManifest({ rid, revision, artifactDigest, manifestDigest, entryPoint }) {
  const manifest = {
    manifestType: 'sfx-kernel-manifest.v1',
    kernelVersion: revision,
    rid,
    entryExecutable: entryPoint,
    outputDigest: artifactDigest,
    manifestDigest
  };
  manifest.compatibilityManifestDigest = `sha256:${sha256Hex(Buffer.from(stableJson({
    kernelVersion: manifest.kernelVersion, rid: manifest.rid,
    entryExecutable: manifest.entryExecutable, outputDigest: manifest.outputDigest
  }), 'utf8'))}`;
  return manifest;
}

export function nodeEntryArgs(installRoot, hostOs) {
  // The delivered command is the Node interpreter running the admitted entry
  // from the install root under Node's permission model. The Windows host
  // realizes its DPAPI vault through the vault files and keeps their write
  // grants; the non-Windows hosts release Keychain/Secret Service keys and
  // declare read grants only, so no filesystem write is allowed.
  const sfxRoot = hostOs === 'macos'
    ? path.join(os.homedir(), 'Library', 'Application Support', 'sfx')
    : hostOs === 'linux'
      ? path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), '.local', 'share'), 'sfx')
      : path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'sfx');
  // The vault reads are granted by their own roots, never the whole sfx
  // directory: the install root lives under it, and granting the parent would
  // also grant the forbidden `embodiments` path under the install root.
  const args = [
    '--experimental-permission', '--allow-addons', '--allow-child-process',
    `--allow-fs-read=${INSTALL_ROOT_TOKEN}/languages`,
    `--allow-fs-read=${INSTALL_ROOT_TOKEN}/node_modules`,
    `--allow-fs-read=${INSTALL_ROOT_TOKEN}/kernel`,
    `--allow-fs-read=${INSTALL_ROOT_TOKEN}/${BOOT_CONFIGURATION_NAME}`,
    `--allow-fs-read=${INSTALL_ROOT_TOKEN}/package.json`,
    `--allow-fs-read=${path.join(sfxRoot, 'vault')}`,
    `--allow-fs-read=${path.join(sfxRoot, 'credential-vault-keys')}`
  ];
  if (hostOs === 'windows') {
    args.push(
      `--allow-fs-write=${path.join(sfxRoot, 'vault')}`,
      `--allow-fs-write=${path.join(sfxRoot, 'credential-vault-keys')}`
    );
  }
  args.push(
    `${INSTALL_ROOT_TOKEN}/${NODE_KERNEL_ENTRY}`,
    '--stdin-envelope', '--config', BOOT_CONFIGURATION_NAME
  );
  return args;
}

function buildNodeKernel(sourceRoot) {
  const result = spawnSync('npm', ['--prefix', 'languages/typescript', 'run', 'build'], {
    cwd: sourceRoot, encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024
  });
  if (result.error) throw new KernelInstallError('KERNEL_PUBLISH_FAILED', `npm run build could not run: ${result.error.message}`, 4);
  if (result.status !== 0) {
    throw new KernelInstallError('KERNEL_PUBLISH_FAILED', `npm run build failed with exit ${result.status}.`, 4,
      { log: `${result.stdout ?? ''}${result.stderr ?? ''}`.slice(-8192) });
  }
}

export function nodeBootConfiguration(hostOs) {
  const { storeLocator, providerProfileId, module, export: exportName } = VAULT_REALIZATIONS[hostOs];
  return {
    configurationType: 'sfx-database-memory-runtime.v1', sdaRoot: '.',
    credentialVaultStoreLocator: storeLocator,
    credentialVaultLocatorBindings: { [VAULT_REALIZATIONS.windows.storeLocator]: storeLocator },
    credentialStoreRealization: { providerProfileId, module, export: exportName }
  };
}

function publishNode(sourceRoot, staging, hostOs) {
  buildNodeKernel(sourceRoot);
  const stagedDependencies = collectStagedDependencies(sourceRoot);
  for (const [from, to] of NODE_KERNEL_INPUTS) {
    const source = path.join(sourceRoot, from);
    if (!fs.existsSync(source)) throw new KernelInstallError('KERNEL_SOURCE_ASSET_MISSING', `Missing ${from} under the source root.`, 4);
    fs.cpSync(source, path.join(staging, to), { recursive: true, dereference: true, force: true });
  }
  assertStagedDependencies(staging, stagedDependencies);
  // The installer is resolver tooling, not kernel boot code: it is not part of
  // the admitted artifact and is ignored by the source-state check.
  fs.rmSync(path.join(staging, 'languages', 'typescript', 'src', 'kernel', 'install'), { recursive: true, force: true });
  // A package scope at the install root bounds Node's ESM package.json walk to
  // the admitted tree; without it the walk escapes into the host profile.
  fs.writeFileSync(path.join(staging, 'package.json'), `${JSON.stringify({ name: 'sfx-kernel-install-root', private: true, type: 'module' }, null, 2)}\n`);
  const languages = path.join(staging, 'languages');
  fs.mkdirSync(languages, { recursive: true });
  fs.writeFileSync(path.join(languages, '.kernel-install-root'), 'sfx-kernel-install-root\n');
  fs.writeFileSync(path.join(staging, BOOT_CONFIGURATION_NAME), `${JSON.stringify(nodeBootConfiguration(hostOs), null, 2)}\n`);
  return stagedDependencies;
}

export function installKernel(options = {}) {
  const language = options.kernelLanguage ?? 'node';
  if (language !== 'node') {
    throw new KernelInstallError('KERNEL_LANGUAGE_UNSUPPORTED', `Unsupported kernel language ${language}.`, 2, { supported: ['node'] });
  }
  const rid = options.rid ?? hostRid();
  const profile = RIDS[rid];
  if (!profile) throw new KernelInstallError('KERNEL_RID_UNSUPPORTED', `Unsupported rid ${rid}.`, 2, { supported: Object.keys(RIDS) });
  const outputDir = path.resolve(options.outputDir ?? defaultInstallRoot());
  const sourceRoot = path.resolve(options.sourceRoot ?? process.env.SDA_ROOT ?? DEFAULT_SOURCE_ROOT);
  if (!fs.existsSync(path.join(sourceRoot, NODE_KERNEL_ENTRY))) {
    throw new KernelInstallError('KERNEL_SOURCE_NOT_FOUND', `No ${NODE_KERNEL_ENTRY} under ${sourceRoot}.`, 4);
  }
  const dirtyScope = ['languages/typescript/src/kernel', 'languages/typescript/runtimes/node', 'kernel/semantic-authority'];
  const dirty = git(sourceRoot, ['status', '--porcelain', '--', ...dirtyScope, ':(exclude)languages/typescript/src/kernel/install']);
  if (dirty === null) throw new KernelInstallError('KERNEL_SOURCE_NOT_A_REPOSITORY', `${sourceRoot} is not a git checkout.`, 4);
  if (dirty.length > 0 && options.allowDirty !== true) {
    throw new KernelInstallError('KERNEL_SOURCE_DIRTY', `The published inputs are dirty:\n${dirty}`, 4, { dirtyScope });
  }
  const revision = requireValue(git(sourceRoot, ['rev-parse', 'HEAD']), 'KERNEL_SOURCE_REVISION_UNKNOWN', 'Cannot resolve the source revision.', 4);
  const sourceState = dirty.length > 0 ? 'working-tree' : 'clean';
  fs.mkdirSync(outputDir, { recursive: true });
  const staging = fs.mkdtempSync(path.join(outputDir, '.staging-'));
  try {
    const stagedDependencies = publishNode(sourceRoot, staging, profile.hostOs);
    const artifactDigest = artifactDigestOf(staging);
    const digestHex = artifactDigest.slice('sha256:'.length);
    const installDir = path.join(outputDir, digestHex);
    const publishCommand = `node languages/typescript/src/kernel/install/kernel-install.mjs install --rid ${rid} --output-dir ${outputDir} --source-root ${sourceRoot} --kernel-language node${options.allowDirty === true ? ' --allow-dirty' : ''}`;
    const manifest = buildManifest({
      rid, language: 'node', revision, sourceState, publishCommand, artifactDigest,
      entryPoint: NODE_KERNEL_ENTRY,
      entryInterpreter: process.execPath,
      entryArgs: nodeEntryArgs(installDir, profile.hostOs),
      observationStatus: 'OFFERED',
      vaultStatus: profile.hostOs === 'windows' ? 'OBSERVED' : 'OWED',
      conformanceReceipt: 'evidence/vault-20260916/kernel-install/live-invoke.node.receipt.json',
      stagedDependencies
    });
    const compatibility = buildCompatibilityManifest({ rid, revision, artifactDigest, manifestDigest: manifest.manifestDigest, entryPoint: NODE_KERNEL_ENTRY });
    const manifestPath = path.resolve(options.manifest ?? path.join(installDir, 'kernel-install-manifest.json'));
    if (fs.existsSync(installDir)) {
      const existingManifestPath = path.join(installDir, 'kernel-install-manifest.json');
      if (!fs.existsSync(existingManifestPath)) throw new KernelInstallError('KERNEL_INSTALL_DIGEST_MISMATCH', `Install root ${installDir} has no manifest.`, 4);
      const existing = readJson(existingManifestPath);
      const recomputedArtifact = artifactDigestOf(installDir);
      if (existing.artifactDigest !== artifactDigest || manifestDigestOf(existing) !== existing.manifestDigest
        || recomputedArtifact !== artifactDigest || existing.rid !== rid || existing.kernelLanguage !== 'node') {
        throw new KernelInstallError('KERNEL_INSTALL_DIGEST_MISMATCH', `Existing install ${installDir} does not verify against ${artifactDigest}.`, 4,
          { expectedArtifactDigest: artifactDigest, recomputedArtifactDigest: recomputedArtifact });
      }
      const receipt = receiptOf({ status: 'ALREADY_INSTALLED', existing, installDir, manifestPath: existingManifestPath });
      writeJson(path.join(installDir, 'kernel-install-receipt.json'), receipt);
      fs.rmSync(staging, { recursive: true, force: true });
      return { status: 'ALREADY_INSTALLED', outputDir, installDir, manifestPath: existingManifestPath, manifest: existing, receipt };
    }
    fs.renameSync(staging, installDir);
    writeJson(path.join(installDir, 'kernel-install-manifest.json'), manifest);
    writeJson(path.join(installDir, 'kernel-manifest.json'), compatibility);
    const verifiedArtifact = artifactDigestOf(installDir);
    if (verifiedArtifact !== artifactDigest) {
      throw new KernelInstallError('KERNEL_INSTALL_DIGEST_MISMATCH',
        `Installed tree ${installDir} does not verify against ${artifactDigest}.`, 4,
        { expectedArtifactDigest: artifactDigest, recomputedArtifactDigest: verifiedArtifact });
    }
    const receipt = receiptOf({ status: 'INSTALLED', existing: manifest, installDir, manifestPath: path.join(installDir, 'kernel-install-manifest.json') });
    writeJson(path.join(installDir, 'kernel-install-receipt.json'), receipt);
    if (manifestPath !== path.join(installDir, 'kernel-install-manifest.json')) writeJson(manifestPath, manifest);
    return { status: 'INSTALLED', outputDir, installDir, manifestPath, manifest, receipt };
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw error;
  }
}

function receiptOf({ status, existing, installDir, manifestPath }) {
  return {
    receiptType: RECEIPT_TYPE,
    status,
    rid: existing.rid,
    kernelLanguage: existing.kernelLanguage,
    entryPoint: existing.entryPoint,
    entryInterpreter: existing.entryInterpreter ?? null,
    manifestPath,
    manifestDigest: existing.manifestDigest,
    artifactDigest: existing.artifactDigest,
    sdaRevision: existing.sdaRevision,
    sourceState: existing.sourceState ?? 'clean',
    publishCommand: existing.publishCommand,
    installRoot: installDir,
    verified: true,
    observationChannelStatus: existing.observationChannel?.status ?? null,
    vaultRealizationStatus: existing.vaultRealization?.status ?? null,
    publishedAt: new Date().toISOString()
  };
}

export function verifyInstall(options = {}) {
  const installRoot = path.resolve(requireValue(options.installRoot, 'KERNEL_INSTALL_ROOT_REQUIRED', '--install-root is required.'));
  const manifestPath = path.resolve(options.manifest ?? path.join(installRoot, 'kernel-install-manifest.json'));
  if (!fs.existsSync(manifestPath)) throw new KernelInstallError('KERNEL_INSTALL_NOT_FOUND', `No ${manifestPath}.`, 4);
  const manifest = readJson(manifestPath);
  if (manifest.manifestType !== MANIFEST_TYPE) throw new KernelInstallError('KERNEL_MANIFEST_REJECTED', `Expected ${MANIFEST_TYPE}.`, 4);
  if (path.basename(installRoot) !== manifest.artifactDigest.slice('sha256:'.length)) {
    throw new KernelInstallError('KERNEL_INSTALL_DIGEST_MISMATCH', `Install root ${installRoot} is not named by ${manifest.artifactDigest}.`, 4);
  }
  if (manifestDigestOf(manifest) !== manifest.manifestDigest) {
    throw new KernelInstallError('KERNEL_INSTALL_DIGEST_MISMATCH', `Manifest ${manifestPath} does not verify.`, 4);
  }
  const recomputed = artifactDigestOf(installRoot);
  if (recomputed !== manifest.artifactDigest) {
    throw new KernelInstallError('KERNEL_INSTALL_DIGEST_MISMATCH', `Install tree ${installRoot} does not verify against ${manifest.artifactDigest}.`, 4,
      { expectedArtifactDigest: manifest.artifactDigest, recomputedArtifactDigest: recomputed });
  }
  return { status: 'VERIFIED', installRoot, manifestPath, manifest, artifactDigest: manifest.artifactDigest, manifestDigest: manifest.manifestDigest };
}

function newestManifest(installRoot) {
  const manifests = [];
  for (const entry of fs.readdirSync(installRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(installRoot, entry.name, 'kernel-install-manifest.json');
    if (fs.existsSync(candidate)) manifests.push({ candidate, modified: fs.statSync(candidate).mtimeMs });
  }
  manifests.sort((left, right) => right.modified - left.modified);
  if (manifests.length === 0) throw new KernelInstallError('KERNEL_INSTALL_NOT_FOUND', `No admitted install under ${installRoot}.`, 4);
  return manifests[0].candidate;
}

export function switchEstate(options = {}) {
  const estate = path.resolve(requireValue(options.estate, 'ESTATE_REQUIRED', '--estate is required.'));
  const configPath = path.join(estate, 'sfx.config.json');
  if (!fs.existsSync(configPath)) throw new KernelInstallError('ESTATE_CONFIGURATION_NOT_FOUND', `No ${configPath}.`, 4);
  const config = readJson(configPath);
  if (config.configurationType !== 'sfx-project.v1') throw new KernelInstallError('ESTATE_CONFIGURATION_REJECTED', 'Expected sfx-project.v1.', 4);
  const manifestPath = path.resolve(options.manifest ?? newestManifest(path.resolve(requireValue(options.installRoot, 'KERNEL_INSTALL_ROOT_REQUIRED', '--manifest or --install-root is required.'))));
  const verified = verifyInstall({ installRoot: path.dirname(manifestPath), manifest: manifestPath });
  const manifest = verified.manifest;
  const installRoot = path.dirname(manifestPath);
  const deliveries = options.deliveries ?? Object.keys(config.deliveries ?? {});
  if (deliveries.length === 0) throw new KernelInstallError('ESTATE_DELIVERIES_NOT_FOUND', 'The estate declares no deliveries.', 4);
  const entry = path.join(installRoot, manifest.entryPoint);
  if (!fs.existsSync(entry)) throw new KernelInstallError('KERNEL_ENTRY_NOT_FOUND', `No ${entry}.`, 4);
  const args = (manifest.entryArgs ?? []).map(value => String(value).replaceAll(INSTALL_ROOT_TOKEN, installRoot));
  const command = manifest.entryInterpreter && manifest.entryInterpreter.length > 0 ? manifest.entryInterpreter : entry;
  for (const id of deliveries) {
    if (!Object.hasOwn(config.deliveries ?? {}, id)) throw new KernelInstallError('ESTATE_DELIVERY_NOT_FOUND', `The estate declares no delivery ${id}.`, 4);
    config.deliveries[id] = { type: 'process', command, cwd: installRoot, args };
  }
  fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
  return {
    estate, config: configPath, installRoot, manifest: manifestPath,
    kernelLanguage: manifest.kernelLanguage, rid: manifest.rid,
    manifestDigest: manifest.manifestDigest, artifactDigest: manifest.artifactDigest,
    deliveries, command, args
  };
}

// The ground-credential bootstrap: store one reference directly in the
// declared vault through the host's credential-store realization (resolver 0).
// The value is supplied on stdin, never through the process environment; an
// existing entry is refused unless --replace is explicit; a host with no
// usable realization fails closed with VAULT_SEALED.
const VAULT_FORMAT_NAME = 'sda-secret-vault.v1';

function vaultFilePath(locator) {
  const resolved = expandEnvironmentReferences(locator);
  return /\.json$/iu.test(resolved) ? path.resolve(resolved) : path.resolve(resolved, 'vault.json');
}

function readVaultForProvision(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const vault = readJson(filePath);
  if (vault === null || typeof vault !== 'object' || Array.isArray(vault)
    || typeof vault.vaultId !== 'string' || vault.vaultId.length === 0
    || vault.entries === null || typeof vault.entries !== 'object' || Array.isArray(vault.entries)) {
    throw new KernelInstallError('CREDENTIAL_VAULT_FILE_INVALID', `No usable ${VAULT_FORMAT_NAME} vault at ${filePath}.`, 4);
  }
  return vault;
}

function readSecretFromStandardInput() {
  if (process.stdin.isTTY) {
    throw new KernelInstallError('CREDENTIAL_SECRET_REQUIRED', 'provision reads the secret from stdin; pipe it and re-run.', 2);
  }
  const value = fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, '').replace(/\r?\n$/u, '');
  if (value.length === 0) throw new KernelInstallError('CREDENTIAL_SECRET_REQUIRED', 'provision received an empty secret on stdin.', 2);
  if (value.includes('\u0000')) throw new KernelInstallError('CREDENTIAL_SECRET_REJECTED', 'The provision secret contains a NUL.', 2);
  return value;
}

async function loadVaultRealization(sourceRoot, hostOs) {
  const profile = VAULT_REALIZATIONS[hostOs];
  if (!profile) return null;
  try {
    const moduleUrl = pathToFileURL(path.join(sourceRoot, profile.module)).href;
    const providerModule = await import(moduleUrl);
    const factory = providerModule[profile.export];
    const realization = typeof factory === 'function'
      ? await factory({ platform: process.platform, providerProfileId: profile.providerProfileId })
      : factory;
    if (realization !== null && typeof realization === 'object' && typeof realization.releaseKeyHandle === 'function') return realization;
  } catch {
    // An absent or broken realization is sealed, never a fallback.
  }
  return null;
}

export async function provisionKernel(options = {}, secret, overrides = {}) {
  if (typeof secret !== 'string' || secret.length === 0) {
    throw new KernelInstallError('CREDENTIAL_SECRET_REQUIRED', 'provision needs a non-empty secret.', 2);
  }
  const referenceName = options.referenceName ?? DEFAULT_CREDENTIAL_REFERENCE;
  if (typeof referenceName !== 'string' || referenceName.length === 0) {
    throw new KernelInstallError('USAGE_ERROR', '--reference-name needs a non-empty value.', 2);
  }
  const maximumSecretBytes = options.maximumSecretBytes ?? DEFAULT_MAXIMUM_SECRET_BYTES;
  // Provisioning realizes the host's own keystore; a target install for
  // another OS cannot be provisioned from this host and fails closed.
  const hostOs = RIDS[hostRid()].hostOs;
  let manifestStoreLocator;
  if (options.installRoot !== undefined) {
    const verified = verifyInstall({ installRoot: options.installRoot, manifest: options.manifest });
    if (verified.manifest.hostOs !== hostOs) {
      throw new KernelInstallError('VAULT_SEALED',
        `The install targets ${verified.manifest.hostOs}; this host realizes ${hostOs}.`, 4,
        { targetHostOs: verified.manifest.hostOs, hostOs });
    }
    manifestStoreLocator = verified.manifest.vaultRealization?.storeLocator;
  } else if (options.rid !== undefined && RIDS[options.rid]?.hostOs !== hostOs) {
    throw new KernelInstallError('VAULT_SEALED', `The ${options.rid} target cannot be realized on ${hostOs}.`, 4,
      { targetRid: options.rid, hostOs });
  }
  const storeLocator = options.storeLocator ?? manifestStoreLocator ?? VAULT_REALIZATIONS[hostOs]?.storeLocator;
  if (typeof storeLocator !== 'string' || storeLocator.length === 0) {
    throw new KernelInstallError('CREDENTIAL_VAULT_LOCATOR_REQUIRED', 'No declared vault locator for this host.', 4);
  }
  const sourceRoot = path.resolve(options.sourceRoot ?? process.env.SDA_ROOT ?? DEFAULT_SOURCE_ROOT);
  const filePath = vaultFilePath(storeLocator);
  const vault = readVaultForProvision(filePath);
  if (vault !== null && Object.hasOwn(vault.entries, referenceName) && options.replace !== true) {
    throw new KernelInstallError('CREDENTIAL_ALREADY_PROVISIONED',
      `${referenceName} already exists at ${filePath}; pass --replace to overwrite it.`, 4);
  }
  const realization = Object.hasOwn(overrides, 'realization')
    ? overrides.realization
    : await loadVaultRealization(sourceRoot, hostOs);
  const effectContext = createGovernedEffectContext({ credentialStoreRealization: realization });
  const receipt = await storeSecret({
    operation: 'store',
    storeLocator,
    allowedReferenceNames: [referenceName],
    maximumSecretBytes
  }, { referenceName, secret }, { sdaRoot: sourceRoot }, effectContext);
  if (receipt.disposition === 'VAULT_SEALED') {
    throw new KernelInstallError('VAULT_SEALED', 'The host credential-store realization is unavailable.', 4,
      { realization: hostOs === 'windows' ? 'windows-credential-store-provider' : VAULT_REALIZATIONS[hostOs]?.providerProfileId ?? 'unavailable' });
  }
  if (receipt.disposition !== 'CREDENTIAL_STORED') {
    throw new KernelInstallError('CREDENTIAL_STORE_REJECTED', `The vault refused the ${referenceName} store: ${receipt.disposition}.`, 4,
      { disposition: receipt.disposition });
  }
  return {
    status: 'PROVISIONED',
    referenceName,
    entryId: receipt.entryId,
    storedAt: receipt.storedAt,
    realization: realization?.realizationId ?? 'unavailable',
    vaultLocator: storeLocator,
    replacement: options.replace === true
  };
}

export function resolveInstallRoot(options = {}) {
  if (options.manifest !== undefined) {
    const manifestPath = path.resolve(options.manifest);
    return { installRoot: path.dirname(manifestPath), manifestPath };
  }
  const root = path.resolve(options.installRoot ?? defaultInstallRoot());
  const direct = path.join(root, 'kernel-install-manifest.json');
  if (fs.existsSync(direct)) return { installRoot: root, manifestPath: direct };
  if (!fs.existsSync(root)) throw new KernelInstallError('KERNEL_INSTALL_NOT_FOUND', `No ${root}.`, 4);
  const candidates = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(root, entry.name, 'kernel-install-manifest.json');
    if (fs.existsSync(candidate)) candidates.push({ candidate, modified: fs.statSync(candidate).mtimeMs });
  }
  candidates.sort((left, right) => right.modified - left.modified);
  if (candidates.length === 0) throw new KernelInstallError('KERNEL_INSTALL_NOT_FOUND', `No admitted install under ${root}.`, 4);
  return { installRoot: path.dirname(candidates[0].candidate), manifestPath: candidates[0].candidate };
}

export function deliveryCommand(manifest, installRoot) {
  const entryPoint = manifest.entryPoint;
  if (typeof entryPoint !== 'string' || entryPoint.length === 0) {
    throw new KernelInstallError('KERNEL_MANIFEST_REJECTED', 'The manifest carries no entry point.', 4);
  }
  const entryPath = path.resolve(installRoot, entryPoint);
  const args = (manifest.entryArgs ?? []).map(value => String(value).replaceAll(INSTALL_ROOT_TOKEN, installRoot));
  if (args.length === 0) {
    throw new KernelInstallError('KERNEL_ACCEPTANCE_ENTRY_NOT_RESOLVED',
      'The manifest records no entry arguments; the declared delivery command cannot be run for acceptance.', 4);
  }
  const interpreter = manifest.entryInterpreter;
  const command = typeof interpreter === 'string' && interpreter.length > 0 ? interpreter : entryPath;
  return { command, args, entryPath };
}

// The child environment with every credential name removed. The scrub is
// case-insensitive so the same names are absent on every host.
export function acceptanceEnvironment(environment = process.env) {
  const forbidden = new Set(CREDENTIAL_ENVIRONMENT_NAMES.map(name => name.toUpperCase()));
  const scrubbed = {};
  const present = [];
  for (const [name, value] of Object.entries(environment)) {
    if (forbidden.has(name.toUpperCase())) { present.push(name); continue; }
    scrubbed[name] = value;
  }
  return { environment: scrubbed, present: present.sort() };
}

export function acceptanceObserved(invocationId, delivery) {
  const outcome = delivery !== null && typeof delivery === 'object' && !Array.isArray(delivery) && typeof delivery.outcome === 'object'
    ? delivery.outcome : {};
  if (invocationId === 'invoke-say-hello-world') {
    const result = outcome?.result ?? {};
    return {
      observedPathDigest: result.observedPathDigest ?? null,
      canonicalGraphDigest: outcome?.evidence?.graph?.canonicalGraphDigest ?? null,
      realizedGraphDigest: outcome?.evidence?.graph?.realizedGraphDigest ?? null
    };
  }
  if (invocationId === 'invoke-resolve-equity-market-price-evidence') {
    const result = outcome?.result ?? {};
    return {
      observedPathDigest: result.observedPathDigest ?? null,
      outcomeVariant: result.outcomeVariant ?? null,
      payload: result.outcome?.payload ?? {}
    };
  }
  return {
    observedPathDigest: outcome?.observedPathDigest ?? null,
    overlay: outcome?.overlay !== null && typeof outcome?.overlay === 'object' && !Array.isArray(outcome?.overlay),
    story: outcome?.story !== null && typeof outcome?.story === 'object' && !Array.isArray(outcome?.story)
  };
}

export function acceptanceExpected(invocationId) {
  if (invocationId === 'invoke-say-hello-world') {
    return {
      observedPathDigest: SAY_HELLO_WORLD_OBSERVED_PATH_DIGEST,
      canonicalGraphDigest: SAY_HELLO_WORLD_CANONICAL_GRAPH_DIGEST,
      realizedGraphDigest: SAY_HELLO_WORLD_REALIZED_GRAPH_DIGEST
    };
  }
  if (invocationId === 'invoke-resolve-equity-market-price-evidence') {
    return { observedPathDigest: EQUITY_OBSERVED_PATH_DIGEST };
  }
  return { observedPathDigest: OBJECTIVE_OBSERVED_PATH_DIGEST, overlay: true, story: true };
}

export function acceptanceFailure(invocationId, observed) {
  const expected = acceptanceExpected(invocationId);
  const mismatched = Object.keys(expected).filter(key => observed[key] !== expected[key]);
  if (mismatched.length > 0) return `digest mismatch on ${mismatched.join(', ')}`;
  if (invocationId === 'invoke-resolve-equity-market-price-evidence') {
    const payload = observed.payload;
    const price = payload !== null && typeof payload === 'object' ? payload.observedPrice : undefined;
    if (payload?.symbol !== 'AVGO' || typeof price !== 'number' || !Number.isFinite(price) || price <= 0
      || typeof payload?.marketState !== 'string' || payload.marketState.length === 0) {
      return 'the equity payload is not a live AVGO quote';
    }
  }
  return null;
}

// Run the three recorded acceptance invocations against the admitted entry's
// declared delivery command with every credential environment name absent,
// compare the outcome digests, write a manifest-stamped
// sfx-kernel-acceptance.v1 receipt next to the install manifest, and fail
// closed on any mismatch.
export function acceptKernel(options = {}) {
  const timeout = options.timeout ?? DEFAULT_ACCEPTANCE_TIMEOUT_MS;
  if (!Number.isInteger(timeout) || timeout < 1) throw new KernelInstallError('USAGE_ERROR', '--timeout needs a positive integer.', 2);
  const { installRoot, manifestPath } = resolveInstallRoot(options);
  const verified = verifyInstall({ installRoot, manifest: manifestPath });
  const manifest = verified.manifest;
  const { command, args, entryPath } = deliveryCommand(manifest, installRoot);
  if (!fs.existsSync(entryPath)) throw new KernelInstallError('KERNEL_ENTRY_NOT_FOUND', `No ${entryPath}.`, 4);
  const { environment, present } = acceptanceEnvironment();
  const invocations = [];
  const failures = [];
  for (const spec of ACCEPTANCE_INVOCATIONS) {
    const envelope = { deliveryType: CARRIER_CONTRACT, operation: spec.operation, request: spec.request };
    const started = Date.now();
    const run = spawnSync(command, args, {
      cwd: installRoot,
      env: environment,
      input: JSON.stringify(envelope),
      encoding: 'utf8',
      timeout,
      maxBuffer: 256 * 1024 * 1024,
      windowsHide: true
    });
    if (run.error?.code === 'ETIMEDOUT') {
      throw new KernelInstallError('ACCEPTANCE_TIMEOUT', `The acceptance delivery exceeded ${timeout}ms.`, 4,
        { command, timeoutMs: timeout });
    }
    const exitCode = run.status ?? 4;
    let delivery = null;
    try { delivery = JSON.parse((run.stdout ?? '').replace(/^\uFEFF/, '')); } catch { delivery = null; }
    if (delivery === null || typeof delivery !== 'object' || Array.isArray(delivery)) delivery = null;
    const disposition = delivery?.disposition ?? null;
    const errorCode = delivery?.errorCode ?? (exitCode === 0 ? null : `EXIT_${exitCode}`);
    const observed = acceptanceObserved(spec.id, delivery);
    const expected = acceptanceExpected(spec.id);
    let failure = null;
    if (exitCode !== 0 || disposition !== 'terminated' || delivery === null || typeof delivery.outcome !== 'object') {
      failure = `delivery did not terminate (exit ${exitCode}, disposition ${disposition ?? 'none'}, ${errorCode ?? 'no error code'})`;
    } else {
      failure = acceptanceFailure(spec.id, observed);
    }
    if (failure !== null) failures.push(`${spec.id}: ${failure}`);
    invocations.push({
      id: spec.id,
      command: spec.command,
      exitCode,
      durationMilliseconds: Date.now() - started,
      disposition,
      errorCode,
      observed,
      expected,
      matched: failure === null,
      ...(failure === null ? {} : { failure })
    });
  }
  const receipt = {
    receiptType: ACCEPTANCE_RECEIPT_TYPE,
    status: failures.length === 0 ? 'ACCEPTED' : 'REJECTED',
    kernelLanguage: manifest.kernelLanguage,
    rid: manifest.rid,
    installRoot,
    manifestPath: verified.manifestPath,
    manifestDigest: verified.manifestDigest,
    artifactDigest: verified.artifactDigest,
    sdaRevision: manifest.sdaRevision,
    sourceState: manifest.sourceState ?? 'clean',
    vaultRealization: manifest.vaultRealization,
    parity: manifest.parity,
    credentialEnvironment: {
      scrubbed: [...CREDENTIAL_ENVIRONMENT_NAMES],
      presentBeforeScrub: present,
      vaultOnly: true,
      meaning: 'the acceptance child processes ran with every credential environment name absent; the boot credential and provider credentials resolve only through the declared vault'
    },
    invocations,
    acceptedAt: new Date().toISOString()
  };
  const receiptPath = path.join(installRoot, ACCEPTANCE_RECEIPT_NAME);
  writeJson(receiptPath, receipt);
  if (failures.length > 0) {
    throw new KernelInstallError('ACCEPTANCE_REJECTED',
      `The installed ${manifest.kernelLanguage} kernel failed acceptance: ${failures.join('; ')}`, 4,
      { receipt: receiptPath, failures });
  }
  return { status: 'ACCEPTED', installRoot, manifestPath: verified.manifestPath, receiptPath, manifest, receipt };
}

export async function runCli(argv, outputs = {}) {
  const stdout = outputs.stdout ?? process.stdout;
  const modes = ['install', 'verify', 'switch', 'provision', 'accept'];
  const mode = modes.includes(argv[0]) ? argv[0] : null;
  const values = parseArguments(mode === null ? argv : argv.slice(1));
  if (values.help) { stdout.write(HELP); return 0; }
  if (mode === 'provision') {
    const result = await provisionKernel(values, readSecretFromStandardInput());
    stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  }
  if (mode === 'install') {
    const result = installKernel(values);
    stdout.write(`${JSON.stringify({
      status: result.status, kernelLanguage: result.manifest.kernelLanguage, rid: result.manifest.rid,
      outputDir: result.outputDir, installRoot: result.installDir, manifest: result.manifestPath,
      manifestDigest: result.manifest.manifestDigest, artifactDigest: result.manifest.artifactDigest,
      sdaRevision: result.manifest.sdaRevision, publishCommand: result.manifest.publishCommand
    }, null, 2)}\n`);
    return 0;
  }
  if (mode === 'verify') {
    const result = verifyInstall(values);
    stdout.write(`${JSON.stringify({
      status: result.status, installRoot: result.installRoot, manifest: result.manifestPath,
      kernelLanguage: result.manifest.kernelLanguage, artifactDigest: result.artifactDigest,
      manifestDigest: result.manifestDigest
    }, null, 2)}\n`);
    return 0;
  }
  if (mode === 'switch') {
    stdout.write(`${JSON.stringify(switchEstate(values), null, 2)}\n`);
    return 0;
  }
  if (mode === 'accept') {
    const accepted = acceptKernel(values);
    stdout.write(`${JSON.stringify({
      status: accepted.status, kernelLanguage: accepted.manifest.kernelLanguage, rid: accepted.manifest.rid,
      installRoot: accepted.installRoot, manifest: accepted.manifestPath,
      manifestDigest: accepted.manifest.manifestDigest, artifactDigest: accepted.manifest.artifactDigest,
      receipt: accepted.receiptPath, invocations: accepted.receipt.invocations
    }, null, 2)}\n`);
    return 0;
  }
  throw new KernelInstallError('USAGE_ERROR', 'Expected install, verify, switch, provision or accept. Run --help.', 2);
}

export async function runMain(argv, outputs = {}) {
  try {
    return await runCli(argv, outputs);
  } catch (error) {
    if (error instanceof KernelInstallError) {
      process.stderr.write(`${JSON.stringify({ code: error.code, message: error.message, ...(error.details === undefined ? {} : { details: error.details }) })}\n`);
      return error.exitCode;
    }
    process.stderr.write(`${JSON.stringify({ code: 'SIDEFX_FAILURE', message: error.message })}\n`);
    return 4;
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runMain(process.argv.slice(2)).then(code => { process.exitCode = code; });
}
