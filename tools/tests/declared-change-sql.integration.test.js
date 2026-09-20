"use strict";
const test = require('node:test');
const assert = require('node:assert/strict');
const { admitFixtureKind, fixtureChange } = require('./fixtures/declared-change-authority');
const { randomUUID } = require('node:crypto');

// Opt-in: uses only uniquely named fixture objects and removes them in finally.
// No installed provider route or estate authority is changed by this test.
test('SQL Server: bound writes, restoring guards, rollback and commit', {
  skip: process.env.SFX_DECLARED_CHANGE_SQL_TESTS !== '1'
}, async t => {
  const { readKernelBootConfiguration } = await import('../../languages/typescript/src/kernel/bootstrap/runtime-configuration.mjs');
  const { sql, connectionString, createDatabaseConnectBoundary } = await import('../../languages/typescript/src/kernel/bootstrap/database-connect-boundary.mjs');
  const { createDataAccess } = await import('../../languages/typescript/src/kernel/bootstrap/data-access.mjs');
  const { withDeclaredChangeScope } = await import('../../languages/typescript/src/kernel/bootstrap/execute-declared-change.mjs');
  const config = readKernelBootConfiguration();
  const connect = createDatabaseConnectBoundary({ sql, connectionString: await connectionString(config),
    connectionName: config.connectionCredentialReference, requestTimeoutMs: 30000 });
  const observer = await connect();
  const suffix = randomUUID().replaceAll('-', '');
  const table = 'sda_change_rows_' + suffix, procedure = 'sda_change_install_' + suffix;
  const guard = 'sda_change_guard_' + suffix, disabled = 'sda_change_disabled_' + suffix;
  const authority = admitFixtureKind({ reads: [], changeOperations: [{ changeId: 'fixture', sourceKind: 'tsql', classification: 'effect',
    operation: { kind: 'procedure', name: 'dbo.' + procedure },
    parameters: [{ name: 'document', contract: 'document', binding: 'parameter', encoding: 'json' }],
    resultContract: 'result', scope: { transaction: 'required', isolation: 'serializable' },
    preconditions: [{ declaredGuardSuspension: 'guards', restoreRequired: true }] }],
    guardSuspensions: [{ guardSetId: 'guards', guards: [guard, disabled].map(trigger => ({ schema: 'dbo', table, trigger })) }],
    changeContracts: {
      document: { type: 'object', required: ['value'], properties: { value: { type: 'string' } } },
      result: { type: 'array', minItems: 1, maxItems: 1, items: { type: 'array', minItems: 1, maxItems: 1,
        items: { type: 'object', required: ['disposition'], properties: { disposition: { const: 'INSTALLED' } } } } }
    } });
  const run = (value, commit) => withDeclaredChangeScope({ connect, sql }, async transaction =>
    (await createDataAccess({ authority, sql, transaction, query: () => new sql.Request(transaction).query("SELECT N'ADMITTED' AS disposition") })).executeChange(fixtureChange(value, 'document')), { commit });
  const rows = async () => (await new sql.Request(observer).query(`SELECT document FROM dbo.[${table}];`)).recordset;
  const assertGuards = async () => {
    const states = (await new sql.Request(observer).input('guard', sql.NVarChar(128), guard)
      .input('disabled', sql.NVarChar(128), disabled)
      .query('SELECT name,is_disabled FROM sys.triggers WHERE name IN (@guard,@disabled);')).recordset;
    assert.equal(states.find(row => row.name === guard)?.is_disabled, false);
    assert.equal(states.find(row => row.name === disabled)?.is_disabled, true);
  };
  try {
    await new sql.Request(observer).query(`CREATE TABLE dbo.[${table}] (document nvarchar(max) NOT NULL);`);
    for (const trigger of [guard, disabled]) await new sql.Request(observer).batch(
      `CREATE TRIGGER dbo.[${trigger}] ON dbo.[${table}] AFTER INSERT AS THROW 51000,'fixture guard rejected write',1;`);
    await new sql.Request(observer).query(`DISABLE TRIGGER dbo.[${disabled}] ON dbo.[${table}];`);
    await new sql.Request(observer).batch(`CREATE PROCEDURE dbo.[${procedure}] @document nvarchar(max) AS
      BEGIN SET NOCOUNT ON; SET XACT_ABORT ON;
      INSERT dbo.[${table}](document) VALUES(@document);
      IF JSON_VALUE(@document,'$.value')=N'fail' THROW 51000,'fixture installer failed',1;
      IF JSON_VALUE(@document,'$.value')=N'drop-guard' DROP TRIGGER dbo.[${guard}];
      SELECT CASE WHEN JSON_VALUE(@document,'$.value')=N'bad-result' THEN N'HELD' ELSE N'INSTALLED' END AS disposition;
      END;`);
    const value = "O'Brien'; COMMIT; DROP TABLE ignored; -- 雪";
    await t.test('dry-run leaves no rows and restores original guard states', async () => {
      await run(value, false);
      assert.deepEqual(await rows(), []);
      await assertGuards();
    });
    await t.test('commit persists the exact bound JSON and restores original guard states', async () => {
      await run(value, true);
      assert.deepEqual((await rows()).map(row => JSON.parse(row.document)), [fixtureChange(value, 'document').payload]);
      await assertGuards();
    });
    for (const failure of ['fail', 'drop-guard', 'bad-result']) await t.test(failure + ' rolls back writes and guards', async () => {
      await assert.rejects(run(failure, true));
      assert.equal((await rows()).length, 1);
      await assertGuards();
    });
    await t.test('restored guard actively rejects an unscoped write', async () => {
      await assert.rejects(new sql.Request(observer).query(`INSERT dbo.[${table}](document) VALUES(N'{}');`), /fixture guard rejected write/);
      assert.equal((await rows()).length, 1);
    });
  } finally {
    try { await new sql.Request(observer).query(`DROP PROCEDURE IF EXISTS dbo.[${procedure}]; DROP TABLE IF EXISTS dbo.[${table}];`); }
    finally { await observer.close(); }
  }
});
