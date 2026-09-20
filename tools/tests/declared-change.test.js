"use strict";
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const { admitFixtureKind, fixtureChange, admissionQuery } = require('./fixtures/declared-change-authority');

const modules = Promise.all([
  import('../../languages/typescript/src/kernel/bootstrap/data-access.mjs'),
  import('../../languages/typescript/src/kernel/bootstrap/execute-declared-change.mjs')
]);

function authority() {
  return admitFixtureKind({ reads: [], changeOperations: [{ changeId: 'install-fixture', sourceKind: 'tsql', classification: 'effect',
    operation: { kind: 'procedure', name: 'fixture.install' },
    parameters: [{ name: 'document', contract: 'fixture.v1', binding: 'parameter', encoding: 'json' }],
    resultContract: 'installed.v1', scope: { transaction: 'required', isolation: 'serializable' },
    preconditions: [{ declaredGuardSuspension: 'fixture-guards', restoreRequired: true }] }],
    guardSuspensions: [{ guardSetId: 'fixture-guards', guards: [
      { schema: 'fixture', table: 'rows', trigger: 'guard' },
      { schema: 'fixture', table: 'rows', trigger: 'already_disabled' }
    ] }],
    changeContracts: {
      'fixture.v1': { type: 'object', required: ['contractId', 'value'], additionalProperties: false,
        properties: { contractId: { const: 'fixture.v1' }, value: { type: 'string' } } },
      'installed.v1': { type: 'array', minItems: 1, maxItems: 1, items: { type: 'array', minItems: 1, maxItems: 1,
        items: { type: 'object', required: ['disposition'], additionalProperties: false,
          properties: { disposition: { const: 'INSTALLED' } } } } }
    } });
}

function driver({ executeFailure, restoreFailure, invalidResult, changedGuard, missingGuard, abort, invalidScope } = {}) {
  const events = [], requests = [], database = { writes: 0, states: [0, 1] };
  let transaction;
  class Transaction extends EventEmitter {
    constructor() { super(); transaction = this; }
    async begin(level) { assert.equal(level, 'serializable'); this.initial = structuredClone(database); events.push('begin'); }
    async commit() { events.push('commit'); }
    async rollback() { Object.assign(database, this.initial); events.push('rollback'); this.emit('rollback'); }
  }
  class Request {
    constructor(tx) { assert.equal(tx, transaction); this.parameters = {}; requests.push(this); }
    input(name, type, value) { this.parameters[name] = value; return this; }
    async query(statement) {
      if (statement.includes('@@TRANCOUNT')) return { recordset: [{ transaction_count: 1, transaction_state: 1,
        isolation_level: invalidScope ? 'read-committed' : 'serializable' }] };
      if (statement.includes('sys.triggers')) {
        const index = this.parameters.trigger === 'guard' ? 0 : 1;
        return { recordset: missingGuard ? [] : [{ object_id: index + 1, parent_id: 9, is_disabled: database.states[index],
          definition_digest: changedGuard && database.writes ? 'changed' : 'original' }] };
      }
      if (statement.startsWith('DISABLE TRIGGER')) { database.states[0] = 1; events.push('disable'); return {}; }
      if (statement.startsWith('ENABLE TRIGGER')) {
        if (restoreFailure) throw new Error('restore failed');
        database.states[0] = 0; events.push('restore'); return {};
      }
      throw new Error('Unexpected query: ' + statement);
    }
    async execute(name) {
      assert.equal(name, '[fixture].[install]');
      assert.deepEqual(database.states, [1, 1]);
      events.push('execute'); database.writes++;
      if (abort) { await transaction.rollback(); throw new Error('transaction aborted'); }
      if (executeFailure) throw new Error('installer failed');
      return { returnValue: 0, recordsets: [[{ disposition: invalidResult ? 'HELD' : 'INSTALLED' }]] };
    }
  }
  const sql = { Request, Transaction, MAX: -1, NVarChar: value => value, ISOLATION_LEVEL: { SERIALIZABLE: 'serializable' } };
  return { sql, database, events, requests, connect: async () => ({ close: async () => { events.push('close'); } }) };
}

const change = fixtureChange("O'Brien'; COMMIT; -- 雪");

test('bound JSON survives RPC unchanged and guards restore before commit', async () => {
  const [{ createDataAccess }, { withDeclaredChangeScope }] = await modules;
  const fixture = driver();
  await withDeclaredChangeScope(fixture, async transaction => {
    const access = await createDataAccess({ authority: authority(), sql: fixture.sql, transaction, query: admissionQuery });
    const result = await access.executeChange(change);
    assert.equal(result.guardsRestored, 2);
  }, { commit: true });
  assert.deepEqual(fixture.events, ['begin', 'disable', 'execute', 'restore', 'commit', 'close']);
  assert.deepEqual(fixture.database, { writes: 1, states: [0, 1] });
  assert.equal(fixture.requests.find(request => Object.hasOwn(request.parameters, 'document')).parameters.document,
    JSON.stringify(change.payload));
});

test('dry-run restores guards and rolls back all writes', async () => {
  const [{ createDataAccess }, { withDeclaredChangeScope }] = await modules;
  const fixture = driver();
  await withDeclaredChangeScope(fixture, async transaction =>
    (await createDataAccess({ authority: authority(), sql: fixture.sql, transaction, query: admissionQuery })).executeChange(change));
  assert.deepEqual(fixture.database, { writes: 0, states: [0, 1] });
  assert.deepEqual(fixture.events, ['begin', 'disable', 'execute', 'restore', 'rollback', 'close']);
});

for (const failure of ['executeFailure', 'restoreFailure', 'invalidResult', 'changedGuard', 'missingGuard', 'abort', 'invalidScope']) {
  test(failure + ' prevents commit and rolls back', async () => {
    const [{ createDataAccess }, { withDeclaredChangeScope }] = await modules;
    const fixture = driver({ [failure]: true });
    await assert.rejects(withDeclaredChangeScope(fixture, async transaction =>
      (await createDataAccess({ authority: authority(), sql: fixture.sql, transaction, query: admissionQuery })).executeChange(change), { commit: true }));
    assert.equal(fixture.events.includes('commit'), false);
    assert.equal(fixture.events.filter(event => event === 'rollback').length, 1);
    assert.deepEqual(fixture.database, { writes: 0, states: [0, 1] });
  });
}

for (const [name, mutate] of [
  ['missing restoreRequired', a => { delete a.changeOperations[0].preconditions[0].restoreRequired; }],
  ['false restoreRequired', a => { a.changeOperations[0].preconditions[0].restoreRequired = false; }],
  ['missing guard set', a => { a.guardSuspensions = []; }],
  ['unknown result contract', a => { a.changeOperations[0].resultContract = 'unknown'; }],
  ['inherited property is not a contract', a => { a.changeOperations[0].resultContract = '__proto__'; }],
  ['non-effect operation', a => { a.changeOperations[0].classification = 'observation'; }],
  ['duplicate change', a => { a.changeOperations.push(structuredClone(a.changeOperations[0])); }],
  ['unbound parameter', a => { a.changeOperations[0].parameters[0].binding = 'literal'; }],
  ['missing transaction', a => { delete a.changeOperations[0].scope; }]
]) test(name + ' fails before effects', async () => {
  const [{ createDataAccess }] = await modules;
  const a = authority(); mutate(a);
  const access = await createDataAccess({ authority: a });
  await assert.rejects(access.executeChange(change));
});

test('unknown change, invalid input and undeclared parameters fail before effects', async () => {
  const [{ createDataAccess }] = await modules;
  const access = await createDataAccess({ authority: authority() });
  await assert.rejects(access.executeChange({ ...change, changeKind: 'unknown' }), /KIND_NOT_ADMITTED/);
  await assert.rejects(access.executeChange({ ...change, payload: { contractId: 'wrong' } }), /CONTRACT_MISMATCH/);
  await assert.rejects(access.executeChange({ ...change, operation: 'evil' }), /ENVELOPE_INVALID/);
});

test('prepare pins authority, model and input; later changes require preparation again', async () => {
  const [, { resolveChangeInTransaction }] = await modules;
  const a = authority();
  let model = '1';
  const sql = { BigInt: 'bigint', NVarChar: x => x, MAX: -1, Request: class {
    input() { return this; }
    async query(statement) { return statement === 'SELECT admission' ? admissionQuery() : { recordsets: [[{ content_bytes: Buffer.from(JSON.stringify(a)) }]] }; }
  } };
  const pin = async (_, options) => {
    assert.equal(options.lockMode, 'Exclusive');
    return { estate_model_pk: model };
  };
  const request = { requestType: 'declared-change-request.v2', change: structuredClone(change) };
  const context = { transaction: {}, sql, pin, request };
  const { plan, modelId } = await resolveChangeInTransaction({ ...context, prepare: true });
  Object.assign(request, { authorityDigest: plan.authorityDigest, parametersDigest: plan.parametersDigest, modelId });
  await resolveChangeInTransaction(context);
  model = '2';
  await assert.rejects(resolveChangeInTransaction(context), /AUTHORITY_CHANGED_REPREPARE/);
  model = '1';
  request.change.payload.value = 'changed';
  await assert.rejects(resolveChangeInTransaction(context), /PARAMETERS_CHANGED_REPREPARE/);
  request.change = structuredClone(change);
  a.sessionPolicy = { changed: true };
  await assert.rejects(resolveChangeInTransaction(context), /AUTHORITY_CHANGED_REPREPARE/);
});

for (const [name, mutate, code] of [
  ['unadmitted kind', a => { a.changeKinds = []; }, /KIND_NOT_ADMITTED/],
  ['duplicate kind', a => { a.changeKinds.push(structuredClone(a.changeKinds[0])); }, /KIND_NOT_ADMITTED/],
  ['absent policy', a => { a.changeAdmissions = []; }, /ADMISSION_REQUIRED/],
  ['unnamed policy', a => { delete a.changeKinds[0].admissionId; delete a.changeAdmissions[0].admissionId; }, /ADMISSION_REQUIRED/],
  ['held policy', a => { a.changeAdmissions[0].lifecycle = 'HELD'; }, /CONTRACT_MISMATCH/],
  ['another kind policy', a => { a.changeAdmissions[0].changeKind = 'other'; }, /CONTRACT_MISMATCH/],
  ['ungranted procedure', a => { a.changeOperations[0].operation.name = 'fixture.other'; }, /INSTALL_NOT_GRANTED/],
  ['ungranted installer', a => { a.changeKinds[0].install.changeId = 'other'; }, /INSTALL_NOT_GRANTED/],
  ['retired catalogue', a => { a.changes = a.changeOperations; delete a.changeOperations; }, /NOT_DECLARED/],
  ['ungranted guard scope', a => { a.changeAdmissions[0].privileges.suspendGuardSets = []; }, /GUARD_NOT_GRANTED/],
  ['arbitrary privilege', a => { a.changeAdmissions[0].privileges.sql = '*'; }, /PRIVILEGES_REQUIRED/],
  ['effectful admission', a => { a.reads[0].classification = 'effect'; }, /ADMISSION_READ_REQUIRED/],
  ['absent verification', a => { delete a.changeKinds[0].verification; }, /VERIFICATION_REQUIRED/],
  ['undeclared verification command', a => { a.changeKinds[0].verification.command = 'shell'; }, /VERIFICATION_REQUIRED/],
  ['policy rejects payload', a => { a.changeContracts['restricted'] = { type: 'object', properties: { value: { const: 'permitted' } } };
    a.changeAdmissions[0].payloadAdmissionContract = 'restricted'; }, /INPUT_REJECTED/]
]) test(name + ' is rejected before even the admission read', async () => {
  const [{ createDataAccess }] = await modules;
  const a = authority(); mutate(a);
  let reads = 0;
  const access = await createDataAccess({ authority: a, query: async () => { reads++; return admissionQuery(); } });
  await assert.rejects(access.executeChange(change), code);
  assert.equal(reads, 0);
});

for (const recordsets of [[[{ disposition: 'HELD' }]], [], [[]], [[{ disposition: 'ADMITTED' }, { disposition: 'ADMITTED' }]]]) {
  test('admission must explicitly return exactly one ADMITTED row: ' + JSON.stringify(recordsets), async () => {
    const [{ createDataAccess }, { withDeclaredChangeScope }] = await modules;
    const fixture = driver(), a = authority();
    // A permissive declared result schema still cannot grant HELD/empty results.
    a.changeContracts.admission = {};
    await assert.rejects(withDeclaredChangeScope(fixture, async transaction =>
      (await createDataAccess({ authority: a, sql: fixture.sql, transaction, query: async () => ({ recordsets }) })).executeChange(change),
    { commit: true }), /ADMISSION_HELD/);
    assert.deepEqual(fixture.events, ['begin', 'rollback', 'close']);
  });
}

test('old transport and request-supplied installer cannot bypass kind admission', async () => {
  const [, { resolveChangeInTransaction }] = await modules;
  for (const request of [{ requestType: 'declared-change-request.v1', changeId: 'install-fixture', parameters: {} },
    { requestType: 'declared-change-request.v2', change, changeId: 'install-fixture' }]) {
    await assert.rejects(resolveChangeInTransaction({ request, pin: () => { throw new Error('pin should not run'); } }), /REQUEST_INVALID/);
  }
});

test('a second admitted kind uses the same executor and remains pinned by its discriminator', async () => {
  const [{ createDataAccess }, { withDeclaredChangeScope }] = await modules;
  const a = authority();
  a.changeKinds.push({ ...structuredClone(a.changeKinds[0]), changeKind: 'another-fixture', admissionId: 'another-policy' });
  a.changeAdmissions.push({ ...structuredClone(a.changeAdmissions[0]), changeKind: 'another-fixture', admissionId: 'another-policy' });
  const access = await createDataAccess({ authority: a });
  const second = { ...change, changeKind: 'another-fixture' };
  assert.notEqual(access.prepareChange(change).parametersDigest, access.prepareChange(second).parametersDigest);
  const fixture = driver();
  await withDeclaredChangeScope(fixture, async transaction => {
    const result = await (await createDataAccess({ authority: a, sql: fixture.sql, transaction, query: admissionQuery })).executeChange(second);
    assert.equal(result.changeKind, second.changeKind);
  }, { commit: true });
  assert.deepEqual(fixture.events, ['begin', 'disable', 'execute', 'restore', 'commit', 'close']);
});
