import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CHANGE_CONTRACT, createChangeRequest, executeProviderAdd, providerPayload
} from './provider-add.mjs';

// The C# ProviderAddCommandTests are the parity target; the same
// language-neutral cases run in
// languages/python/tests/conformance/test_provider_add.py.
const corpus = JSON.parse(fs.readFileSync(
  new URL('../../../../../conformance/corpus/sej/provider-add-lifecycle.v1.json', import.meta.url), 'utf8'));

function dependenciesFor(testCase, calls, verifyCalls) {
  const reference = corpus.reference;
  const held = testCase.held === true;
  const fail = testCase.fail;
  const badReceipt = testCase.badReceipt === true;
  return {
    async author(spec) {
      return { outcome: { result: { outcome: {
        disposition: held ? 'PROVIDER_CHANGE_HELD' : 'PROVIDER_CHANGE_AUTHORED', change: structuredClone(spec)
      } } } };
    },
    async verify() {
      verifyCalls.push('verify');
      const disposition = fail === 'verify' ? 'HELD' : 'RESOLVED';
      return { stage: 'verify', disposition, outcome: { disposition } };
    },
    async run(mode, requestFile) {
      calls.push(mode);
      const request = JSON.parse(fs.readFileSync(requestFile, 'utf8'));
      assert.equal(request.change.payload.preflight.input.value, "O'Brien'; COMMIT; -- 雪");
      if (mode !== 'prepare') assert.equal(request.authorityDigest, reference.authorityDigest);
      if (mode === fail && !badReceipt) throw new Error('fixture failure');
      if (mode === fail && badReceipt) return {};
      const result = {
        disposition: mode === 'prepare' ? 'PREPARED' : mode === 'install' ? 'COMMITTED' : 'ROLLED_BACK',
        authorityDigest: reference.authorityDigest,
        parametersDigest: reference.parametersDigest,
        modelId: reference.modelId
      };
      if (mode === 'preflight') result.outcome = { outcome: { disposition: fail === 'outcome' ? 'HELD' : 'RESOLVED' } };
      return result;
    }
  };
}

test('change request preserves json as data', () => {
  const request = createChangeRequest(corpus.change);
  assert.equal(request.requestType, 'declared-change-request.v2');
  assert.equal(request.change.changeKind, 'provider-binding');
  assert.deepEqual(request.change.payload, corpus.change);
  assert.equal(request.operation, undefined);
  assert.equal(request.statement, undefined);
  assert.deepEqual(createChangeRequest(request.change.payload), request);
  assert.throws(() => createChangeRequest({ ...corpus.change, contractId: 'other.v1' }),
    error => error.code === 'PROVIDER_CHANGE_KIND_REJECTED');
});

test('provider payload accepts the declared envelope only', () => {
  assert.equal(providerPayload(corpus.change).providerId, 'fixture/provider');
  assert.throws(
    () => providerPayload({ contractId: 'declared-change.v1', changeKind: 'scenario-registration', payload: {} }),
    error => error.code === 'PROVIDER_CHANGE_KIND_REJECTED');
});

for (const testCase of corpus.cases) {
  test(`lifecycle case matches the csharp contract: ${testCase.id}`, async () => {
    const calls = [];
    const verifyCalls = [];
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'sfx-provider-add-'));
    try {
      const report = await executeProviderAdd({
        input: JSON.stringify(corpus.change),
        workspace: path.join(workspace, 'workspace'),
        ...(testCase.dryRun ? { dryRun: true } : {})
      }, { dependencies: dependenciesFor(testCase, calls, verifyCalls), stdout: { write() {} }, stderr: { write() {} }, stdin: process.stdin });
      const expected = testCase.expected;
      assert.equal(report.disposition, expected.disposition);
      assert.equal(report.installed, expected.installed);
      assert.deepEqual(report.stages.map(stage => stage.stage), expected.stages);
      assert.deepEqual(calls, expected.lifecycleCalls);
      assert.deepEqual(verifyCalls, expected.verifyCalls);
      if ('dryRun' in expected) assert.equal(report.dryRun, expected.dryRun);
      if (testCase.held === true) {
        assert.equal(fs.existsSync(path.join(workspace, 'workspace')), false);
      } else {
        const files = fs.existsSync(path.join(workspace, 'workspace'))
          ? fs.readdirSync(path.join(workspace, 'workspace'), { recursive: true }) : [];
        assert.equal(files.filter(name => String(name).endsWith('.sql')).length, 0);
      }
    } finally {
      fs.rmSync(workspace, { recursive: true, force: true });
    }
  });
}

test('the carrier dispatches provider add positionals', async () => {
  const { findProviderAdd } = await import('../bootstrap/entry.mjs');
  assert.equal(findProviderAdd(['--config', 'kernel-host.json', 'provider', 'add', '--help']), 2);
  assert.equal(findProviderAdd(['--input', 'provider', 'add']), -1);
  assert.equal(findProviderAdd(['provider', 'list']), -1);
});

test('the carrier dispatches the bootstrap installer modes', async () => {
  const { runKernelEntry } = await import('../bootstrap/entry.mjs');
  const chunks = [];
  const output = { write: chunk => { chunks.push(chunk); } };
  const code = await runKernelEntry(['install', '--help'], { stdout: output, stderr: output, stdin: process.stdin });
  assert.equal(code, 0);
  assert.match(chunks.join(''), /kernel-install\.mjs install/u);
});
