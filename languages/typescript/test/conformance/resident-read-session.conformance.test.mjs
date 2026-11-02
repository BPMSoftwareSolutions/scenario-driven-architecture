import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DATA_ACCESS_AUTHORITY_GROUND_READ } from '../../src/kernel/bootstrap/data-access.mjs';
import { digest, hash, normalizeSql, stable } from '../../src/kernel/bootstrap/database-read-session.mjs';
import {
  createResidentReadSession, REVERT_IMPERSONATION_STATEMENT
} from '../../src/kernel/bootstrap/resident-read-session.mjs';

const REUSE_STATEMENT = 'SELECT reuse_key FROM source.reuse_generation';
const DATA_STATEMENT = 'SELECT value FROM consumer.data';
const DEFINITIONS_STATEMENT = 'SELECT define_id FROM model.semantic_object_definition';
const IMPERSONATION_STATEMENT = "DECLARE @cookie varbinary(8000); EXECUTE AS USER='sidefx_reader' WITH COOKIE INTO @cookie; SET LOCK_TIMEOUT 30000; SELECT @cookie AS cookie;";

function authorityDocument() {
  return {
    $schema: 'https://schemas.scenario-driven.dev/kernel/sda-kernel-boot-data-access-authority.v1.schema.json',
    dataAccessType: 'kernel-boot-data-access-authority.v1',
    authorityId: 'sda-kernel-boot-data-access.v1',
    authorityVersion: '1.0.0',
    lifecycle: 'ADMITTED',
    family: 'resident-conformance',
    runtimeResolution: {
      authorityRef: 'kernel/semantic-authority/consumer/sda-kernel-boot-data-access.authority.v1.json',
      resolutionKind: 'declared-constant', resolverConstant: 'resident-conformance',
      resolvedBy: 'resident-conformance', base: 'resident-conformance'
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

function createFakeDatabase({ authority, reuseKey = 'generation-1', cookie = Buffer.from('resident-cookie') }) {
  const state = { reuseKey, cookie, connects: 0, events: [], pinned: 0 };
  const groundBytes = Buffer.from(JSON.stringify(authority));
  const pool = { close: async () => { state.events.push({ kind: 'pool.close' }); } };
  const connect = async () => { state.connects++; state.events.push({ kind: 'connect' }); return pool; };
  const pinModel = async () => {
    state.pinned++;
    return { estate_model_pk: 1, snapshot_id: `sha256:${'1'.repeat(64)}`, projection_id: `sha256:${'2'.repeat(64)}` };
  };
  class FakeTransaction {
    constructor() { this.listeners = new Map(); }
    on(event, callback) { this.listeners.set(event, callback); }
    async begin() { state.events.push({ kind: 'begin' }); }
    async rollback() { state.events.push({ kind: 'rollback' }); this.listeners.get('rollback')?.(); }
  }
  class FakeRequest {
    constructor(transaction) { this.transaction = transaction; this.parameters = {}; }
    input(name, type, value) { this.parameters[name] = value; return this; }
    async query(statement) {
      state.events.push({ kind: 'query', statement });
      if (statement === DATA_ACCESS_AUTHORITY_GROUND_READ) {
        return { recordsets: [[{ byte_length: groundBytes.length, content_digest: createHash('sha256').update(groundBytes).digest('hex'),
          content_bytes: groundBytes }]] };
      }
      if (statement === REUSE_STATEMENT) {
        return { recordsets: [[state.reuseKey === undefined ? {} : { reuse_key: state.reuseKey }]] };
      }
      if (statement === DEFINITIONS_STATEMENT) {
        const definitions = [{ define_id: 1 }];
        return { recordsets: [definitions], recordset: definitions };
      }
      if (statement === REVERT_IMPERSONATION_STATEMENT) return { recordsets: [] };
      if (statement === DATA_STATEMENT) return { recordsets: [[{ value: 1 }]] };
      throw new Error(`UNEXPECTED_STATEMENT:${statement}`);
    }
    async batch(statement) {
      state.events.push({ kind: 'batch', statement });
      return state.cookie === null ? { recordsets: [[{ nothing: true }]] } : { recordsets: [[{ cookie: state.cookie }]] };
    }
  }
  const sql = {
    Transaction: FakeTransaction,
    Request: FakeRequest,
    VarChar: () => ({ type: 'varchar' }),
    NVarChar: () => ({ type: 'nvarchar' }),
    VarBinary: () => ({ type: 'varbinary' }),
    BigInt: { type: 'bigint' },
    MAX: 4000
  };
  return {
    sql, connect, pinModel, state,
    count: predicate => state.events.filter(predicate).length,
    countStatement: statement => state.events.filter(event => event.statement === statement).length,
    setReuseKey: value => { state.reuseKey = value; }
  };
}

function openSession(fake) {
  return createResidentReadSession({ connect: fake.connect, sql: fake.sql, pinModel: fake.pinModel,
    normalizeSql, stable, hash, digest, queryRowLimit: 1000 });
}

test('one connection serves every envelope, the applock and pin run per envelope', async () => {
  const fake = createFakeDatabase({ authority: authorityDocument() });
  const session = openSession(fake);
  const first = await session.run(async (readQuery, evidence) => evidence);
  const second = await session.run(async (readQuery, evidence) => evidence);
  assert.equal(fake.state.connects, 1);
  assert.equal(fake.state.pinned, 2);
  assert.equal(first.connections, 1);
  assert.equal(second.connections, 0);
  assert.equal(first.pins, 1);
  assert.equal(second.pins, 1);
  assert.equal(first.readerSwitches, 1);
  await session.close();
  assert.equal(fake.count(event => event.kind === 'pool.close'), 1);
});

test('the ground authority and model-definition digest are reused while the reuse-generation is unchanged', async () => {
  const fake = createFakeDatabase({ authority: authorityDocument() });
  const session = openSession(fake);
  await session.run(async () => null);
  await session.run(async () => null);
  assert.equal(fake.countStatement(DATA_ACCESS_AUTHORITY_GROUND_READ), 1);
  assert.equal(fake.countStatement(DEFINITIONS_STATEMENT), 1);
  assert.equal(fake.countStatement(REUSE_STATEMENT), 2);
  assert.equal(fake.countStatement(IMPERSONATION_STATEMENT), 2);
  await session.close();
});

test('a changed reuse-generation re-reads the ground authority and definitions and refreshes the cache', async () => {
  const fake = createFakeDatabase({ authority: authorityDocument() });
  const session = openSession(fake);
  await session.run(async () => null);
  fake.setReuseKey('generation-2');
  await session.run(async () => null);
  assert.equal(fake.countStatement(DATA_ACCESS_AUTHORITY_GROUND_READ), 2);
  assert.equal(fake.countStatement(DEFINITIONS_STATEMENT), 2);
  assert.equal(fake.countStatement(REUSE_STATEMENT), 3);
  await session.run(async () => null);
  assert.equal(fake.countStatement(DATA_ACCESS_AUTHORITY_GROUND_READ), 2);
  assert.equal(fake.countStatement(DEFINITIONS_STATEMENT), 2);
  assert.equal(fake.countStatement(REUSE_STATEMENT), 4);
  await session.close();
});

test('REVERT WITH COOKIE is issued before the rollback on every envelope', async () => {
  const fake = createFakeDatabase({ authority: authorityDocument() });
  const session = openSession(fake);
  await session.run(async () => null);
  await session.run(async () => null);
  const reverts = fake.state.events.flatMap((event, index) => event.statement === REVERT_IMPERSONATION_STATEMENT ? [index] : []);
  const rollbacks = fake.state.events.flatMap((event, index) => event.kind === 'rollback' ? [index] : []);
  assert.equal(reverts.length, 2);
  assert.equal(rollbacks.length, 2);
  for (let index = 0; index < reverts.length; index++) assert.ok(reverts[index] < rollbacks[index]);
  await session.close();
});

test('a declared reuse-generation read without a key fails closed', async () => {
  const fake = createFakeDatabase({ authority: authorityDocument(), reuseKey: null });
  const session = openSession(fake);
  await assert.rejects(session.run(async () => null),
    error => error.code === 'DATA_ACCESS_REUSE_GENERATION_MALFORMED:reuse-generation' && error.fatal === true);
  assert.equal(fake.count(event => event.kind === 'rollback'), 1);
  await session.close();
});

test('a declared impersonation that returns no cookie fails closed with no revert and a rollback', async () => {
  const fake = createFakeDatabase({ authority: authorityDocument(), cookie: null });
  const session = openSession(fake);
  await assert.rejects(session.run(async () => null),
    error => error.code === 'SESSION_POLICY_IMPERSONATION_NOT_REVERTIBLE' && error.fatal === true);
  assert.equal(fake.countStatement(REVERT_IMPERSONATION_STATEMENT), 0);
  assert.equal(fake.count(event => event.kind === 'rollback'), 1);
  await session.close();
});

test('a deferred envelope that queries no data never connects, begins or pins', async () => {
  const fake = createFakeDatabase({ authority: authorityDocument() });
  const session = openSession(fake);
  const evidence = await session.runDeferred(async (readQuery, envelopeEvidence) => envelopeEvidence);
  assert.equal(fake.state.connects, 0);
  assert.equal(fake.count(event => event.kind === 'begin'), 0);
  assert.deepEqual(evidence, { connections: 0, pins: 0, readerSwitches: 0, queries: 0 });
  await session.close();
});

test('a deferred envelope begins the estate envelope once, at its first data query, and rolls it back', async () => {
  const fake = createFakeDatabase({ authority: authorityDocument() });
  const session = openSession(fake);
  const evidence = await session.runDeferred(async (readQuery, envelopeEvidence) => {
    assert.equal(fake.state.connects, 0);
    const first = await readQuery(DATA_STATEMENT);
    const second = await readQuery(DATA_STATEMENT);
    assert.deepEqual(first.recordsets, [[{ value: 1 }]]);
    assert.deepEqual(second.recordsets, [[{ value: 1 }]]);
    return envelopeEvidence;
  });
  assert.equal(fake.state.connects, 1);
  assert.equal(fake.count(event => event.kind === 'begin'), 1);
  assert.equal(fake.count(event => event.kind === 'rollback'), 1);
  assert.equal(fake.countStatement(REVERT_IMPERSONATION_STATEMENT), 1);
  assert.equal(evidence.connections, 1);
  assert.equal(evidence.pins, 1);
  // The envelope's evidence is the estate envelope's own: its ground and
  // reuse reads, then the two data queries.
  assert.equal(fake.countStatement(DATA_STATEMENT), 2);
  assert.equal(evidence.queries, 2 + fake.countStatement(DATA_ACCESS_AUTHORITY_GROUND_READ) + fake.countStatement(REUSE_STATEMENT));
  await session.close();
});

test('a deferred envelope whose estate cannot begin fails the query that needed it', async () => {
  const fake = createFakeDatabase({ authority: authorityDocument(), cookie: null });
  const session = openSession(fake);
  await assert.rejects(session.runDeferred(async readQuery => readQuery(DATA_STATEMENT)),
    error => error.code === 'SESSION_POLICY_IMPERSONATION_NOT_REVERTIBLE' && error.fatal === true);
  assert.equal(fake.count(event => event.kind === 'rollback'), 1);
  await session.close();
});
