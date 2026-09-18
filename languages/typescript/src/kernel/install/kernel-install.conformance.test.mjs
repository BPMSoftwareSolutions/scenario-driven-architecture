import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  KernelInstallError, artifactDigestOf, buildManifest, defaultInstallRoot, hostRid,
  manifestDigestOf, stableJson, switchEstate, verifyInstall
} from './kernel-install.mjs';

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
