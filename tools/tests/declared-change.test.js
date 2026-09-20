"use strict";
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const modules = Promise.all([
  import('../../languages/typescript/src/kernel/bootstrap/data-access.mjs'),
  import('../../languages/typescript/src/kernel/bootstrap/execute-declared-change.mjs')
]);

function authority() {
  return { reads: [], changes: [{ changeId: 'install-fixture', sourceKind: 'tsql', classification: 'effect',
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
    } };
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

const parameters = { document: { contractId: 'fixture.v1', value: "O'Brien'; COMMIT; -- 雪" } };

test('bound JSON survives RPC unchanged and guards restore before commit', async () => {
  const [{ createDataAccess }, { withDeclaredChangeScope }] = await modules;
  const fixture = driver();
  await withDeclaredChangeScope(fixture, async transaction => {
    const access = await createDataAccess({ authority: authority(), sql: fixture.sql, transaction });
    const result = await access.executeChange('install-fixture', parameters);
    assert.equal(result.guardsRestored, 2);
  }, { commit: true });
  assert.deepEqual(fixture.events, ['begin', 'disable', 'execute', 'restore', 'commit', 'close']);
  assert.deepEqual(fixture.database, { writes: 1, states: [0, 1] });
  assert.equal(fixture.requests.find(request => Object.hasOwn(request.parameters, 'document')).parameters.document,
    JSON.stringify(parameters.document));
});

test('dry-run restores guards and rolls back all writes', async () => {
  const [{ createDataAccess }, { withDeclaredChangeScope }] = await modules;
  const fixture = driver();
  await withDeclaredChangeScope(fixture, async transaction =>
    (await createDataAccess({ authority: authority(), sql: fixture.sql, transaction })).executeChange('install-fixture', parameters));
  assert.deepEqual(fixture.database, { writes: 0, states: [0, 1] });
  assert.deepEqual(fixture.events, ['begin', 'disable', 'execute', 'restore', 'rollback', 'close']);
});

for (const failure of ['executeFailure', 'restoreFailure', 'invalidResult', 'changedGuard', 'missingGuard', 'abort', 'invalidScope']) {
  test(failure + ' prevents commit and rolls back', async () => {
    const [{ createDataAccess }, { withDeclaredChangeScope }] = await modules;
    const fixture = driver({ [failure]: true });
    await assert.rejects(withDeclaredChangeScope(fixture, async transaction =>
      (await createDataAccess({ authority: authority(), sql: fixture.sql, transaction })).executeChange('install-fixture', parameters), { commit: true }));
    assert.equal(fixture.events.includes('commit'), false);
    assert.equal(fixture.events.filter(event => event === 'rollback').length, 1);
    assert.deepEqual(fixture.database, { writes: 0, states: [0, 1] });
  });
}

for (const [name, mutate] of [
  ['missing restoreRequired', a => { delete a.changes[0].preconditions[0].restoreRequired; }],
  ['false restoreRequired', a => { a.changes[0].preconditions[0].restoreRequired = false; }],
  ['missing guard set', a => { a.guardSuspensions = []; }],
  ['unknown result contract', a => { a.changes[0].resultContract = 'unknown'; }],
  ['inherited property is not a contract', a => { a.changes[0].resultContract = '__proto__'; }],
  ['non-effect operation', a => { a.changes[0].classification = 'observation'; }],
  ['duplicate change', a => { a.changes.push(structuredClone(a.changes[0])); }],
  ['unbound parameter', a => { a.changes[0].parameters[0].binding = 'literal'; }],
  ['missing transaction', a => { delete a.changes[0].scope; }]
]) test(name + ' fails before effects', async () => {
  const [{ createDataAccess }] = await modules;
  const a = authority(); mutate(a);
  const access = await createDataAccess({ authority: a });
  await assert.rejects(access.executeChange('install-fixture', parameters));
});

test('unknown change, invalid input and undeclared parameters fail before effects', async () => {
  const [{ createDataAccess }] = await modules;
  const access = await createDataAccess({ authority: authority() });
  await assert.rejects(access.executeChange('unknown', parameters), /NOT_DECLARED/);
  await assert.rejects(access.executeChange('install-fixture', { document: { contractId: 'wrong' } }), /INPUT_REJECTED/);
  await assert.rejects(access.executeChange('install-fixture', { ...parameters, operation: 'evil' }), /PARAMETER_UNDECLARED/);
});

test('prepare pins authority, model and input; later changes require preparation again', async () => {
  const [, { resolveChangeInTransaction }] = await modules;
  const a = authority();
  let model = '1';
  const sql = { BigInt: 'bigint', Request: class {
    input() { return this; }
    async query() { return { recordsets: [[{ content_bytes: Buffer.from(JSON.stringify(a)) }]] }; }
  } };
  const pin = async (_, options) => {
    assert.equal(options.lockMode, 'Exclusive');
    return { estate_model_pk: model };
  };
  const request = { requestType: 'declared-change-request.v1', changeId: 'install-fixture', parameters: structuredClone(parameters) };
  const context = { transaction: {}, sql, pin, request };
  const { plan, modelId } = await resolveChangeInTransaction({ ...context, prepare: true });
  Object.assign(request, { authorityDigest: plan.authorityDigest, parametersDigest: plan.parametersDigest, modelId });
  await resolveChangeInTransaction(context);
  model = '2';
  await assert.rejects(resolveChangeInTransaction(context), /AUTHORITY_CHANGED_REPREPARE/);
  model = '1';
  request.parameters.document.value = 'changed';
  await assert.rejects(resolveChangeInTransaction(context), /PARAMETERS_CHANGED_REPREPARE/);
  request.parameters = structuredClone(parameters);
  a.changes[0].operation.name = 'fixture.other';
  await assert.rejects(resolveChangeInTransaction(context), /AUTHORITY_CHANGED_REPREPARE/);
});
