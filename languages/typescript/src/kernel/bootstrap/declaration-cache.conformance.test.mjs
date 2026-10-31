import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readAuthority } from './authority-read.mjs';
import { readExecutionDelivery } from './delivery-read.mjs';
import { DATA_ACCESS_AUTHORITY_GROUND_READ, primeDataAccessAuthority } from './data-access.mjs';
import { bindDeclarations, createDeclarationCache, declarationsFor } from './declaration-cache.mjs';
import { digest, hash, normalizeSql, stable } from './database-read-session.mjs';
import { createResidentReadSession, DECLARATION_GENERATION_COLUMN, REVERT_IMPERSONATION_STATEMENT } from './resident-read-session.mjs';
import { invokeDeclaredCapabilityInSession } from './invocation-boot.mjs';

// The resolver's declaration cache (docs/request-declaration-generation-cache.md,
// section 5): the shared corpus replayed against a counting source double, the
// evidence shape every language reports, mutation isolation, the resident
// session's generation source, and cached-versus-uncached equivalence through
// the declared invocation boot.

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
const readJson = name => JSON.parse(fs.readFileSync(path.join(REPOSITORY_ROOT, name), 'utf8'));
const corpus = readJson('conformance/corpus/declaration-cache/vectors.v1.json');

const SNAPSHOT_ID = 'snapshot:declaration-cache';
const PROJECTION_DIGEST = `sha256:${'0'.repeat(64)}`;
const VIEW_DEFINITION_DIGEST = `sha256:${'1'.repeat(64)}`;
const SOURCE_AUTHORITY = {
  reads: [
    { readId: 'capability-authority', sourceKind: 'tsql', statement: 'SELECT declaration-cache-capability-authority' },
    { readId: 'capability-closure', sourceKind: 'tsql', statement: 'SELECT declaration-cache-capability-closure' },
    { readId: 'mechanic-definitions', sourceKind: 'tsql', statement: 'SELECT declaration-cache-mechanic-definitions' },
    { readId: 'execution-delivery', sourceKind: 'tsql', statement: 'SELECT declaration-cache-execution-delivery' }
  ]
};

const coherent = recordsets => ({ recordsets, snapshotId: SNAPSHOT_ID, projectionDigest: PROJECTION_DIGEST,
  viewDefinitionDigest: VIEW_DEFINITION_DIGEST });

// The counting source double: one query runner per envelope (the envelope's
// identity), answering the declared reads and counting the capability-authority
// and execution-delivery reads it actually serves.
function countingSource() {
  const source = { sourceReads: 0 };
  source.envelopeQuery = () => {
    const query = async (statement, options = {}) => {
      switch (statement) {
        case 'SELECT declaration-cache-capability-authority': {
          source.sourceReads++;
          const capabilityId = options.input?.capabilityId;
          return coherent([[{ scenario_id: `${capabilityId}:root`, graph_source: JSON.stringify({ capabilityId }) }]]);
        }
        case 'SELECT declaration-cache-execution-delivery':
          source.sourceReads++;
          return coherent([
            [{ configuration: JSON.stringify({ capabilityId: 'run-declared-graph', requestExpression: 'request',
              resultExpression: 'result' }), provider_id: 'declaration-cache-provider' }],
            [{ default_target: 'declaration-cache-target' }]]);
        case 'SELECT declaration-cache-capability-closure':
        case 'SELECT declaration-cache-mechanic-definitions':
          return coherent([[]]);
        default:
          throw new Error('DECLARATION_CACHE_READ_NOT_DECLARED:' + statement);
      }
    };
    primeDataAccessAuthority(query, SOURCE_AUTHORITY);
    return query;
  };
  return source;
}

async function resolveStep(query, step) {
  if (step.read === 'execution-delivery') return readExecutionDelivery({ readQuery: query });
  const { documents = false, retainObjects = false, resolution = 'closure' } = step.options ?? {};
  return readAuthority(structuredClone(step.selection), { query, documents, retainObjects, resolution });
}

for (const vector of corpus.vectors) {
  test(`corpus vector ${vector.vectorId} reports the declared evidence`, async () => {
    const cache = createDeclarationCache();
    const source = countingSource();
    for (const [index, envelope] of vector.envelopes.entries()) {
      const query = source.envelopeQuery();
      bindDeclarations(query, cache.begin(envelope.generation));
      source.sourceReads = 0;
      for (const step of envelope.resolve) await resolveStep(query, step);
      const evidence = declarationsFor(query).evidence();
      const label = `${vector.vectorId}[${index}]`;
      assert.equal(evidence.generationReused, envelope.expect.generationReused, `${label} generationReused`);
      assert.equal(evidence.resolved, envelope.expect.resolved, `${label} resolved`);
      assert.equal(evidence.reused, envelope.expect.reused, `${label} reused`);
      assert.equal(evidence.read, envelope.expect.read, `${label} read`);
      assert.equal(source.sourceReads, envelope.expect.sourceReads, `${label} sourceReads`);
      assert.equal(evidence.generationDigest === null, envelope.generation === null, `${label} generationDigest`);
    }
  });
}

test('the corpus counts match the declared vectors', () => {
  assert.equal(corpus.vectors.length, corpus.counts.total);
});

// The declared service level (section 3) references only what it declares, and
// every declarations member it measures is in the evidence shape.
test('the declared service level references only declared indicators, populations and evidence', () => {
  const level = readJson('conformance/timing-coherence/kernel-envelope-service-level.v1.json');
  const indicators = new Set(level.indicators.map(item => item.indicatorId));
  const populations = new Set(level.populations.map(item => item.populationId));
  const objectives = new Set(level.objectives.map(item => item.objectiveId));
  assert.equal(indicators.size, level.indicators.length);
  assert.equal(objectives.size, level.objectives.length);
  for (const objective of level.objectives) {
    assert.ok(indicators.has(objective.indicatorId), objective.objectiveId);
    for (const population of [objective.populationId ?? []].flat()) assert.ok(populations.has(population), objective.objectiveId);
  }
  for (const result of level.firstResults) {
    if (result.objectiveId !== undefined) assert.ok(objectives.has(result.objectiveId), `first result ${result.resultId}`);
    for (const indicator of result.indicatorIds ?? []) assert.ok(indicators.has(indicator), `first result ${result.resultId}`);
  }
  const measured = [...JSON.stringify(level).matchAll(/declarations\.([A-Za-z]+)/g)].map(match => match[1]);
  for (const member of measured) assert.ok(member in corpus.evidenceShape, `declarations.${member}`);
});

const conforms = (value, types) => types.some(type => {
  if (type === 'null') return value === null;
  if (type === 'boolean') return typeof value === 'boolean';
  if (type === 'string') return typeof value === 'string';
  if (type === 'integer') return Number.isSafeInteger(value);
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  return false;
});

test('the evidence block has the declared shape and balances', async () => {
  const cache = createDeclarationCache();
  const source = countingSource();
  const generation = { declarationGeneration: 'g1', snapshotId: 's1' };
  for (const declared of [generation, structuredClone(generation), null]) {
    const query = source.envelopeQuery();
    bindDeclarations(query, cache.begin(declared));
    await readAuthority({ capabilityId: 'alpha' }, { query, documents: false, retainObjects: false });
    const evidence = declarationsFor(query).evidence();
    assert.deepEqual(Object.keys(evidence).sort(), Object.keys(corpus.evidenceShape).sort());
    for (const [member, types] of Object.entries(corpus.evidenceShape))
      assert.ok(conforms(evidence[member], types), `${member} has an undeclared type`);
    assert.equal(evidence.resolved, evidence.reused + evidence.read);
  }
});

test('mutating a served bundle leaves the cached entry unchanged', async () => {
  const cache = createDeclarationCache();
  const source = countingSource();
  const envelope = () => {
    const query = source.envelopeQuery();
    bindDeclarations(query, cache.begin({ declarationGeneration: 'g1' }));
    return query;
  };
  const read = async query => readAuthority({ capabilityId: 'alpha' }, { query, documents: false, retainObjects: false });
  const first = await read(envelope());
  first.graphSource.mutated = 'by the first caller';
  const served = await read(envelope());
  assert.equal(served.graphSource.mutated, undefined);
  served.graphSource.mutated = 'by the second caller';
  const third = envelope();
  const again = await read(third);
  assert.equal(again.graphSource.mutated, undefined);
  assert.equal(declarationsFor(third).evidence().read, 0);
});

test('supplied mechanics are returned as supplied on a hit', async () => {
  const cache = createDeclarationCache();
  const source = countingSource();
  const mechanics = coherent([[]]);
  for (const _ of [1, 2]) {
    const query = source.envelopeQuery();
    bindDeclarations(query, cache.begin({ declarationGeneration: 'g1' }));
    const bundle = await readAuthority({ capabilityId: 'alpha' }, { query, documents: false, retainObjects: false, mechanics });
    assert.equal(bundle.mechanics, mechanics);
  }
});

// ---- The resident session reports the generation from its reuse row. ----

const REUSE_STATEMENT = 'SELECT declaration-cache-reuse-generation';
const DEFINITIONS_STATEMENT = 'SELECT declaration-cache-definitions';
const IMPERSONATION_STATEMENT = 'SELECT declaration-cache-impersonation';

function residentAuthority() {
  return {
    $schema: 'https://schemas.scenario-driven.dev/kernel/sda-kernel-boot-data-access-authority.v1.schema.json',
    dataAccessType: 'kernel-boot-data-access-authority.v1',
    authorityId: 'sda-kernel-boot-data-access.v1',
    authorityVersion: '1.0.0',
    lifecycle: 'ADMITTED',
    family: 'declaration-cache-conformance',
    runtimeResolution: {
      authorityRef: 'kernel/semantic-authority/consumer/sda-kernel-boot-data-access.authority.v1.json',
      resolutionKind: 'declared-constant', resolverConstant: 'declaration-cache-conformance',
      resolvedBy: 'declaration-cache-conformance', base: 'declaration-cache-conformance'
    },
    sourceKinds: [{ sourceKind: 'tsql', meaning: 'declared reads', realization: 'query runner', executorParameter: 'query' }],
    reads: [{ readId: 'reuse-generation', sourceKind: 'tsql', statement: REUSE_STATEMENT }],
    digestAlgorithm: 'sha256 of canonical recursive-key-order JSON excluding authorityDigest',
    sessionPolicy: {
      modelDefinitions: { statement: DEFINITIONS_STATEMENT, purpose: 'model definition identity' },
      impersonation: { statement: IMPERSONATION_STATEMENT, purpose: 'declared reader identity' }
    },
    guardSuspensions: [],
    changeContracts: {},
    changeOperations: [],
    changeKinds: [],
    changeAdmissions: [],
    authorityDigest: `sha256:${'a'.repeat(64)}`
  };
}

function residentDatabase() {
  const state = { declarationGeneration: 'declaration-generation-1', snapshotId: `sha256:${'1'.repeat(64)}` };
  const groundBytes = Buffer.from(JSON.stringify(residentAuthority()));
  const pool = { close: async () => {} };
  class FakeTransaction {
    constructor() { this.listeners = new Map(); }
    on(event, callback) { this.listeners.set(event, callback); }
    async begin() {}
    async rollback() { this.listeners.get('rollback')?.(); }
  }
  class FakeRequest {
    input() { return this; }
    async query(statement) {
      if (statement === DATA_ACCESS_AUTHORITY_GROUND_READ)
        return { recordsets: [[{ byte_length: groundBytes.length,
          content_digest: createHash('sha256').update(groundBytes).digest('hex'), content_bytes: groundBytes }]] };
      if (statement === REUSE_STATEMENT) {
        const row = { reuse_key: 'reuse-1' };
        if (state.declarationGeneration !== undefined) row[DECLARATION_GENERATION_COLUMN] = state.declarationGeneration;
        return { recordsets: [[row]] };
      }
      if (statement === DEFINITIONS_STATEMENT) return { recordsets: [[{ define_id: 1 }]], recordset: [{ define_id: 1 }] };
      if (statement === REVERT_IMPERSONATION_STATEMENT) return { recordsets: [] };
      throw new Error(`UNEXPECTED_STATEMENT:${statement}`);
    }
    async batch() { return { recordsets: [[{ cookie: Buffer.from('declaration-cache-cookie') }]] }; }
  }
  const sql = { Transaction: FakeTransaction, Request: FakeRequest, VarChar: () => ({}), NVarChar: () => ({}),
    VarBinary: () => ({}), BigInt: {}, MAX: 4000 };
  const session = createResidentReadSession({ connect: async () => pool, sql,
    pinModel: async () => ({ estate_model_pk: 1, snapshot_id: state.snapshotId, projection_id: `sha256:${'2'.repeat(64)}` }),
    normalizeSql, stable, hash, digest, queryRowLimit: 1000, declarationCache: createDeclarationCache() });
  const envelope = () => session.run(async readQuery => declarationsFor(readQuery).evidence());
  return { state, envelope };
}

test('the resident session reports the declared generation joined with the pin', async () => {
  const database = residentDatabase();
  const first = await database.envelope();
  const second = await database.envelope();
  database.state.snapshotId = `sha256:${'3'.repeat(64)}`;
  const repinned = await database.envelope();
  database.state.declarationGeneration = 'declaration-generation-2';
  const regenerated = await database.envelope();
  assert.match(first.generationDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(first.generationReused, false);
  assert.equal(second.generationReused, true);
  assert.equal(second.generationDigest, first.generationDigest);
  assert.equal(repinned.generationReused, false);
  assert.equal(regenerated.generationReused, false);
  assert.notEqual(regenerated.generationDigest, repinned.generationDigest);
});

test('a reuse row without the declared column reports no generation', async () => {
  const database = residentDatabase();
  database.state.declarationGeneration = undefined;
  for (const _ of [1, 2]) {
    const evidence = await database.envelope();
    assert.equal(evidence.generationDigest, null);
    assert.equal(evidence.generationReused, null);
  }
});

// ---- Cached and uncached boots are equal (SLO-5). ----

const compileFixture = readJson('conformance/execution-graph/fixtures/graph-compilation-capability-shaped.sources.json');
const fixtureCapabilityId = sources => sources.capability?.capabilityId ?? sources.capabilityId;
const fixtureRootScenarioId = sources => sources.capability?.rootScenarioId ?? sources.rootScenarioId;
const BOOT_GROUND = {
  reads: [
    { readId: 'execution-delivery', sourceKind: 'tsql', statement: 'SELECT execution-delivery' },
    { readId: 'capability-authority', sourceKind: 'tsql', statement: 'SELECT capability-authority' },
    { readId: 'capability-closure', sourceKind: 'tsql', statement: 'SELECT capability-closure' },
    { readId: 'mechanic-definitions', sourceKind: 'tsql', statement: 'SELECT mechanic-definitions' }
  ]
};

// The declared invocation boot's ground (as canonical-graph-host-invariance
// declares it): the capability-authority read serves the fixture or the
// run-declared-graph declaration whose one operation invokes the real
// compilation port.
function bootQuery() {
  const sources = compileFixture.sources;
  const runDeclaredGraph = { rootScenarioId: fixtureRootScenarioId(sources),
    executionAuthorities: [{ owningScenarioId: fixtureRootScenarioId(sources),
      operations: [{ kind: 'invoke-port', portId: 'compile-port' }] }],
    interfaceAuthority: { portBindings: [{ portId: 'compile-port',
      platformCapabilityId: 'sda-semantic-execution-graph-compilation-port.v1', configuration: {} }] } };
  const byCapability = { [fixtureCapabilityId(sources)]: sources, 'run-declared-graph': runDeclaredGraph };
  const query = async (statement, options = {}) => {
    if (statement === 'SELECT execution-delivery') return coherent([
      [{ configuration: JSON.stringify({ capabilityId: 'run-declared-graph', requestExpression: 'request',
        resultExpression: 'result' }), provider_id: 'conformance-provider' }],
      [{ default_target: 'conformance-target' }]]);
    const declared = byCapability[options.input?.capabilityId];
    if (declared === undefined) throw new Error(`DATA_ACCESS_READ_NOT_DECLARED:${statement}`);
    if (statement === 'SELECT capability-authority')
      return coherent([[{ scenario_id: fixtureRootScenarioId(declared), graph_source: JSON.stringify(declared) }]]);
    return coherent([[]]);
  };
  primeDataAccessAuthority(query, BOOT_GROUND);
  return query;
}

async function boot(declarations) {
  const readQuery = bootQuery();
  bindDeclarations(readQuery, declarations);
  const result = await invokeDeclaredCapabilityInSession({
    request: { subject: fixtureCapabilityId(compileFixture.sources), input: {}, inputType: 'json' },
    sdaRoot: REPOSITORY_ROOT,
    credentialVault: { locatorBindings: {} },
    readQuery,
    sessionEvidence: { sessionId: 'declaration-cache' }
  });
  return { result, declarations: declarationsFor(readQuery).evidence() };
}

// Everything the caller receives except the evidence, which differs by design.
function semantic(result) {
  const copy = structuredClone(result);
  if (copy.outcome) delete copy.outcome.evidence;
  return copy;
}

test('cached and uncached boots are equal', async () => {
  const cache = createDeclarationCache();
  const generation = { declarationGeneration: 'g1', snapshotId: SNAPSHOT_ID };
  const uncached = await boot(createDeclarationCache().begin(null));
  const first = await boot(cache.begin(generation));
  const cached = await boot(cache.begin(structuredClone(generation)));
  assert.equal(cached.declarations.generationReused, true);
  assert.equal(cached.declarations.read, 0);
  assert.ok(cached.declarations.reused > 0);
  assert.equal(first.declarations.read, uncached.declarations.read);
  assert.deepEqual(semantic(first.result), semantic(uncached.result));
  assert.deepEqual(semantic(cached.result), semantic(uncached.result));
});
