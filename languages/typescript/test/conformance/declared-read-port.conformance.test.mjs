import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { executeResidentEnvelope } from '../../src/kernel/bootstrap/entry.mjs';
import { runResidentDelivery } from '../../src/kernel/bootstrap/resident-delivery.mjs';
import { authoritiesSince, readAuthority } from '../../src/kernel/bootstrap/authority-read.mjs';
import { createDataAccess, DATA_ACCESS_AUTHORITY_GROUND_READ, primeDataAccessAuthority } from '../../src/kernel/bootstrap/data-access.mjs';
import { bindDeclaredReadProvider, DECLARED_READ_PORT_ID, resolveDeclaredReadPort } from '../../src/kernel/bootstrap/declared-read-port.mjs';
import { readKernelBootConfiguration } from '../../src/kernel/bootstrap/runtime-configuration.mjs';
import { resolvePlatformBinding, resolveSchedulerProviders } from '../../src/kernel/bootstrap/mechanic-registry.mjs';
import { randomUUID } from 'node:crypto';
import { invokeRequestNamedCapability } from '../../runtimes/node/request-named-capability-invocation-provider.mjs';
import { bindDeclarations, createDeclarationCache, declarationsFor } from '../../src/kernel/bootstrap/declaration-cache.mjs';
import { loadCommandOperations } from '../../src/kernel/bootstrap/command-carrier.mjs';
import { readExecutionDelivery } from '../../src/kernel/bootstrap/delivery-read.mjs';

// The kernel's declared reads as one generic operation on a host-selected
// provider (ADR-0020; rules D1-D16): a provider bound through a host provider
// authority resolves through the generic resolver, serves every declared read of
// a delivery as declared-read-request.v1, and its result's identity is the
// capability authority's identity. The kernel adds no statement and chooses no
// source. The estate is a stub query runner; no database is reached.

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const readJson = name => JSON.parse(fs.readFileSync(path.join(REPOSITORY_ROOT, name), 'utf8'));
const FIXTURE = readJson('conformance/execution-graph/fixtures/graph-compilation.sources.json').sources;
const CAPABILITY_ID = FIXTURE.capability?.capabilityId ?? FIXTURE.capabilityId;
const ROOT_SCENARIO_ID = FIXTURE.capability?.rootScenarioId ?? FIXTURE.rootScenarioId;
const RUN_DECLARED_GRAPH_ID = 'run-declared-graph';
const PIN = `sha256:${'2'.repeat(64)}`;
const ESTATE_PIN = { snapshotId: 'snapshot:declared-read-port', projectionDigest: `sha256:${'0'.repeat(64)}`,
  viewDefinitionDigest: `sha256:${'1'.repeat(64)}` };

const GROUND = { reads: ['provider-authority', 'execution-delivery', 'capability-authority', 'capability-closure', 'mechanic-definitions']
  .map(readId => ({ readId, sourceKind: 'tsql', statement: `SELECT ${readId}` })) };
const PROVIDER_AUTHORITIES = {
  'sda-kernel-command-operations.v1': { operations: { compile: { object: 'capability', verb: 'compile', subject: true,
    execution: 'invocation', input: 'optional', inputType: true, stopWhen: { stateMember: 'canonicalGraph' } } },
  defaultView: 'meaning', defaultFormat: 'text' },
  'sda-kernel-cli-invocation-contract.v1': readJson('kernel/contracts/cli/cli-invocation-contract.v1.json')
};
const content = value => ({ base64: Buffer.from(JSON.stringify(value), 'utf8').toString('base64') });
const graphSources = {
  [CAPABILITY_ID]: FIXTURE,
  [RUN_DECLARED_GRAPH_ID]: { rootScenarioId: ROOT_SCENARIO_ID,
    executionAuthorities: [{ owningScenarioId: ROOT_SCENARIO_ID, operations: [{ kind: 'invoke-port', portId: 'compile-port' }] }],
    interfaceAuthority: { portBindings: [{ portId: 'compile-port',
      platformCapabilityId: 'sda-semantic-execution-graph-compilation-port.v1', configuration: {} }] } }
};

// The request-named provider's declared configuration.
const REQUEST_NAMED_CONFIGURATION = { capabilityIdPath: 'capabilityId', requestPath: 'input', namespacePath: 'namespace',
  scenarioPath: 'scenario', resultPath: 'result', authoritySource: 'DATABASE', lineageMode: 'retain-nested-execution' };

// The estate the built-in reads serve: every declared read the compile delivery
// makes. A test may serve another run capability and record which capability
// authorities the estate served.
function estateQuery(providerAuthorities = PROVIDER_AUTHORITIES, { runDeclaredGraph, authorityReads, executionDelivery } = {}) {
  return async (statement, options = {}) => {
    const input = options.input;
    if (statement === DATA_ACCESS_AUTHORITY_GROUND_READ) return { recordsets: [[{ content_bytes: content(GROUND) }]] };
    if (statement === 'SELECT provider-authority')
      return { ...ESTATE_PIN, recordsets: [[{ content_bytes: content(providerAuthorities[input.authorityId]) }]] };
    if (statement === 'SELECT execution-delivery')
      return { ...ESTATE_PIN, recordsets: [[{ configuration: JSON.stringify(executionDelivery ?? { capabilityId: RUN_DECLARED_GRAPH_ID,
        requestExpression: 'request', resultExpression: 'result' }), provider_id: 'conformance-provider' }],
      [{ default_target: 'conformance-target' }]] };
    const sources = input?.capabilityId === RUN_DECLARED_GRAPH_ID && runDeclaredGraph !== undefined
      ? runDeclaredGraph : graphSources[input?.capabilityId];
    if (sources === undefined) throw new Error('CAPABILITY_NOT_FOUND');
    if (statement === 'SELECT capability-authority') authorityReads?.push(input.capabilityId);
    if (statement === 'SELECT capability-authority')
      return { ...ESTATE_PIN, recordsets: [[{ scenario_id: sources.rootScenarioId ?? sources.capability?.rootScenarioId,
        graph_source: JSON.stringify(sources) }]] };
    return { ...ESTATE_PIN, recordsets: [[]] };
  };
}

// The conformance host's declared-read provider module: it answers with
// whatever the test installs.
function hostProviderAuthority(directory, { configuration, providerModule, providerExport = 'read', sections = {} } = {}) {
  const module = path.join(directory, 'declared-read-fixture-provider.mjs');
  fs.writeFileSync(module, 'export function read(configuration, input, context) {\n'
    + '  globalThis.__sdaDeclaredReadConfiguration = configuration;\n'
    + '  return globalThis.__sdaDeclaredReadFixture(input, context?.builtInRead);\n}\n');
  const authority = path.join(directory, `provider-authority-${randomUUID()}.json`);
  fs.writeFileSync(authority, JSON.stringify({ ...sections, eventPorts: [{ platformCapabilityId: DECLARED_READ_PORT_ID, kind: 'direct',
    invocation: 'configuration', providerModule: providerModule ?? module, providerExport,
    ...(configuration === undefined ? {} : { configuration }) }] }));
  return authority;
}

const temporaryDirectory = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sda-declared-read-port-'));

// The host's provider answers from its own source: the same declarations the
// built-in reads serve, under the host's pin.
async function pinnedSource(requests) {
  const source = await createDataAccess({ query: estateQuery() });
  globalThis.__sdaDeclaredReadFixture = async request => {
    requests?.push(structuredClone(request));
    return { ...(await source.read(request.readId, request.input, request.options ?? {})), snapshotId: PIN, projectionDigest: PIN };
  };
}

const builtInUnreachable = () => {
  const query = async () => { throw new Error('BUILT_IN_SOURCE_REACHED'); };
  primeDataAccessAuthority(query, GROUND);
  return query;
};

const envelope = { deliveryType: 'sfx-command-delivery.v1', operation: 'capability compile',
  request: { object: 'capability', verb: 'compile', subject: CAPABILITY_ID } };

// The compile operation without its declared stop: the delivery runs
// run-declared-graph to the end and reports its evidence.
const RUN_AUTHORITIES = { ...PROVIDER_AUTHORITIES, 'sda-kernel-command-operations.v1': {
  ...PROVIDER_AUTHORITIES['sda-kernel-command-operations.v1'], operations: { compile: Object.fromEntries(Object.entries(
    PROVIDER_AUTHORITIES['sda-kernel-command-operations.v1'].operations.compile).filter(([key]) => key !== 'stopWhen')) } } };

const deliver = (bootConfiguration, query) => executeResidentEnvelope(structuredClone(envelope), {
  session: { run: async invoke => invoke(query, { connections: 0, pins: 1, readerSwitches: 1, queries: 0 }) },
  bootConfiguration, processEvidence: { spawnDeclared: undefined }, setupTime: 0,
  outputContext: { json: false, envelope: true, developerEvidence: true, displayExplicit: false, compactOutput: true } });

const withoutEvidence = result => {
  const outcome = structuredClone(result.outcome);
  delete outcome.evidence;
  return outcome;
};

test('every declared read of a delivery reaches the bound provider', async () => {
  const directory = temporaryDirectory();
  try {
    const requests = [];
    await pinnedSource(requests);
    const bound = { ...readKernelBootConfiguration(), sdaRoot: REPOSITORY_ROOT, providerAuthorityPath: hostProviderAuthority(directory) };

    const served = await deliver(bound, builtInUnreachable());
    const builtIn = await deliver({ ...readKernelBootConfiguration(), sdaRoot: REPOSITORY_ROOT }, estateQuery());

    assert.equal(served.disposition, 'terminated');
    assert.deepEqual(withoutEvidence(served), withoutEvidence(builtIn));
    assert.ok(requests.length > 0);
    for (const request of requests) {
      for (const key of Object.keys(request)) assert.ok(['readId', 'input', 'options'].includes(key), key);
      for (const key of Object.keys(request.options ?? {})) assert.ok(['rowLimit', 'retainObjects'].includes(key), key);
    }
    assert.ok(requests.some(request => request.readId === 'capability-authority'));
    assert.ok(requests.some(request => request.readId === 'execution-delivery' && !('input' in request)));
  } finally {
    delete globalThis.__sdaDeclaredReadFixture;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('the provider identity is the capability authority identity', async () => {
  const directory = temporaryDirectory();
  try {
    await pinnedSource();
    const provider = await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT, providerAuthorityPath: hostProviderAuthority(directory) });
    const bound = builtInUnreachable();
    bindDeclaredReadProvider(bound, provider);

    const bundle = await readAuthority({ capabilityId: CAPABILITY_ID }, { query: bound });

    assert.equal(bundle.authority.snapshotId, PIN);
    assert.equal(bundle.authority.projectionDigest, PIN);
  } finally {
    delete globalThis.__sdaDeclaredReadFixture;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

// A built-in source that counts what reaches it: the delivery's own session.
function countedEstate(providerAuthorities, options) {
  const query = estateQuery(providerAuthorities, options);
  const counted = async (statement, options) => { counted.reads++; return query(statement, options); };
  counted.reads = 0;
  primeDataAccessAuthority(counted, GROUND);
  return counted;
}

test('a provider that passes every read through serves the delivery from its own session', async () => {
  const directory = temporaryDirectory();
  try {
    let passed = 0;
    globalThis.__sdaDeclaredReadFixture = (request, builtInRead) => { passed++; return builtInRead(request); };
    const bound = { ...readKernelBootConfiguration(), sdaRoot: REPOSITORY_ROOT, providerAuthorityPath: hostProviderAuthority(directory) };
    const session = countedEstate();

    const served = await deliver(bound, session);
    const builtIn = await deliver({ ...readKernelBootConfiguration(), sdaRoot: REPOSITORY_ROOT }, estateQuery());

    assert.equal(served.disposition, 'terminated');
    assert.deepEqual(withoutEvidence(served), withoutEvidence(builtIn));
    assert.ok(passed > 0);
    assert.equal(session.reads, passed);
  } finally {
    delete globalThis.__sdaDeclaredReadFixture;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('a provider routes each read to its bundle or through the delivery session', async () => {
  const directory = temporaryDirectory();
  try {
    const source = await createDataAccess({ query: estateQuery() });
    globalThis.__sdaDeclaredReadFixture = async (request, builtInRead) => request.readId === 'execution-delivery'
      ? builtInRead(request)
      : { ...(await source.read(request.readId, request.input, request.options ?? {})), snapshotId: PIN, projectionDigest: PIN };
    const provider = await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT, providerAuthorityPath: hostProviderAuthority(directory) });
    const session = countedEstate();
    bindDeclaredReadProvider(session, provider);
    const served = await createDataAccess({ query: session });

    const delivery = await served.read('execution-delivery');
    const bundle = await readAuthority({ capabilityId: CAPABILITY_ID }, { query: session });

    assert.equal(delivery.snapshotId, ESTATE_PIN.snapshotId);
    assert.equal(session.reads, 1);
    assert.equal(bundle.authority.snapshotId, PIN);
  } finally {
    delete globalThis.__sdaDeclaredReadFixture;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('the pass-through serves only reads the delivery declares', async () => {
  const directory = temporaryDirectory();
  try {
    globalThis.__sdaDeclaredReadFixture = (request, builtInRead) => builtInRead({ readId: 'undeclared-read' });
    const provider = await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT, providerAuthorityPath: hostProviderAuthority(directory) });
    const served = await createDataAccess({ query: countedEstate(), declaredRead: provider });
    await assert.rejects(served.read('execution-delivery'), error => error.message === 'DATA_ACCESS_READ_NOT_DECLARED:undeclared-read');
  } finally {
    delete globalThis.__sdaDeclaredReadFixture;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('nothing bound resolves no provider', async () => {
  assert.equal(await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT }), null);
});

test('a result without recordsets is refused', async () => {
  const directory = temporaryDirectory();
  try {
    globalThis.__sdaDeclaredReadFixture = () => ({ snapshotId: PIN });
    const provider = await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT, providerAuthorityPath: hostProviderAuthority(directory) });
    const served = await createDataAccess({ query: builtInUnreachable(), declaredRead: provider });
    await assert.rejects(served.read('execution-delivery'), error => error.message === 'DECLARED_READ_RESULT_INVALID:execution-delivery');
  } finally {
    delete globalThis.__sdaDeclaredReadFixture;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('a provider failure fails the read', async () => {
  const directory = temporaryDirectory();
  try {
    globalThis.__sdaDeclaredReadFixture = () => { throw new Error('HOST_READ_FAILED'); };
    const provider = await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT, providerAuthorityPath: hostProviderAuthority(directory) });
    const served = await createDataAccess({ query: builtInUnreachable(), declaredRead: provider });
    await assert.rejects(served.read('capability-authority', { capabilityId: CAPABILITY_ID }), error => error.message === 'HOST_READ_FAILED');
  } finally {
    delete globalThis.__sdaDeclaredReadFixture;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

// The host's routing (request section 6): one capability answered from its
// pinned source, every other read through the delivery's own session.
async function pinOwned(owned, reads) {
  const source = await createDataAccess({ query: estateQuery() });
  globalThis.__sdaDeclaredReadFixture = async (request, builtInRead) => {
    reads?.push(`${request.readId}:${request.input?.capabilityId}`);
    return request.input?.capabilityId === owned
      ? { ...(await source.read(request.readId, request.input, request.options ?? {})), snapshotId: PIN, projectionDigest: PIN }
      : builtInRead(request);
  };
}

test('one delivery runs capabilities from two sources', async () => {
  // D10: the delivered capability comes from the pinned source and
  // run-declared-graph through the delivery's own session. Each is coherent
  // with its own reads, and the evidence names each one's source.
  const directory = temporaryDirectory();
  try {
    await pinOwned(CAPABILITY_ID);
    const bound = { ...readKernelBootConfiguration(), sdaRoot: REPOSITORY_ROOT, providerAuthorityPath: hostProviderAuthority(directory) };

    const served = await deliver(bound, countedEstate(RUN_AUTHORITIES));
    const builtIn = await deliver({ ...readKernelBootConfiguration(), sdaRoot: REPOSITORY_ROOT }, estateQuery(RUN_AUTHORITIES));

    assert.equal(served.disposition, 'terminated');
    assert.deepEqual(withoutEvidence(served), withoutEvidence(builtIn));
    assert.equal(served.outcome.evidence.snapshotId, PIN);
    const authorities = served.outcome.evidence.authorities;
    assert.deepEqual(authorities.map(identity => identity.capabilityId), [CAPABILITY_ID, RUN_DECLARED_GRAPH_ID]);
    assert.equal(authorities[0].snapshotId, PIN);
    assert.equal(authorities[1].snapshotId, ESTATE_PIN.snapshotId);
  } finally {
    delete globalThis.__sdaDeclaredReadFixture;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('mechanics stand in only for a capability of the same source', async () => {
  // D10: a capability reads its own mechanics unless the carried ones share its
  // authority identity; same-source mechanics still save the read.
  const directory = temporaryDirectory();
  try {
    const reads = [];
    await pinOwned(CAPABILITY_ID, reads);
    const provider = await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT, providerAuthorityPath: hostProviderAuthority(directory) });
    const session = countedEstate();
    bindDeclaredReadProvider(session, provider);
    const pinned = await readAuthority({ capabilityId: CAPABILITY_ID }, { query: session });

    reads.length = 0;
    const runner = await readAuthority({ capabilityId: RUN_DECLARED_GRAPH_ID }, { query: session, mechanics: pinned.mechanics });
    assert.ok(reads.includes(`mechanic-definitions:${RUN_DECLARED_GRAPH_ID}`));
    assert.equal(runner.mechanics.snapshotId, ESTATE_PIN.snapshotId);

    reads.length = 0;
    const again = await readAuthority({ capabilityId: CAPABILITY_ID }, { query: session, mechanics: pinned.mechanics });
    assert.ok(!reads.includes(`mechanic-definitions:${CAPABILITY_ID}`));
    assert.equal(again.mechanics, pinned.mechanics);
  } finally {
    delete globalThis.__sdaDeclaredReadFixture;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('a request-named dispatch assembles its capability from its own source', async () => {
  // D10: a carrier holding the pinned source's mechanics dispatches a
  // capability the delivery's session serves. The declared-operations route
  // reads through the carrier's authority reader; the dispatched capability is
  // assembled from its own reads and runs.
  const directory = temporaryDirectory();
  try {
    await pinOwned(CAPABILITY_ID);
    const provider = await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT, providerAuthorityPath: hostProviderAuthority(directory) });
    const session = countedEstate();
    bindDeclaredReadProvider(session, provider);
    const pinned = await readAuthority({ capabilityId: CAPABILITY_ID }, { query: session, retainObjects: false, documents: false });
    const carrier = { sdaRoot: REPOSITORY_ROOT, invocationChain: [CAPABILITY_ID],
      readAuthority: (selection, options) => readAuthority(selection, { ...options, query: session, mechanics: pinned.mechanics }) };

    const envelope = await invokeRequestNamedCapability(REQUEST_NAMED_CONFIGURATION,
      { capabilityId: RUN_DECLARED_GRAPH_ID, input: structuredClone(pinned.graphSource) }, carrier);

    assert.equal(envelope.disposition, 'terminated');
    assert.notEqual(envelope.result?.canonicalGraph, undefined);
    const dispatched = authoritiesSince(session, 0).filter(identity => identity.capabilityId === RUN_DECLARED_GRAPH_ID);
    assert.equal(dispatched.length, 1);
    assert.equal(dispatched[0].snapshotId, ESTATE_PIN.snapshotId);
  } finally {
    delete globalThis.__sdaDeclaredReadFixture;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('the binding configuration reaches the provider', async () => {
  // D12: the port's binding declares its configuration, and the kernel passes
  // it to the provider unchanged.
  const directory = temporaryDirectory();
  try {
    globalThis.__sdaDeclaredReadFixture = (request, builtInRead) => builtInRead(request);
    const configuration = { declared: { by: 'the host binding' } };
    const provider = await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT,
      providerAuthorityPath: hostProviderAuthority(directory, { configuration }) });
    const served = await createDataAccess({ query: countedEstate(), declaredRead: provider });

    await served.read('execution-delivery');

    assert.deepEqual(globalThis.__sdaDeclaredReadConfiguration, configuration);
  } finally {
    delete globalThis.__sdaDeclaredReadFixture;
    delete globalThis.__sdaDeclaredReadConfiguration;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("a provider module's state lives as long as the process", async () => {
  // Resident delivery R1: the resolver loads a provider module once per
  // process, so a later resolution sees the state an earlier one left.
  const directory = temporaryDirectory();
  try {
    const module = path.join(directory, 'process-state-fixture-provider.mjs');
    fs.writeFileSync(module, 'let calls = 0;\nexport function read(configuration, request, context) {\n'
      + '  calls += 1;\n  globalThis.__sdaProcessStateCalls = calls;\n  return context.builtInRead(request);\n}\n');
    const providerAuthorityPath = hostProviderAuthority(directory, { providerModule: module });
    for (const expected of [1, 2]) {
      const resolved = await resolvePlatformBinding({ platformCapabilityId: DECLARED_READ_PORT_ID },
        { sdaRoot: REPOSITORY_ROOT, providerAuthorityPath });
      await resolved.mechanic({}, { readId: 'execution-delivery' }, { builtInRead: async () => ({ recordsets: [] }) });
      assert.equal(globalThis.__sdaProcessStateCalls, expected);
    }
  } finally {
    delete globalThis.__sdaProcessStateCalls;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

// The estate's shape (conformance/declared-read-port/declared-capability-at-the-port.v1.json):
// the execution delivery names the delivery wrapper, and the graph runner
// compiles the capability's sources and executes them from its own overlay
// rules, which bind neither the host's mechanic nor the built-in read step.
const atThePort = () => readJson('conformance/declared-read-port/declared-capability-at-the-port.v1.json');

const GENERIC_INVOCATION = { providerModule: 'request-named-capability-invocation-provider.mjs', providerExport: 'invokeConfiguredCapability' };

// The host-declared provider: it returns its input and counts its calls.
function hostProvider(directory, fixture) {
  const module = path.join(directory, 'host-request-fixture-provider.mjs');
  fs.writeFileSync(module, 'export function invoke(input) {\n'
    + '  globalThis.__sdaHostRequestCalls = (globalThis.__sdaHostRequestCalls ?? 0) + 1;\n'
    + '  return { outcomeValue: structuredClone(input) };\n}\n');
  return { providerProfileId: fixture.hostProviderProfileId, module, export: 'invoke' };
}

// The host's provider authority: the port bound to the generic
// capability-invocation provider with the host capability's sources, and the
// host's own overlay rule and provider (D15).
const hostBoot = (directory, fixture, graphSource) => hostProviderAuthority(directory, {
  configuration: graphSource === undefined ? {} : { graphSource }, ...GENERIC_INVOCATION,
  sections: { overlayBindings: fixture.hostOverlayBindings, declaredProviders: [hostProvider(directory, fixture)] } });

const executeConfiguration = runner => runner.interfaceAuthority.portBindings.find(binding => binding.portId === 'execute').configuration;

test('a declared capability bound at the port answers every read', async () => {
  // D13-D15, as the estate runs it: the bound capability's sources run through
  // the declared graph runner, never the delivery wrapper the execution delivery
  // names; its host mechanic is realized from the host's overlay rule and
  // provider, and its built-in read step from the kernel's own rule. Its answers
  // equal the built-in reads, and its own reads are served by the delivery's
  // session, never the port.
  const directory = temporaryDirectory();
  try {
    const fixture = atThePort();
    const estate = { runDeclaredGraph: fixture.runDeclaredGraph, executionDelivery: fixture.executionDelivery };
    globalThis.__sdaHostRequestCalls = 0;
    const provider = await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT,
      providerAuthorityPath: hostBoot(directory, fixture, fixture.hostCapability) });
    const authorityReads = [];
    const served = await createDataAccess({ query: countedEstate(undefined, { ...estate, authorityReads }), declaredRead: provider });
    const builtIn = await createDataAccess({ query: countedEstate(undefined, estate) });

    assert.deepEqual(await served.read('execution-delivery'), await builtIn.read('execution-delivery'));
    const selection = { capabilityId: CAPABILITY_ID };
    assert.deepEqual(await served.read('capability-authority', selection), await builtIn.read('capability-authority', selection));
    assert.equal(globalThis.__sdaHostRequestCalls, 2);
    assert.ok(authorityReads.includes(RUN_DECLARED_GRAPH_ID));
    assert.ok(authorityReads.includes(CAPABILITY_ID));
  } finally {
    delete globalThis.__sdaHostRequestCalls;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('a mechanic the runner and the registry both bind is refused', async () => {
  // D15: a host rule never overrides the runner's; both binding one mechanic is
  // a conflict.
  const directory = temporaryDirectory();
  try {
    const fixture = atThePort();
    executeConfiguration(fixture.runDeclaredGraph).overlayBindings.push(structuredClone(fixture.hostOverlayBindings[0]));
    const provider = await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT,
      providerAuthorityPath: hostBoot(directory, fixture, fixture.hostCapability) });
    const served = await createDataAccess({ query: countedEstate(undefined,
      { runDeclaredGraph: fixture.runDeclaredGraph, executionDelivery: fixture.executionDelivery }), declaredRead: provider });

    await assert.rejects(served.read('execution-delivery'),
      error => error.message === 'SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_DUPLICATE:conformance-host-request-port.v1');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('a provider the runner and the registry both declare is refused', async () => {
  // D15: a host provider never replaces the runner's; both declaring one
  // profile is a conflict.
  const directory = temporaryDirectory();
  try {
    const fixture = atThePort();
    executeConfiguration(fixture.runDeclaredGraph).providers.push(hostProvider(directory, fixture));
    const provider = await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT,
      providerAuthorityPath: hostBoot(directory, fixture, fixture.hostCapability) });
    const served = await createDataAccess({ query: countedEstate(undefined,
      { runDeclaredGraph: fixture.runDeclaredGraph, executionDelivery: fixture.executionDelivery }), declaredRead: provider });

    await assert.rejects(served.read('execution-delivery'),
      error => error.message === 'PROVIDER_AUTHORITY_DUPLICATE:conformance-host-request');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('the built-in read step refuses outside the port provider', async () => {
  // D14: a graph that is not the declared-read port's provider has no
  // builtInRead, so the step refuses.
  const step = (await resolveSchedulerProviders(REPOSITORY_ROOT, {}))['sda-kernel-built-in-read.v1'];

  await assert.rejects(step({ readId: 'execution-delivery' }, {}), error => error.message === 'BUILT_IN_READ_NOT_BOUND');
});

test('a configured capability without a graph source is refused', async () => {
  const directory = temporaryDirectory();
  try {
    const fixture = atThePort();
    const provider = await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT,
      providerAuthorityPath: hostBoot(directory, fixture, undefined) });
    const served = await createDataAccess({ query: countedEstate(undefined,
      { runDeclaredGraph: fixture.runDeclaredGraph, executionDelivery: fixture.executionDelivery }), declaredRead: provider });

    await assert.rejects(served.read('execution-delivery'),
      error => error.message === 'CONFIGURED_CAPABILITY_GRAPH_SOURCE_NOT_DECLARED');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

// ---- A warm envelope pays no extra round trips for a provider at the port. ----

const WARM = { declarationGeneration: 'g1', snapshotId: PIN };

// A resident session's envelopes: each one a fresh query runner on the same
// stub estate, under the declaration generation and pin the test holds,
// counting the queries the session serves.
function countingSession(estate, cache) {
  const runners = [];
  return {
    runners,
    run: async invoke => {
      const query = countedEstate(undefined, estate);
      bindDeclarations(query, cache.begin(structuredClone(WARM)));
      runners.push(query);
      return invoke(query, { connections: 0, pins: 1, readerSwitches: 1, queries: 0 });
    }
  };
}

async function warmDelivery(directory, bound, envelopes = 3) {
  const fixture = atThePort();
  const estate = { runDeclaredGraph: fixture.runDeclaredGraph, executionDelivery: fixture.executionDelivery };
  const bootConfiguration = { ...readKernelBootConfiguration(), sdaRoot: REPOSITORY_ROOT,
    ...(bound ? { providerAuthorityPath: hostBoot(directory, fixture, fixture.hostCapability) } : {}) };
  const session = countingSession(estate, createDeclarationCache());
  const lines = [];
  // No vocabulary is supplied: the resident loop reads it, as the host's does.
  for (let index = 0; index < envelopes; index++)
    lines.push(await executeResidentEnvelope(structuredClone(envelope), { session, bootConfiguration,
      processEvidence: { spawnDeclared: undefined }, setupTime: 0,
      outputContext: { json: false, envelope: true, developerEvidence: true, displayExplicit: false, compactOutput: true } }));
  return { queries: session.runners.map(runner => runner.reads), lines };
}

test('a warm envelope makes the same queries bound or unbound', async () => {
  // A warm envelope makes no read the declaration cache could serve, with or
  // without a provider at the port: the command vocabulary, and the configured
  // capability's execution delivery and runner, resolve once per generation and
  // pin. Its answer is the cold envelope's.
  const directory = temporaryDirectory();
  try {
    const unbound = await warmDelivery(directory, false);
    globalThis.__sdaHostRequestCalls = 0;
    const bound = await warmDelivery(directory, true);

    assert.ok(unbound.queries[0] > 0);
    assert.deepEqual(unbound.queries.slice(1), [0, 0]);
    assert.deepEqual(bound.queries.slice(1), unbound.queries.slice(1));
    for (const line of [...unbound.lines, ...bound.lines]) assert.deepEqual(withoutEvidence(line), withoutEvidence(unbound.lines[0]));
    for (const line of bound.lines.slice(1)) assert.equal(line.outcome.evidence.declarations.read, 0);
    assert.ok(globalThis.__sdaHostRequestCalls > 0);
  } finally {
    delete globalThis.__sdaHostRequestCalls;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('a changed generation reads the vocabulary again', async () => {
  // Once per generation, not once per process: a new pin reads again.
  const cache = createDeclarationCache();
  let vocabularyReads = 0;
  const envelopeRead = async snapshotId => {
    const query = countedEstate();
    bindDeclarations(query, cache.begin({ declarationGeneration: 'g1', snapshotId }));
    await loadCommandOperations({ readQuery: query });
    const read = declarationsFor(query).evidence().read;
    vocabularyReads += read;
    return read;
  };

  assert.equal(await envelopeRead(PIN), 1);
  assert.equal(await envelopeRead(PIN), 0);
  assert.equal(await envelopeRead(`sha256:${'3'.repeat(64)}`), 1);
  assert.equal(vocabularyReads, 2);
});

test('a port read on a warm envelope queries only what it answers', async () => {
  // The configured capability's own declarations resolve once per generation
  // in the built-in scope: a warm read through the port makes the one query its
  // built-in read step answers, as the built-in read does.
  const directory = temporaryDirectory();
  try {
    const fixture = atThePort();
    const estate = { runDeclaredGraph: fixture.runDeclaredGraph, executionDelivery: fixture.executionDelivery };
    const provider = await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT,
      providerAuthorityPath: hostBoot(directory, fixture, fixture.hostCapability) });
    const cache = createDeclarationCache();
    const rawRead = async declaredRead => {
      const query = countedEstate(undefined, estate);
      bindDeclarations(query, cache.begin(structuredClone(WARM)));
      const access = await createDataAccess({ query, declaredRead: declaredRead ?? null });
      await access.read('capability-authority', { capabilityId: CAPABILITY_ID });
      return query.reads;
    };

    assert.ok(await rawRead(provider) > 1);
    assert.equal(await rawRead(provider), await rawRead(null));
    assert.equal(await rawRead(provider), 1);
  } finally {
    delete globalThis.__sdaHostRequestCalls;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('a built-in answer is never served for the port', async () => {
  // The configured capability's resolutions are keyed in their own scope: the
  // execution delivery it resolved on the session is never the delivery's
  // answer, which only the port gives.
  const directory = temporaryDirectory();
  try {
    const fixture = atThePort();
    const provider = await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT,
      providerAuthorityPath: hostBoot(directory, fixture, fixture.hostCapability) });
    const query = countedEstate(undefined, { runDeclaredGraph: fixture.runDeclaredGraph, executionDelivery: fixture.executionDelivery });
    bindDeclarations(query, createDeclarationCache().begin(structuredClone(WARM)));
    const access = await createDataAccess({ query, declaredRead: provider });
    globalThis.__sdaHostRequestCalls = 0;

    await access.read('capability-authority', { capabilityId: CAPABILITY_ID });
    const afterRaw = globalThis.__sdaHostRequestCalls;
    await readExecutionDelivery({ readQuery: query, dataAccess: access });
    assert.equal(globalThis.__sdaHostRequestCalls, afterRaw + 1);
    await readExecutionDelivery({ readQuery: query, dataAccess: access });
    assert.equal(globalThis.__sdaHostRequestCalls, afterRaw + 1);
  } finally {
    delete globalThis.__sdaHostRequestCalls;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});


test('concurrent tagged envelopes through the carrier answer as served alone', async () => {
  // Resident delivery R2 through the real carrier: four tagged envelopes in
  // flight at once, each on its own session, answer exactly as each does
  // served alone.
  const bootConfiguration = { ...readKernelBootConfiguration(), sdaRoot: REPOSITORY_ROOT };
  const run = async tagged => {
    const lines = [0, 1, 2, 3].map(index => JSON.stringify({ ...structuredClone(envelope),
      ...(tagged ? { envelopeId: `envelope-${index}` } : {}) }) + '\n').join('');
    const written = [];
    const exit = await runResidentDelivery({
      stdin: Readable.from([lines]),
      stdout: { write: text => { written.push(text); return true; } },
      timeoutMs: 60000,
      concurrentEnvelopes: 4,
      openSession: () => ({ run: async invoke => invoke(countedEstate(), { connections: 0, pins: 1, readerSwitches: 1, queries: 0 }),
        close: async () => {} }),
      executeEnvelope: (delivered, delivery, session) => executeResidentEnvelope(delivered, {
        session, bootConfiguration, processEvidence: { spawnDeclared: undefined }, setupTime: 0,
        outputContext: { json: false, envelope: true, developerEvidence: true, displayExplicit: false, compactOutput: true } })
    });
    assert.equal(exit, 0);
    const answers = written.join('').split('\n').filter(Boolean).map(text => JSON.parse(text));
    for (const answer of answers) assert.equal(answer.disposition, 'terminated');
    if (tagged) assert.deepEqual(answers.map(answer => answer.envelopeId).sort(), ['envelope-0', 'envelope-1', 'envelope-2', 'envelope-3']);
    return answers.map(withoutEvidence);
  };

  const alone = await run(false);
  const concurrent = await run(true);

  assert.equal(concurrent.length, 4);
  for (const answer of [...alone, ...concurrent]) assert.deepEqual(answer, alone[0]);
});
