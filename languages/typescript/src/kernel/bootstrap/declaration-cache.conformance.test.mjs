import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDeliveryReader } from './declared-read-port.mjs';
import { bindDeclarations, createDeclarationCache, declarationsFor } from './declaration-cache.mjs';
import { DECLARATION_GENERATION_COLUMN, declarationGeneration } from './entry.mjs';
import { invokeDeclaredCapabilityInSession } from './invocation-boot.mjs';

// The resolver's declaration cache (docs/request-declaration-generation-cache.md,
// section 5). The corpus and the cache's own rules are
// conformance/suites/declaration-cache.v1.json; what stays here is the declared
// service level's references, the resident envelope's generation source
// and cached-versus-uncached equivalence through the declared invocation boot.

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
const readJson = name => JSON.parse(fs.readFileSync(path.join(REPOSITORY_ROOT, name), 'utf8'));
const corpus = readJson('conformance/corpus/declaration-cache/vectors.v1.json');

const SNAPSHOT_ID = 'snapshot:declaration-cache';
const PROJECTION_DIGEST = `sha256:${'0'.repeat(64)}`;
const VIEW_DEFINITION_DIGEST = `sha256:${'1'.repeat(64)}`;
const coherent = recordsets => ({ recordsets, snapshotId: SNAPSHOT_ID, projectionDigest: PROJECTION_DIGEST,
  viewDefinitionDigest: VIEW_DEFINITION_DIGEST });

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

// ---- The resident envelope reports the generation from its reuse row. ----

// The provider the host binds: it answers the declared reuse read with a row
// and reports the pin its result carries.
function residentDatabase() {
  const state = { declarationGeneration: 'declaration-generation-1', snapshotId: `sha256:${'1'.repeat(64)}` };
  const cache = createDeclarationCache();
  const envelope = async () => {
    const readQuery = createDeliveryReader(async () => {
      const row = { reuse_key: 'reuse-1' };
      if (state.declarationGeneration !== undefined) row[DECLARATION_GENERATION_COLUMN] = state.declarationGeneration;
      return { recordsets: [[row]], snapshotId: state.snapshotId, projectionDigest: `sha256:${'2'.repeat(64)}`,
        viewDefinitionDigest: null };
    });
    bindDeclarations(readQuery, cache.begin(await declarationGeneration(readQuery)));
    return declarationsFor(readQuery).evidence();
  };
  return { state, envelope };
}

test('the resident envelope reports the declared generation joined with the pin', async () => {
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
  return createDeliveryReader(async request => {
    if (request.readId === 'execution-delivery') return coherent([
      [{ configuration: JSON.stringify({ capabilityId: 'run-declared-graph', requestExpression: 'request',
        resultExpression: 'result' }), provider_id: 'conformance-provider' }],
      [{ default_target: 'conformance-target' }]]);
    const declared = byCapability[request.input?.capabilityId];
    if (declared === undefined) throw new Error(`DATA_ACCESS_READ_NOT_DECLARED:${request.readId}`);
    if (request.readId === 'capability-authority')
      return coherent([[{ scenario_id: fixtureRootScenarioId(declared), graph_source: JSON.stringify(declared) }]]);
    return coherent([[]]);
  });
}

async function boot(declarations) {
  const readQuery = bootQuery();
  bindDeclarations(readQuery, declarations);
  const result = await invokeDeclaredCapabilityInSession({
    request: { subject: fixtureCapabilityId(compileFixture.sources), input: {}, inputType: 'json' },
    sdaRoot: REPOSITORY_ROOT,
    credentialVault: { locatorBindings: {} },
    readQuery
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
