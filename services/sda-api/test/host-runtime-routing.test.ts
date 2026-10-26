import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveHostConfig } from '../src/config.js';
import { createHost } from '../src/server.js';
import type { RunRecord } from '../src/supervisor.js';

// ADR-0019 4a: the consumer declares a capability, its provider profile, port binding and
// overlay once; the host selects the target language for each invocation and routes it to
// the matching language runtime (or a host-owned bridge). One host is configured here exactly
// as production configures it, from the estate's sfx.config.json, with a csharp and a node
// delivery and no delivery pinned by the environment.
//
// The two deliveries stand in for the per-language runtimes as their own conformance tests
// prove them: the C# runtime refuses a provider declared only for node with
// PROVIDER_LANGUAGE_UNAVAILABLE (ProviderLanguageUnavailableTests), and the Node runtime
// resolves the same declared entry and returns its outcome
// (provider-language-resolution.conformance.test.mjs). Each reads the invoked capability's
// declared provider language from the estate fixture, as a runtime reads its declarations.
// How the host learns that language is the host's design; this test fixes only the outcome.
// Nothing here asks a kernel to cross the profile schema boundary.

const DECLARED_PROVIDERS = {
  'version-satisfies-range': { providerProfileId: 'npm-semver', language: 'node' },
  'csharp-declared-fixture': { providerProfileId: 'csharp-fixture-provider', language: 'csharp' }
};

function runtimeScript(target: string): string {
  return [
    "const fs = require('node:fs');",
    'const argv = process.argv;',
    "const subject = argv[argv.indexOf('observe') + 1];",
    "const declared = JSON.parse(fs.readFileSync('declared-providers.json', 'utf8'))[subject];",
    `const target = ${JSON.stringify(target)};`,
    'if (!declared || declared.language !== target) {',
    "  const message = 'PROVIDER_LANGUAGE_UNAVAILABLE: ' + JSON.stringify(declared && declared.providerProfileId)",
    "    + ' is declared for ' + JSON.stringify(declared && declared.language) + ', not ' + JSON.stringify(target) + '.';",
    "  console.error(JSON.stringify({ error: { code: 'PROVIDER_LANGUAGE_UNAVAILABLE', message } }));",
    '  process.exit(4);',
    '}',
    "console.log(JSON.stringify({ contractId: 'version-range-satisfaction.v1', status: 'SATISFIED', satisfied: true, deliveredBy: target }));"
  ].join('\n');
}

function estateWithTwoRuntimes(): string {
  const estateDir = mkdtempSync(join(tmpdir(), 'sda-host-runtime-routing-'));
  writeFileSync(join(estateDir, 'declared-providers.json'), JSON.stringify(DECLARED_PROVIDERS));
  writeFileSync(join(estateDir, 'sfx.config.json'), JSON.stringify({
    deliveries: {
      'database-memory': { type: 'process', target: 'csharp', command: process.execPath, cwd: estateDir, args: ['-e', runtimeScript('csharp'), '--'] },
      'node-memory': { type: 'process', target: 'node', command: process.execPath, cwd: estateDir, args: ['-e', runtimeScript('node'), '--'] }
    }
  }));
  return estateDir;
}

async function waitForTerminal(record: RunRecord, timeoutMs = 30000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (record.state === 'completed' || record.state === 'failed') return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`run did not reach a terminal state within ${timeoutMs}ms`);
}

async function observe(subject: string, input: Record<string, unknown>): Promise<{ record: RunRecord; output: string }> {
  const estateDir = estateWithTwoRuntimes();
  const host = createHost(resolveHostConfig({ SDA_ESTATE_DIR: estateDir, SDA_API_TOKEN: 'host-runtime-routing-token' }));
  try {
    const { record } = host.supervisor.admit({ object: 'capability', operation: 'observe', subject, input });
    await waitForTerminal(record);
    return { record, output: host.supervisor.outputText(record) };
  } finally {
    host.supervisor.close();
    rmSync(estateDir, { recursive: true, force: true });
  }
}

test('one host delivers an invocation of a capability declared for node to the node runtime', async () => {
  const { record, output } = await observe('version-satisfies-range', { version: '1.2.3', range: '^1.0.0' });

  assert.equal(record.state, 'completed', JSON.stringify(record.failure));
  const outcome = JSON.parse(output) as { status?: string; deliveredBy?: string };
  assert.equal(outcome.status, 'SATISFIED');
  assert.equal(outcome.deliveredBy, 'node');
});

test('the same host delivers an invocation of a capability declared for csharp to the csharp runtime', async () => {
  const { record, output } = await observe('csharp-declared-fixture', {});

  assert.equal(record.state, 'completed', JSON.stringify(record.failure));
  const outcome = JSON.parse(output) as { deliveredBy?: string };
  assert.equal(outcome.deliveredBy, 'csharp');
});
