import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readNodeMechanicRegistry, resolveSchedulerProviders } from '../../src/kernel/bootstrap/mechanic-registry.mjs';
import { createProviderRequirementsProvider } from '../../runtimes/node/provider-requirements-provider.mjs';

// Provider requirements Q1, as every kernel replays them
// (conformance/corpus/provider-requirements/provider-requirements.v1.json): the
// kernel compiles a capability as a delivery does, stops at the compiled plan,
// realizes its overlay with a delivery's rules, and answers each provider
// binding and each bound profile's declared languages. The carrier's
// capability-authority read answers the compile fixture's sources and a
// run-declared-graph runner of two operations, compile then run; the compile
// port is the kernel's own compilation provider, resolved from the registry.

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const readJson = name => JSON.parse(readFileSync(path.join(REPOSITORY_ROOT, name), 'utf8'));
const corpus = readJson('conformance/corpus/provider-requirements/provider-requirements.v1.json');
const fixture = readJson('conformance/execution-graph/fixtures/graph-compilation.sources.json');

const RUNNER = 'run-declared-graph';
const SNAPSHOT_ID = 'snapshot:provider-requirements';
const authorityResult = recordsets => ({ recordsets, snapshotId: SNAPSHOT_ID,
  projectionDigest: `sha256:${'0'.repeat(64)}`, viewDefinitionDigest: `sha256:${'1'.repeat(64)}` });
const rootScenarioId = sources => sources.capability?.rootScenarioId ?? sources.rootScenarioId;

function runnerSource(vector) {
  return { capabilityId: RUNNER, rootScenarioId: RUNNER,
    executionAuthorities: [{ owningScenarioId: RUNNER,
      operations: [{ kind: 'invoke-port', portId: 'compile' }, { kind: 'invoke-port', portId: 'run' }] }],
    interfaceAuthority: { portBindings: [
      { portId: 'compile', platformCapabilityId: 'sda-semantic-execution-graph-compilation-port.v1', configuration: {} },
      { portId: 'run', platformCapabilityId: 'sda-semantic-execution-graph-execution-port.v1',
        configuration: { overlayBindings: structuredClone(vector.runOverlayBindings), providers: structuredClone(vector.runProviders) } }] } };
}

function bundle(sources, scenarioId) {
  return { authority: authorityResult([[{ scenario_id: scenarioId, graph_source: JSON.stringify(sources) }]]),
    closure: authorityResult([[]]), mechanics: authorityResult([[]]), graphSource: structuredClone(sources) };
}

function carrier(vector, providerAuthorityPath) {
  const reads = [];
  return { reads, sdaRoot: REPOSITORY_ROOT, providerAuthorityPath,
    readAuthority: async selection => {
      reads.push(selection.capabilityId);
      return selection.capabilityId === RUNNER ? bundle(runnerSource(vector), RUNNER)
        : bundle(fixture.sources, rootScenarioId(fixture.sources));
    } };
}

const codeOf = error => error?.code ?? /^[A-Z][A-Z0-9_]+(?=:|$)/.exec(error?.message ?? '')?.[0] ?? 'SIDEFX_FAILURE';

for (const vector of corpus.vectors) {
  test(`provider requirements: ${vector.vectorId}`, async () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'sda-provider-requirements-'));
    try {
      const authority = path.join(directory, 'provider-authority.json');
      writeFileSync(authority, JSON.stringify({ declaredProviders: vector.hostDeclaredProviders }));
      const provider = createProviderRequirementsProvider(carrier(vector, authority));
      if (vector.expect.answer !== undefined) {
        const { outcomeValue } = await provider(structuredClone(vector.request), {});
        assert.deepEqual(outcomeValue, vector.expect.answer);
      } else {
        await assert.rejects(provider(structuredClone(vector.request), {}),
          error => { assert.equal(codeOf(error), vector.expect.errorCode, error.message); return true; });
      }
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
}

test('provider requirements: the compile stop runs no cell and the delivery\'s own plan capture sees nothing', async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'sda-provider-requirements-'));
  try {
    const authority = path.join(directory, 'provider-authority.json');
    const vector = corpus.vectors[0];
    writeFileSync(authority, JSON.stringify({ declaredProviders: vector.hostDeclaredProviders }));
    const captured = [];
    const host = { ...carrier(vector, authority), onState: value => captured.push(value) };
    await createProviderRequirementsProvider(host)(structuredClone(vector.request), {});
    assert.deepEqual(captured, []);
    assert.deepEqual(host.reads, [fixture.sources.capability.capabilityId, RUNNER, RUNNER]);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('provider requirements: outside a delivery\'s carrier the port refuses', async () => {
  const providers = await resolveSchedulerProviders(REPOSITORY_ROOT, {});
  await assert.rejects(providers['sda-kernel-provider-requirements.v1']({ capabilityId: 'x' }, {}),
    error => error.message === 'PROVIDER_REQUIREMENTS_NOT_BOUND');
});

test('provider requirements: the built-in registry binds the port by its overlay rule', async () => {
  const registry = await readNodeMechanicRegistry(REPOSITORY_ROOT);
  assert.ok(registry.overlayBindings.some(rule => rule.mechanicId === 'sda-kernel-provider-requirements.v1'
    && rule.providerProfileId === 'sda-kernel-provider-requirements.v1'));
});
