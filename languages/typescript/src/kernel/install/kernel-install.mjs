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
//   install --rid <rid> [--output-dir <dir>] [--source-root <dir>] [--allow-dirty]
//   verify  --install-root <dir>
//   switch  --estate <dir> (--manifest <file> | --install-root <dir>) [--deliveries a,b]
//
// schema: sfx-kernel-install-manifest.v1
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
  windows: { providerProfileId: 'windows-credential-store-provider', keystore: 'DPAPI/CNG', storeLocator: '%LOCALAPPDATA%\\sfx\\vault', module: 'languages/typescript/runtimes/node/windows-credential-store-provider.mjs' },
  macos: { providerProfileId: 'macos-keychain-credential-store-provider', keystore: 'Keychain', storeLocator: '~/Library/Application Support/sfx/vault', module: 'languages/typescript/runtimes/node/macos-keychain-credential-store-provider.mjs' },
  linux: { providerProfileId: 'linux-secret-service-credential-store-provider', keystore: 'Secret Service/TPM', storeLocator: '${XDG_DATA_HOME:-~/.local/share}/sfx/vault', module: 'languages/typescript/runtimes/node/linux-secret-service-credential-store-provider.mjs' }
});

const RECORDED_PARITY = Object.freeze({
  fixture: 'say-hello-world',
  observedPathDigest: 'sha256:20864ba25e20de3698d3affd2303f6064a7f50528ae79db9c33f24847a7f70ba',
  canonicalGraphDigest: 'sha256:8b859397e5bf18f8d24580ecfb3859fedc09f4150a69b40f7447273cbb014931',
  realizedGraphDigest: 'sha256:f7655bd9b1897fb19e823a226f0e9538f7ec9f6c85a0374c0f0f866b999a72de'
});

const BOOT_CONFIGURATION_NAME = 'kernel-host.json';
const METADATA_FILES = new Set(['kernel-install-manifest.json', 'kernel-manifest.json', 'kernel-install-receipt.json']);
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

Options:
  --rid NAME              win-x64 | osx-x64 | osx-arm64 | linux-x64 | linux-arm64 (default: host)
  --output-dir DIR        install root (default: the host OS convention)
  --source-root DIR       SDA checkout (default: this repository)
  --kernel-language NAME  node (default: node)
  --allow-dirty           admit a working tree; the source state is recorded
  --help, -h              Show this help

Exit 0: installed/already installed/verified/switched. Exit 2: usage.
Exit 4: source, publish or integrity failure.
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
    const value = separator >= 0 ? token.slice(separator + 1) : argv[++index];
    if (value === undefined) throw new KernelInstallError('USAGE_ERROR', `Option ${option} requires a value.`, 2);
    switch (option) {
      case '--rid': values.rid = value; break;
      case '--output-dir': values.outputDir = value; break;
      case '--source-root': values.sourceRoot = value; break;
      case '--manifest': values.manifest = value; break;
      case '--install-root': values.installRoot = value; break;
      case '--estate': values.estate = value; break;
      case '--deliveries': values.deliveries = value.split(',').map(item => item.trim()).filter(item => item.length > 0); break;
      case '--kernel-language': values.kernelLanguage = value; break;
      case '--allow-dirty': values.allowDirty = true; break;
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
  entryPoint, entryInterpreter, entryArgs, observationStatus, vaultStatus, conformanceReceipt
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
    publishedAt: new Date().toISOString()
  };
  manifest.manifestDigest = manifestDigestOf(manifest);
  return manifest;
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

function nodeEntryArgs(installRoot, hostOs) {
  if (hostOs !== 'windows') return null;
  // The vault reads are granted by their own roots, never the whole sfx
  // directory: the install root lives under it, and granting the parent would
  // also grant the forbidden `embodiments` path under the install root.
  const sfxRoot = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'sfx');
  return [
    '--experimental-permission', '--allow-addons', '--allow-child-process',
    `--allow-fs-read=${INSTALL_ROOT_TOKEN}/languages`,
    `--allow-fs-read=${INSTALL_ROOT_TOKEN}/node_modules`,
    `--allow-fs-read=${INSTALL_ROOT_TOKEN}/kernel`,
    `--allow-fs-read=${INSTALL_ROOT_TOKEN}/${BOOT_CONFIGURATION_NAME}`,
    `--allow-fs-read=${INSTALL_ROOT_TOKEN}/package.json`,
    `--allow-fs-read=${path.join(sfxRoot, 'vault')}`,
    `--allow-fs-read=${path.join(sfxRoot, 'credential-vault-keys')}`,
    `${INSTALL_ROOT_TOKEN}/${NODE_KERNEL_ENTRY}`,
    '--stdin-envelope', '--config', BOOT_CONFIGURATION_NAME
  ];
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

function publishNode(sourceRoot, staging) {
  buildNodeKernel(sourceRoot);
  for (const [from, to] of NODE_KERNEL_INPUTS) {
    const source = path.join(sourceRoot, from);
    if (!fs.existsSync(source)) throw new KernelInstallError('KERNEL_SOURCE_ASSET_MISSING', `Missing ${from} under the source root.`, 4);
    fs.cpSync(source, path.join(staging, to), { recursive: true, dereference: true, force: true });
  }
  // The installer is resolver tooling, not kernel boot code: it is not part of
  // the admitted artifact and is ignored by the source-state check.
  fs.rmSync(path.join(staging, 'languages', 'typescript', 'src', 'kernel', 'install'), { recursive: true, force: true });
  // A package scope at the install root bounds Node's ESM package.json walk to
  // the admitted tree; without it the walk escapes into the host profile.
  fs.writeFileSync(path.join(staging, 'package.json'), `${JSON.stringify({ name: 'sfx-kernel-install-root', private: true, type: 'module' }, null, 2)}\n`);
  const languages = path.join(staging, 'languages');
  fs.mkdirSync(languages, { recursive: true });
  fs.writeFileSync(path.join(languages, '.kernel-install-root'), 'sfx-kernel-install-root\n');
  fs.writeFileSync(path.join(staging, BOOT_CONFIGURATION_NAME), `${JSON.stringify({
    configurationType: 'sfx-database-memory-runtime.v1',
    sdaRoot: '.'
  }, null, 2)}\n`);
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
    publishNode(sourceRoot, staging);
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
      conformanceReceipt: 'evidence/vault-20260916/kernel-install/live-invoke.node.receipt.json'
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

export function runCli(argv, outputs = {}) {
  const stdout = outputs.stdout ?? process.stdout;
  const mode = argv[0] === 'install' || argv[0] === 'verify' || argv[0] === 'switch' ? argv[0] : null;
  const values = parseArguments(mode === null ? argv : argv.slice(1));
  if (values.help) { stdout.write(HELP); return 0; }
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
  throw new KernelInstallError('USAGE_ERROR', 'Expected install, verify or switch. Run --help.', 2);
}

export function runMain(argv, outputs = {}) {
  try {
    return runCli(argv, outputs);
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
  process.exitCode = runMain(process.argv.slice(2));
}
