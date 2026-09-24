import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { nodeEntryArgs } from '../../src/kernel/install/kernel-install.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const host = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux';
for (const [verb, expectedExit] of [['observe', 0], ['unknown-operation', 2]]) {
  test(`--json --trace without capture emits no SFX_TIMING for ${verb}`, { skip: process.env.SFX_CLI_SQL_TESTS !== '1' }, () => {
    const args = nodeEntryArgs(root, host).map(value => value.replaceAll('{installRoot}', root)).slice(0, -3);
    const env = { ...process.env };
    delete env.SIDEFX_OBSERVE;
    delete env.SFX_TIMING_CAPTURE;
    const result = spawnSync(process.execPath,
      [...args, 'capability', verb, 'say-hello-world', '--input', '{}', '--json', '--trace'],
      { cwd: root, env, encoding: 'utf8', timeout: 90000, maxBuffer: 4 * 1024 * 1024 });
    assert.equal(result.status, expectedExit, result.stderr);
    assert.equal(result.stderr.split('\n').filter(line => line.startsWith('SFX_TIMING ')).length, 0);
    if (expectedExit === 0) {
      const value = JSON.parse(result.stdout);
      assert.equal(value.result.outcome.payload.message, 'Hello, World!');
      assert.equal(value.result.observedPathDigest, 'sha256:20864ba25e20de3698d3affd2303f6064a7f50528ae79db9c33f24847a7f70ba');
      assert.ok(value.result.cellTestimony.length);
      assert.ok(value.overlay && value.story);
    } else assert.match(result.stderr, /COMMAND_REJECTED/);
  });
}

for (const [verb, expectedExit] of [['observe', 0], ['unknown-operation', 2]]) {
  test(`one pinned session for grammar and ${verb}, including cleanup`, { skip: process.env.SFX_CLI_SQL_TESTS !== '1' }, () => {
    const args = nodeEntryArgs(root, host).map(value => value.replaceAll('{installRoot}', root)).slice(0, -3);
    const env = { ...process.env, SFX_TIMING_CAPTURE: '1' };
    delete env.SIDEFX_OBSERVE;
    const result = spawnSync(process.execPath,
      [...args, 'capability', verb, 'say-hello-world', '--input', '{}', '--json', '--trace'],
      { cwd: root, env, encoding: 'utf8', timeout: 90000, maxBuffer: 4 * 1024 * 1024 });
    assert.equal(result.status, expectedExit, result.stderr);
    const spans = result.stderr.split('\n').filter(line => line.startsWith('SFX_TIMING '))
      .map(line => JSON.parse(line.slice(11))).filter(row => row.status !== 'started');
    for (const phase of ['database-connect', 'session-setup-pin-and-reader', 'session-rollback-and-close', 'command-vocabulary'])
      assert.equal(spans.filter(row => row.phase === phase).length, 1, phase);
    const session = spans.find(row => row.phase === 'database-session');
    const grammar = spans.find(row => row.phase === 'command-vocabulary');
    assert.equal(grammar.parentSpanId, session.spanId);
    if (expectedExit === 0) {
      const value = JSON.parse(result.stdout);
      assert.equal(value.result.outcome.payload.message, 'Hello, World!');
      assert.equal(value.result.observedPathDigest, 'sha256:20864ba25e20de3698d3affd2303f6064a7f50528ae79db9c33f24847a7f70ba');
      assert.ok(value.result.cellTestimony.length);
      assert.ok(value.overlay && value.story);
    } else assert.equal(spans.some(row => row.phase === 'executeDeclaredGraph'), false);
  });
}

for (const profile of ['human', 'evidence']) {
  test(`declared ${profile} output keeps the display and controls projection work`, { skip: process.env.SFX_CLI_SQL_TESTS !== '1' }, () => {
    const args = nodeEntryArgs(root, host).map(value => value.replaceAll('{installRoot}', root)).slice(0, -3);
    const result = spawnSync(process.execPath,
      [...args, 'capability', 'observe', 'say-hello-world', '--input', '{}', '--display', '--trace'],
      { cwd: root, env: { ...process.env, SFX_OUTPUT_PROFILE: profile, SFX_TIMING_CAPTURE: '1' },
        encoding: 'utf8', timeout: 90000, maxBuffer: 4 * 1024 * 1024 });
    assert.equal(result.status, 0, result.stderr);
    for (const section of ['Scenario say-hello-world', 'GIVEN', 'WHEN', 'THEN', 'hello-world-greeting'])
      assert.ok(result.stdout.includes(section), section);
    const phases = result.stderr.split('\n').filter(line => line.startsWith('SFX_TIMING '))
      .map(line => JSON.parse(line.slice(11)).phase);
    assert.equal(phases.includes('observation-projection'), profile === 'evidence');
    assert.equal(phases.includes('observation-projection:deferred'), profile === 'human');
    assert.ok(phases.includes('session-rollback-and-close'));
  });
}

// Host-style JSON input binds for hello-world-sql on the live estate (U13):
// the object, the JSON string and the already-canonical document all greet
// Sidney, and a wrong-shaped object is a declared refusal, never Hello null!.
test('host-style JSON input binds for hello-world-sql', { skip: process.env.SFX_CLI_SQL_TESTS !== '1' }, () => {
  const args = nodeEntryArgs(root, host).map(value => value.replaceAll('{installRoot}', root)).slice(0, -3);
  const env = { ...process.env };
  delete env.SIDEFX_OBSERVE;
  const run = input => spawnSync(process.execPath,
    [...args, 'capability', 'invoke', 'hello-world-sql', '--input', input, '--input-type', 'json', '--json'],
    { cwd: root, env, encoding: 'utf8', timeout: 90000, maxBuffer: 4 * 1024 * 1024 });
  for (const input of ['{"name":"Sidney"}', '"Sidney"']) {
    const result = run(input);
    assert.equal(result.status, 0, `${input}: ${result.stderr}`);
  }
  const bound = run('{"name":"Sidney"}');
  assert.ok(bound.stdout.includes('Hello Sidney!'), bound.stdout);
  const refused = run('{"nome":"Sidney"}');
  assert.notEqual(refused.status, 0);
  assert.ok((refused.stderr + refused.stdout).includes('CAPABILITY_INPUT_JSON_REJECTED'));
});
