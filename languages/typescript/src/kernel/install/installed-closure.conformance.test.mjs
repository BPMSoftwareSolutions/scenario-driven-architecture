import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { artifactDigestOf, sha256Hex, stageLocalDependencies } from './kernel-install.mjs';

test('local package imports retain their context after install relocation', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sda-closure-'));
  try {
    const source = path.join(root, 'source'), staging = path.join(root, 'staging');
    const home = path.join(staging, 'languages/typescript');
    fs.mkdirSync(path.join(source, 'languages/typescript'), { recursive: true });
    fs.writeFileSync(path.join(source, 'languages/typescript/package.json'), JSON.stringify({ dependencies: { '@test/resolver': 'file:runtimes/node/resolver' } }));
    fs.mkdirSync(path.join(home, 'runtimes/node/resolver'), { recursive: true });
    fs.writeFileSync(path.join(home, 'runtimes/node/resolver/package.json'), '{"type":"module","exports":"./index.mjs"}');
    fs.writeFileSync(path.join(home, 'runtimes/node/resolver/index.mjs'), 'export { value } from "../shared.mjs";');
    fs.writeFileSync(path.join(home, 'runtimes/node/shared.mjs'), 'export const value = 42;');
    fs.writeFileSync(path.join(home, 'probe.mjs'), 'import {value} from "@test/resolver"; if(value !== 42) process.exit(1);');
    stageLocalDependencies(source, staging);
    const digest = artifactDigestOf(staging);
    const installed = path.join(root, digest.slice(7));
    fs.renameSync(staging, installed);
    assert.equal(artifactDigestOf(installed), digest);
    const result = spawnSync(process.execPath, [path.join(installed, 'languages/typescript/probe.mjs')], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('link identity has the shared digest and escapes, dangling targets and cycles refuse', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sda-links-'));
  try {
    fs.mkdirSync(path.join(root, 'data'));
    fs.mkdirSync(path.join(root, 'packages'));
    fs.writeFileSync(path.join(root, 'data/value.txt'), 'value');
    const link = path.join(root, 'packages/value');
    fs.symlinkSync('../data', link, 'dir');
    const expected = `sha256:${sha256Hex(Buffer.from(`data/value.txt\t${sha256Hex(Buffer.from('value'))}\npackages/value\t${sha256Hex(Buffer.from('symlink\0../data'))}\n`))}`;
    assert.equal(artifactDigestOf(root), expected);
    fs.unlinkSync(link);
    for (const target of ['../missing', '../../', '../..', '..', 'value', path.join(root, 'data')]) {
      fs.symlinkSync(target, link, 'dir');
      assert.throws(() => artifactDigestOf(root), { code: 'KERNEL_INSTALL_LINK_REJECTED' }, target);
      fs.unlinkSync(link);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
