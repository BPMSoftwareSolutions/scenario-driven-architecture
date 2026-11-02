import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { executeResidentEnvelope } from '../../src/kernel/bootstrap/entry.mjs';
import { DATA_ACCESS_AUTHORITY_GROUND_READ } from '../../src/kernel/bootstrap/data-access.mjs';
import { digest, hash, normalizeSql, stable } from '../../src/kernel/bootstrap/database-read-session.mjs';
import { createResidentReadSession } from '../../src/kernel/bootstrap/resident-read-session.mjs';
import { readRuntimeConfiguration } from '../../src/kernel/bootstrap/runtime-configuration.mjs';
import {
  admitHostAuthorityBundle, createHostAuthorityRecorder, hostAuthorityDigest
} from '../../src/kernel/bootstrap/host-authority-bundle.mjs';

// A host's own authority as a pinned bundle (ADR-0020): a recorded bundle
// serves the same delivery with no estate envelope begun, names itself and
// every document it used, refuses a read it does not hold, leaves deliveries it
// does not serve on the estate, and refuses admission with a named code. The
// estate is a stub query runner; no database is reached.

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const readJson = name => JSON.parse(fs.readFileSync(path.join(REPOSITORY_ROOT, name), 'utf8'));
const FIXTURE = readJson('conformance/execution-graph/fixtures/graph-compilation.sources.json').sources;
const CAPABILITY_ID = FIXTURE.capability?.capabilityId ?? FIXTURE.capabilityId;
const ROOT_SCENARIO_ID = FIXTURE.capability?.rootScenarioId ?? FIXTURE.rootScenarioId;
const RUN_DECLARED_GRAPH_ID = 'run-declared-graph';
const PIN = { snapshotId: 'snapshot:host-authority-bundle', projectionDigest: `sha256:${'0'.repeat(64)}`,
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

// The estate the recording reads: every declared read the compile delivery makes.
function estateQuery() {
  return async (statement, options = {}) => {
    const input = options.input;
    if (statement === DATA_ACCESS_AUTHORITY_GROUND_READ) return { recordsets: [[{ content_bytes: content(GROUND) }]] };
    if (statement === 'SELECT provider-authority')
      return { ...PIN, recordsets: [[{ content_bytes: content(PROVIDER_AUTHORITIES[input.authorityId]) }]] };
    if (statement === 'SELECT execution-delivery')
      return { ...PIN, recordsets: [[{ configuration: JSON.stringify({ capabilityId: RUN_DECLARED_GRAPH_ID,
        requestExpression: 'request', resultExpression: 'result' }), provider_id: 'conformance-provider' }],
      [{ default_target: 'conformance-target' }]] };
    const sources = graphSources[input?.capabilityId];
    if (sources === undefined) throw new Error('CAPABILITY_NOT_FOUND');
    if (statement === 'SELECT capability-authority')
      return { ...PIN, recordsets: [[{ scenario_id: sources.rootScenarioId ?? sources.capability?.rootScenarioId,
        graph_source: JSON.stringify(sources) }]] };
    return { ...PIN, recordsets: [[]] };
  };
}

function estateSession() {
  const session = { runs: 0 };
  session.run = async invoke => { session.runs++; return invoke(estateQuery(), { connections: 0, pins: 1, readerSwitches: 1, queries: 0 }); };
  session.runDeferred = session.run;
  return session;
}

// A resident session whose estate can never be reached: a served delivery that
// begins no estate envelope never attempts the connection.
function unreachableSession() {
  const state = { connects: 0 };
  const session = createResidentReadSession({ connect: async () => { state.connects++; throw new Error('ESTATE_UNREACHABLE'); },
    sql: {}, pinModel: async () => ({}), normalizeSql, stable, hash, digest, queryRowLimit: 1000 });
  return { session, state };
}

const envelope = subject => ({ deliveryType: 'sfx-command-delivery.v1', operation: 'capability compile',
  request: { object: 'capability', verb: 'compile', subject } });

const deliver = (subject, session, hosting = {}) => executeResidentEnvelope(envelope(subject),
  { session, processEvidence: { spawnDeclared: undefined }, setupTime: 0,
    outputContext: { json: false, envelope: true, developerEvidence: true, displayExplicit: false, compactOutput: true },
    ...hosting });

function temporaryDirectory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sda-host-authority-'));
}

// The host's side of recording: the last recorded delivery carries the whole
// bundle in its evidence, and the host writes every file and pins the digest.
async function record(directory, serves, subjects) {
  const recorder = createHostAuthorityRecorder({ bundleId: 'conformance-host-authority', serves });
  const results = [];
  for (const subject of subjects) results.push(await deliver(subject, estateSession(), { hostRecorder: recorder }));
  const recording = results.at(-1).outcome.evidence.hostAuthorityRecording;
  for (const file of recording.files) {
    const bytes = Buffer.from(file.base64, 'base64');
    assert.equal(hostAuthorityDigest(bytes), file.digest);
    fs.mkdirSync(path.dirname(path.join(directory, file.path)), { recursive: true });
    fs.writeFileSync(path.join(directory, file.path), bytes);
  }
  const pinned = recording.manifestDigest;
  assert.equal(hostAuthorityDigest(fs.readFileSync(path.join(directory, 'manifest.json'))), pinned);
  return { pinned, results };
}

const withoutEvidence = result => {
  const outcome = structuredClone(result.outcome);
  delete outcome.evidence;
  return outcome;
};

test('a recorded bundle serves the same delivery with no estate envelope', async () => {
  const directory = temporaryDirectory();
  try {
    const { pinned, results } = await record(directory, [CAPABILITY_ID], [CAPABILITY_ID]);
    assert.equal(results[0].disposition, 'terminated');
    const bundle = admitHostAuthorityBundle(path.join(directory, 'manifest.json'), pinned);
    const { session, state } = unreachableSession();

    const served = await deliver(CAPABILITY_ID, session, { hostAuthority: bundle });

    assert.equal(state.connects, 0);
    assert.equal(served.disposition, 'terminated');
    assert.deepEqual(withoutEvidence(served), withoutEvidence(results[0]));
    const hosted = served.outcome.evidence.hostAuthority;
    assert.equal(hosted.bundleId, 'conformance-host-authority');
    assert.equal(hosted.bundleDigest, pinned);
    const held = new Set(JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8')).documents.map(item => item.digest));
    assert.ok(hosted.resolutions.length > 0);
    for (const resolution of hosted.resolutions) assert.ok(held.has(resolution.digest), resolution.read);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('a delivery the bundle does not serve resolves from the estate', async () => {
  const directory = temporaryDirectory();
  try {
    const { pinned } = await record(directory, [CAPABILITY_ID], [CAPABILITY_ID]);
    const bundle = admitHostAuthorityBundle(path.join(directory, 'manifest.json'), pinned);
    const { session, state } = unreachableSession();

    await assert.rejects(deliver(RUN_DECLARED_GRAPH_ID, session, { hostAuthority: bundle }),
      error => error.fatal === true && /ESTATE_UNREACHABLE/.test(error.message));
    assert.equal(state.connects, 1);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('a served read the bundle does not hold is refused without the estate', async () => {
  const directory = temporaryDirectory();
  try {
    // Both subjects are served, but only one was delivered while recording.
    const { pinned } = await record(directory, [CAPABILITY_ID, RUN_DECLARED_GRAPH_ID], [CAPABILITY_ID]);
    const bundle = admitHostAuthorityBundle(path.join(directory, 'manifest.json'), pinned);
    const { session, state } = unreachableSession();

    await assert.rejects(deliver(RUN_DECLARED_GRAPH_ID, session, { hostAuthority: bundle }),
      error => error.message.startsWith('HOST_AUTHORITY_READ_NOT_DECLARED:'));
    assert.equal(state.connects, 0);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('admission refuses with a named code', async () => {
  const directory = temporaryDirectory();
  try {
    const { pinned } = await record(directory, [CAPABILITY_ID], [CAPABILITY_ID]);
    const manifestPath = path.join(directory, 'manifest.json');
    const refusal = (file, digestValue) => {
      try { admitHostAuthorityBundle(file, digestValue); }
      catch (error) { assert.equal(error.exitCode, 4); return error.code; }
      assert.fail('admitted');
    };
    const pinnedCopy = (manifest, name) => {
      const bytes = Buffer.from(JSON.stringify(manifest), 'utf8');
      fs.writeFileSync(path.join(directory, name), bytes);
      return refusal(path.join(directory, name), hostAuthorityDigest(bytes));
    };
    assert.equal(refusal(path.join(directory, 'absent.json'), pinned), 'HOST_AUTHORITY_NOT_FOUND');
    assert.equal(refusal(manifestPath, `sha256:${'0'.repeat(64)}`), 'HOST_AUTHORITY_DIGEST_MISMATCH');
    const original = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const escaping = structuredClone(original);
    escaping.documents[0].path = '../outside.json';
    assert.equal(pinnedCopy(escaping, 'escaping.json'), 'HOST_AUTHORITY_MALFORMED');
    const mistyped = structuredClone(original);
    mistyped.bundleType = 'host-authority-bundle.v0';
    assert.equal(pinnedCopy(mistyped, 'mistyped.json'), 'HOST_AUTHORITY_MALFORMED');
    const duplicated = structuredClone(original);
    duplicated.documents.push(structuredClone(duplicated.documents[0]));
    assert.equal(pinnedCopy(duplicated, 'duplicated.json'), 'HOST_AUTHORITY_MALFORMED');
    fs.appendFileSync(path.join(directory, original.documents[0].path), ' ');
    assert.equal(refusal(manifestPath, pinned), 'HOST_AUTHORITY_DOCUMENT_DIGEST_MISMATCH');
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('a recording that is empty or incoherent produces no bundle', () => {
  const empty = createHostAuthorityRecorder({ bundleId: 'conformance-host-authority', serves: ['a'] });
  assert.throws(() => empty.snapshot(), error => error.code === 'HOST_AUTHORITY_RECORDING_EMPTY');
  const incoherent = createHostAuthorityRecorder({ bundleId: 'conformance-host-authority', serves: ['a'] });
  incoherent.recordAuthority({ reads: [] });
  incoherent.record('capability-authority', { capabilityId: 'a' }, { recordsets: [] });
  incoherent.record('capability-authority', { capabilityId: 'a' }, { recordsets: [[]] });
  assert.throws(() => incoherent.snapshot(), error => error.code === 'HOST_AUTHORITY_RECORDING_INCOHERENT');
  const result = { disposition: 'terminated', outcome: { evidence: {} } };
  incoherent.attachTo(result);
  assert.equal(result.outcome.evidence.hostAuthorityRecording.refused, 'HOST_AUTHORITY_RECORDING_INCOHERENT');
  assert.equal(result.outcome.evidence.hostAuthorityRecording.files, undefined);
});

test('the runtime configuration declares a bundle to serve or to record', async () => {
  const directory = temporaryDirectory();
  try {
    const read = async hostAuthority => {
      const file = path.join(directory, 'runtime.json');
      fs.writeFileSync(file, JSON.stringify({ configurationType: 'sfx-database-memory-runtime.v1',
        ...(hostAuthority === undefined ? {} : { hostAuthority }) }));
      return readRuntimeConfiguration(file);
    };
    assert.equal((await read(undefined)).hostAuthority, undefined);
    assert.deepEqual((await read({ path: 'bundle/manifest.json', digest: `sha256:${'a'.repeat(64)}` })).hostAuthority,
      { manifestPath: path.join(directory, 'bundle', 'manifest.json'), manifestDigest: `sha256:${'a'.repeat(64)}` });
    assert.deepEqual((await read({ record: { bundleId: 'host', serves: ['capability-a'] } })).hostAuthority,
      { bundleId: 'host', serves: ['capability-a'] });
    for (const refused of [{ path: 'bundle/manifest.json' },
      { path: 'bundle/manifest.json', digest: 'sha256:x', serves: ['a'] },
      { record: 'bundle' }, { record: { bundleId: 'host' } }, { record: { bundleId: 'host', serves: [] } },
      { record: { bundleId: 'host', serves: [1] } }, { record: { bundleId: 'host', serves: ['a'], directory: 'x' } },
      { record: { bundleId: 'host', serves: ['a'] }, path: 'x' }, []])
      await assert.rejects(read(refused), error => error.message === 'RUNTIME_CONFIGURATION_REJECTED', JSON.stringify(refused));
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('the shared vectors hold', () => {
  const corpus = path.join(REPOSITORY_ROOT, 'conformance', 'corpus', 'host-authority-bundle');
  const vectors = JSON.parse(fs.readFileSync(path.join(corpus, 'vectors.v1.json'), 'utf8'));
  for (const vector of vectors.admission) {
    let outcome;
    try {
      admitHostAuthorityBundle(path.join(corpus, vector.manifest), vector.digest);
      outcome = 'ADMITTED';
    } catch (error) { outcome = error.code; }
    assert.equal(outcome, vector.expect, vector.vectorId);
  }
  const bundle = admitHostAuthorityBundle(path.join(corpus, vectors.admittedBundle.manifest), vectors.admittedBundle.digest);
  assert.equal(bundle.bundleId, vectors.admittedBundle.bundleId);
  for (const vector of vectors.resolution)
    assert.equal(bundle.find(vector.read, vector.input)?.digest ?? 'HOST_AUTHORITY_READ_NOT_DECLARED', vector.expect, vector.vectorId);
  for (const vector of vectors.serves) assert.equal(bundle.servesEnvelope(vector.envelope), vector.expect, vector.vectorId);
});
