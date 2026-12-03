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
import { createDeclaredReads, createDeliveryLifetime, createDeliveryReader, DECLARED_READ_PORT_ID, resolveDeclaredReadPort }
  from '../../src/kernel/bootstrap/declared-read-port.mjs';
import { readKernelBootConfiguration } from '../../src/kernel/bootstrap/runtime-configuration.mjs';
import { resolvePlatformBinding } from '../../src/kernel/bootstrap/mechanic-registry.mjs';
import { randomUUID } from 'node:crypto';
import { invokeRequestNamedCapability } from '../../runtimes/node/request-named-capability-invocation-provider.mjs';
import { bindDeclarations, createDeclarationCache, declarationsFor } from '../../src/kernel/bootstrap/declaration-cache.mjs';
import { loadCommandOperations } from '../../src/kernel/bootstrap/command-carrier.mjs';

// The kernel's declared reads as one generic operation on a host-selected
// provider (ADR-0020; rules D1-D16, D18): a provider bound through a host provider
// authority resolves through the generic resolver, serves every declared read of
// a delivery as declared-read-request.v1, and its result's identity is the
// capability authority's identity. The kernel adds no statement and chooses no
// source. The host's source is a stub provider; no estate is reached.

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const readJson = name => JSON.parse(fs.readFileSync(path.join(REPOSITORY_ROOT, name), 'utf8'));
const FIXTURE = readJson('conformance/execution-graph/fixtures/graph-compilation.sources.json').sources;
const CAPABILITY_ID = FIXTURE.capability?.capabilityId ?? FIXTURE.capabilityId;
const ROOT_SCENARIO_ID = FIXTURE.capability?.rootScenarioId ?? FIXTURE.rootScenarioId;
const RUN_DECLARED_GRAPH_ID = 'run-declared-graph';
const PIN = `sha256:${'2'.repeat(64)}`;
const ESTATE_PIN = { snapshotId: 'snapshot:declared-read-port', projectionDigest: `sha256:${'0'.repeat(64)}`,
  viewDefinitionDigest: `sha256:${'1'.repeat(64)}` };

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

// The host's source: every declared read the compile delivery makes, as a
// declared-read provider. A test may serve another run capability and record
// which capability authorities the source served.
function estateProvider(providerAuthorities = PROVIDER_AUTHORITIES, { runDeclaredGraph, authorityReads, executionDelivery } = {}) {
  return async request => {
    const input = request.input;
    if (!['provider-authority', 'execution-delivery', 'capability-authority', 'capability-closure', 'mechanic-definitions']
      .includes(request.readId)) throw new Error('DATA_ACCESS_READ_NOT_DECLARED:' + request.readId);
    if (request.readId === 'provider-authority')
      return { ...ESTATE_PIN, recordsets: [[{ content_bytes: content(providerAuthorities[input.authorityId]) }]] };
    if (request.readId === 'execution-delivery')
      return { ...ESTATE_PIN, recordsets: [[{ configuration: JSON.stringify(executionDelivery ?? { capabilityId: RUN_DECLARED_GRAPH_ID,
        requestExpression: 'request', resultExpression: 'result' }), provider_id: 'conformance-provider' }],
      [{ default_target: 'conformance-target' }]] };
    const sources = input?.capabilityId === RUN_DECLARED_GRAPH_ID && runDeclaredGraph !== undefined
      ? runDeclaredGraph : graphSources[input?.capabilityId];
    if (sources === undefined) throw new Error('CAPABILITY_NOT_FOUND');
    if (request.readId === 'capability-authority') authorityReads?.push(input.capabilityId);
    if (request.readId === 'capability-authority')
      return { ...ESTATE_PIN, recordsets: [[{ scenario_id: sources.rootScenarioId ?? sources.capability?.rootScenarioId,
        graph_source: JSON.stringify(sources) }]] };
    return { ...ESTATE_PIN, recordsets: [[]] };
  };
}

// The conformance host's declared-read provider module: it answers with
// whatever the test installs, which also sees the provider's context.
function hostProviderAuthority(directory, { configuration, providerModule, providerExport = 'read', sections = {} } = {}) {
  const module = path.join(directory, 'declared-read-fixture-provider.mjs');
  fs.writeFileSync(module, 'export function read(configuration, input, context) {\n'
    + '  globalThis.__sdaDeclaredReadConfiguration = configuration;\n'
    + '  return globalThis.__sdaDeclaredReadFixture(input, context);\n}\n');
  const authority = path.join(directory, `provider-authority-${randomUUID()}.json`);
  fs.writeFileSync(authority, JSON.stringify({ ...sections, eventPorts: [{ platformCapabilityId: DECLARED_READ_PORT_ID, kind: 'direct',
    invocation: 'configuration', providerModule: providerModule ?? module, providerExport,
    ...(configuration === undefined ? {} : { configuration }) }] }));
  return authority;
}

const temporaryDirectory = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sda-declared-read-port-'));

// The host's provider answers from its own source under the host's pin.
async function pinnedSource(requests) {
  const source = estateProvider();
  globalThis.__sdaDeclaredReadFixture = async request => {
    requests?.push(structuredClone(request));
    return { ...(await source(request)), snapshotId: PIN, projectionDigest: PIN };
  };
}

// A counting source: the provider the host binds, counting what reaches it.
function countedEstate(providerAuthorities, options) {
  const provider = estateProvider(providerAuthorities, options);
  const counted = async request => { counted.reads++; return provider(request); };
  counted.reads = 0;
  return counted;
}

const envelope = { deliveryType: 'sfx-command-delivery.v1', operation: 'capability compile',
  request: { object: 'capability', verb: 'compile', subject: CAPABILITY_ID } };

// The compile operation without its declared stop: the delivery runs
// run-declared-graph to the end and reports its evidence.
const RUN_AUTHORITIES = { ...PROVIDER_AUTHORITIES, 'sda-kernel-command-operations.v1': {
  ...PROVIDER_AUTHORITIES['sda-kernel-command-operations.v1'], operations: { compile: Object.fromEntries(Object.entries(
    PROVIDER_AUTHORITIES['sda-kernel-command-operations.v1'].operations.compile).filter(([key]) => key !== 'stopWhen')) } } };

// A delivery's envelope: the bound provider serves its reads, else the host
// session answers them from `source`.
const deliver = (bootConfiguration, source) => executeResidentEnvelope(structuredClone(envelope), {
  session: 'conformance', hostSession: { read: async (session, request) => source(request) },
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

    const served = await deliver(bound, async () => { throw new Error('HOST_SESSION_REACHED'); });

    assert.equal(served.disposition, 'terminated');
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
    const bound = createDeliveryReader(provider);

    const bundle = await readAuthority({ capabilityId: CAPABILITY_ID }, { query: bound });

    assert.equal(bundle.authority.snapshotId, PIN);
    assert.equal(bundle.authority.projectionDigest, PIN);
  } finally {
    delete globalThis.__sdaDeclaredReadFixture;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('nothing bound resolves no provider, and a read with nothing bound is refused', async () => {
  assert.equal(await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT }), null);
  await assert.rejects(createDeclaredReads({}).read('execution-delivery'),
    error => error.message === 'DECLARED_READ_PORT_NOT_BOUND:execution-delivery');
  await assert.rejects(readAuthority({ capabilityId: CAPABILITY_ID }, { query: createDeliveryReader(undefined) }),
    error => error.message === 'DECLARED_READ_PORT_NOT_BOUND:capability-authority');
});

test('a result without recordsets is refused', async () => {
  const directory = temporaryDirectory();
  try {
    globalThis.__sdaDeclaredReadFixture = () => ({ snapshotId: PIN });
    const provider = await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT, providerAuthorityPath: hostProviderAuthority(directory) });
    const served = await createDeclaredReads({ declaredRead: provider });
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
    const served = await createDeclaredReads({ declaredRead: provider });
    await assert.rejects(served.read('capability-authority', { capabilityId: CAPABILITY_ID }), error => error.message === 'HOST_READ_FAILED');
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
    globalThis.__sdaDeclaredReadFixture = () => ({ recordsets: [[]] });
    const configuration = { declared: { by: 'the host binding' } };
    const provider = await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT,
      providerAuthorityPath: hostProviderAuthority(directory, { configuration }) });
    const served = createDeclaredReads({ declaredRead: provider });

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
      + '  calls += 1;\n  globalThis.__sdaProcessStateCalls = calls;\n  return { recordsets: [] };\n}\n');
    const providerAuthorityPath = hostProviderAuthority(directory, { providerModule: module });
    for (const expected of [1, 2]) {
      const resolved = await resolvePlatformBinding({ platformCapabilityId: DECLARED_READ_PORT_ID },
        { sdaRoot: REPOSITORY_ROOT, providerAuthorityPath });
      await resolved.mechanic({}, { readId: 'execution-delivery' }, {});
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

// ---- The runner carried beside the graph source (pinned-document-at-the-port.v1.json). ----

const pinnedAtThePort = () => readJson('conformance/declared-read-port/pinned-document-at-the-port.v1.json');
const documentBinding = graphSource => graphSource.interfaceAuthority.portBindings[0];

// The host's provider authority: the port bound to the configured capability
// with the host capability's sources (its document port bound to a file the
// case writes) and the runner carried beside them, and the host's overlay rule
// and node provider program (D15).
function carriedBoot(directory, fixture, { capability, runner } = {}) {
  const document = path.join(directory, 'pinned-document.json');
  fs.writeFileSync(document, Buffer.from(fixture.document.text, 'utf8'));
  const graphSource = structuredClone(capability ?? fixture.hostCapability);
  documentBinding(graphSource).configuration.path = document;
  const program = fixture.programs.node;
  const provider = { ...program.entry, providerProfileId: fixture.hostProviderProfileId,
    operations: [{ operationId: 'read-document', ...structuredClone(fixture.atThePort), program: structuredClone(program.program) }] };
  return hostProviderAuthority(directory, {
    configuration: { graphSource, runnerGraphSource: runner === undefined ? structuredClone(fixture.runnerGraphSource) : runner },
    ...GENERIC_INVOCATION,
    sections: { overlayBindings: fixture.hostOverlayBindings, declaredProviders: [provider] } });
}

const withoutSession = async providerAuthorityPath => createDeclaredReads({
  declaredRead: await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT, providerAuthorityPath }) });

test('a configured capability that carries its runner answers from a pinned document', async () => {
  // D13: the runner the binding carries is never read, and the configured form
  // reads no execution delivery; the delivery's session is never reached.
  const directory = temporaryDirectory();
  try {
    const fixture = pinnedAtThePort();
    const served = await withoutSession(carriedBoot(directory, fixture));

    assert.deepEqual(await served.read('execution-delivery'), JSON.parse(fixture.document.text));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('a document under another pin answers no result', async () => {
  // D13, D3: the graph's failed document cell leaves no declared-read result.
  const directory = temporaryDirectory();
  try {
    const fixture = pinnedAtThePort();
    const capability = structuredClone(fixture.hostCapability);
    documentBinding(capability).configuration.sha256Base64 = fixture.document.notUtf8.sha256Base64;
    const served = await withoutSession(carriedBoot(directory, fixture, { capability }));

    await assert.rejects(served.read('execution-delivery'),
      error => error.message === 'DECLARED_READ_RESULT_INVALID:execution-delivery');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('a carried runner composes no other scenario', async () => {
  const directory = temporaryDirectory();
  try {
    const fixture = pinnedAtThePort();
    const runner = structuredClone(fixture.runnerGraphSource);
    runner.executionAuthorities[0].operations.unshift({ kind: 'invoke-scenario', scenarioId: 'conformance-composed' });
    const served = await withoutSession(carriedBoot(directory, fixture, { runner }));

    await assert.rejects(served.read('execution-delivery'),
      error => error.message === 'ESTATE_TARGET_CAPABILITY_NOT_RESOLVED:conformance-composed');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('a runner graph source that is not an object is refused', async () => {
  const directory = temporaryDirectory();
  try {
    const fixture = pinnedAtThePort();
    const served = await withoutSession(carriedBoot(directory, fixture, { runner: 'run-declared-graph' }));

    await assert.rejects(served.read('execution-delivery'),
      error => error.message === 'CONFIGURED_CAPABILITY_RUNNER_GRAPH_SOURCE_INVALID');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

// ---- The delivery lifetime (delivery-lifetime.v1.json, D18). ----

const LIFETIME = readJson('conformance/declared-read-port/delivery-lifetime.v1.json');

// The fixture's probe in place of the document provider: a host factory that
// numbers each lifetime it meets, registers one release per lifetime (awaited
// by the end it waits for) and answers the pinned document for each read.
function probedAtThePort(directory, fixture) {
  const module = path.join(directory, 'delivery-lifetime-probe.mjs');
  fs.writeFileSync(module, 'export function create(host) {\n'
    + '  const probe = globalThis.__sdaLifetimeProbe;\n'
    + '  const lifetime = host.deliveryLifetime;\n'
    + '  let number = probe.numbers.get(lifetime);\n'
    + '  if (number === undefined) {\n'
    + '    probe.numbers.set(lifetime, number = probe.numbers.size + 1);\n'
    + '    lifetime(async () => { await new Promise(resolve => setImmediate(resolve)); probe.events.push(`release:${number}`); });\n'
    + '  }\n'
    + '  return () => { probe.events.push(`read:${number}`); return { outcomeValue: structuredClone(probe.answer) }; };\n}\n');
  return hostProviderAuthority(directory, {
    configuration: { graphSource: structuredClone(fixture.hostCapability), runnerGraphSource: structuredClone(fixture.runnerGraphSource) },
    ...GENERIC_INVOCATION,
    sections: { overlayBindings: fixture.hostOverlayBindings,
      declaredProviders: [{ providerProfileId: fixture.hostProviderProfileId, module, export: 'create', factory: true }] } });
}

for (const declared of LIFETIME.deliveries) {
  test(`D18 deliveries: ${declared.caseId}`, async () => {
    // Each delivery is one data access that makes its reads and then ends; the
    // provider the configured capability's graph realizes meets its lifetime.
    const directory = temporaryDirectory();
    try {
      const fixture = readJson(LIFETIME.atThePort);
      const answer = JSON.parse(fixture.document.text);
      globalThis.__sdaLifetimeProbe = { numbers: new Map(), events: [], answer };
      const provider = await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT, providerAuthorityPath: probedAtThePort(directory, fixture) });

      for (const reads of declared.reads) {
        const delivery = await createDeclaredReads({ declaredRead: provider });
        for (let index = 0; index < reads; index++) assert.deepEqual(await delivery.read('execution-delivery'), answer);
        await delivery.end();
      }

      assert.deepEqual(globalThis.__sdaLifetimeProbe.events, declared.events);
    } finally {
      delete globalThis.__sdaLifetimeProbe;
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
}

test("D18: the port provider's context carries one lifetime per delivery, and the next delivery another", async () => {
  // Every read of one delivery, through each data access on its query runner,
  // meets the same lifetime; the next delivery meets its own.
  const directory = temporaryDirectory();
  try {
    const seen = [];
    const source = estateProvider();
    globalThis.__sdaDeclaredReadFixture = (request, context) => {
      seen.push(context.deliveryLifetime);
      return source(request);
    };
    const provider = await resolveDeclaredReadPort({ sdaRoot: REPOSITORY_ROOT, providerAuthorityPath: hostProviderAuthority(directory) });
    const first = createDeliveryReader(provider);

    await createDeclaredReads({ query: first }).read('execution-delivery');
    await readAuthority({ capabilityId: CAPABILITY_ID }, { query: first });
    const ofFirst = seen.length;
    await createDeclaredReads({ declaredRead: provider }).read('execution-delivery');

    assert.ok(ofFirst > 1);
    assert.equal(typeof seen[0], 'function');
    for (const lifetime of seen.slice(0, ofFirst)) assert.equal(lifetime, seen[0]);
    assert.equal(seen.length, ofFirst + 1);
    assert.equal(typeof seen[ofFirst], 'function');
    assert.notEqual(seen[ofFirst], seen[0]);
  } finally {
    delete globalThis.__sdaDeclaredReadFixture;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("D18: a request-named child on the parent's reads shares the parent's lifetime", async () => {
  // The declared-operations route re-enters the carrier on the parent's
  // authority reader; every port of the child's graph meets the parent's lifetime.
  const session = createDeliveryReader(estateProvider());
  const lifetime = createDeliveryLifetime();
  const seen = [];
  const carrier = { sdaRoot: REPOSITORY_ROOT, invocationChain: [CAPABILITY_ID], deliveryLifetime: lifetime,
    readAuthority: (selection, options) => readAuthority(selection, { ...options, query: session }),
    resolveMechanic: async () => async (configuration, state, context) => { seen.push(context.deliveryLifetime); return state; } };

  const envelope = await invokeRequestNamedCapability(REQUEST_NAMED_CONFIGURATION,
    { capabilityId: RUN_DECLARED_GRAPH_ID, input: {} }, carrier);

  assert.equal(envelope.disposition, 'terminated');
  assert.ok(seen.length > 0);
  for (const each of seen) assert.equal(each, lifetime);
});

test('D18: a delivery ends its lifetime after its last read, also when its work fails', async () => {
  // The resident carrier ends each envelope's lifetime on its own session,
  // after the work and whatever its disposition.
  const directory = temporaryDirectory();
  try {
    const events = [];
    const numbers = new Map();
    let failing = false;
    const source = estateProvider();
    globalThis.__sdaDeclaredReadFixture = (request, context) => {
      let number = numbers.get(context.deliveryLifetime);
      if (number === undefined) {
        numbers.set(context.deliveryLifetime, number = numbers.size + 1);
        context.deliveryLifetime(() => { events.push(`release:${number}`); });
      }
      events.push(`read:${number}`);
      if (failing && request.readId === 'capability-authority') throw new Error('HOST_READ_FAILED');
      return source(request);
    };
    const bound = { ...readKernelBootConfiguration(), sdaRoot: REPOSITORY_ROOT, providerAuthorityPath: hostProviderAuthority(directory) };
    const unreached = async () => { throw new Error('HOST_SESSION_REACHED'); };

    assert.equal((await deliver(bound, unreached)).disposition, 'terminated');
    assert.equal(events.at(-1), 'release:1');
    failing = true;
    const failed = await deliver(bound, unreached).then(result => result.disposition, error => error.message);

    assert.notEqual(failed, 'terminated');
    assert.deepEqual(events.filter(event => event.startsWith('release:')), ['release:1', 'release:2']);
    assert.equal(events.indexOf('release:1'), events.lastIndexOf('read:1') + 1);
    assert.equal(events.at(-1), 'release:2');
  } finally {
    delete globalThis.__sdaDeclaredReadFixture;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

// ---- A warm envelope. ----

const WARM = { declarationGeneration: 'g1', snapshotId: PIN };

test('a changed generation reads the vocabulary again', async () => {
  // Once per generation, not once per process: a new pin reads again.
  const cache = createDeclarationCache();
  let vocabularyReads = 0;
  const envelopeRead = async snapshotId => {
    const query = createDeliveryReader(estateProvider());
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

test('concurrent tagged envelopes through the carrier answer as served alone', async () => {
  // Resident delivery R2 through the real carrier: four tagged envelopes in
  // flight at once, each on its own host session, answer exactly as each does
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
      executeEnvelope: (delivered, delivery) => executeResidentEnvelope(delivered, {
        session: 'conformance', hostSession: { read: async (session, request) => estateProvider()(request) }, bootConfiguration, processEvidence: { spawnDeclared: undefined }, setupTime: 0,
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
