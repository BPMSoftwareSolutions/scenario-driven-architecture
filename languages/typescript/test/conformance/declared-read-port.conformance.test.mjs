import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { executeResidentEnvelope } from '../../src/kernel/bootstrap/entry.mjs';
import { readAuthority } from '../../src/kernel/bootstrap/authority-read.mjs';
import { createDataAccess, DATA_ACCESS_AUTHORITY_GROUND_READ, primeDataAccessAuthority } from '../../src/kernel/bootstrap/data-access.mjs';
import { bindDeclaredReadProvider, DECLARED_READ_PORT_ID, resolveDeclaredReadPort } from '../../src/kernel/bootstrap/declared-read-port.mjs';
import { readKernelBootConfiguration } from '../../src/kernel/bootstrap/runtime-configuration.mjs';

// The kernel's declared reads as one generic operation on a host-selected
// provider (ADR-0020; rules D1-D8): a provider bound through a host provider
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

// The estate the built-in reads serve: every declared read the compile delivery makes.
function estateQuery() {
  return async (statement, options = {}) => {
    const input = options.input;
    if (statement === DATA_ACCESS_AUTHORITY_GROUND_READ) return { recordsets: [[{ content_bytes: content(GROUND) }]] };
    if (statement === 'SELECT provider-authority')
      return { ...ESTATE_PIN, recordsets: [[{ content_bytes: content(PROVIDER_AUTHORITIES[input.authorityId]) }]] };
    if (statement === 'SELECT execution-delivery')
      return { ...ESTATE_PIN, recordsets: [[{ configuration: JSON.stringify({ capabilityId: RUN_DECLARED_GRAPH_ID,
        requestExpression: 'request', resultExpression: 'result' }), provider_id: 'conformance-provider' }],
      [{ default_target: 'conformance-target' }]] };
    const sources = graphSources[input?.capabilityId];
    if (sources === undefined) throw new Error('CAPABILITY_NOT_FOUND');
    if (statement === 'SELECT capability-authority')
      return { ...ESTATE_PIN, recordsets: [[{ scenario_id: sources.rootScenarioId ?? sources.capability?.rootScenarioId,
        graph_source: JSON.stringify(sources) }]] };
    return { ...ESTATE_PIN, recordsets: [[]] };
  };
}

// The conformance host's declared-read provider module: it answers with
// whatever the test installs.
function hostProviderAuthority(directory) {
  const module = path.join(directory, 'declared-read-fixture-provider.mjs');
  fs.writeFileSync(module,
    'export function read(configuration, input, context) { return globalThis.__sdaDeclaredReadFixture(input, context?.builtInRead); }\n');
  const authority = path.join(directory, 'provider-authority.json');
  fs.writeFileSync(authority, JSON.stringify({ eventPorts: [{ platformCapabilityId: DECLARED_READ_PORT_ID, kind: 'direct',
    invocation: 'configuration', providerModule: module, providerExport: 'read' }] }));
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
function countedEstate() {
  const query = estateQuery();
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
