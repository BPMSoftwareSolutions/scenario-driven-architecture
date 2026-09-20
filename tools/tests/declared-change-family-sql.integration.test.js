const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// Requires the estate's declared-change family authority. Each candidate uses a
// unique identity and every SQL write is rolled back; no installed row is edited.
test('SQL Server: per-kind admission and scenario fixture preflight', {
  skip: process.env.SFX_DECLARED_CHANGE_FAMILY_SQL_TESTS !== '1'
}, async t => {
  const { readKernelBootConfiguration } = await import('../../languages/typescript/src/kernel/bootstrap/runtime-configuration.mjs');
  const { sql, connectionString, createDatabaseConnectBoundary } = await import('../../languages/typescript/src/kernel/bootstrap/database-connect-boundary.mjs');
  const { runDeclaredChange } = await import('../../languages/typescript/src/kernel/bootstrap/run-declared-change.mjs');
  const { resolveChangeInTransaction, executeDeclaredChangeInTransaction, withDeclaredChangeScope } = await import('../../languages/typescript/src/kernel/bootstrap/execute-declared-change.mjs');
  const config = readKernelBootConfiguration();
  const connect = createDatabaseConnectBoundary({ sql, connectionString: await connectionString(config),
    connectionName: config.connectionCredentialReference, requestTimeoutMs: 30000 });
  const observer = await connect();
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'sda-change-family-'));
  const requestFile = path.join(directory, 'request.json');
  const template = JSON.parse(await fs.readFile(path.join(__dirname, 'fixtures/scenario-registration-change.json'), 'utf8'));
  const id = 'declared-change-test-' + randomUUID();
  const change = JSON.parse(JSON.stringify(template).replaceAll('declared-change-hello-world', id));
  let request = { requestType: 'declared-change-request.v2', change };
  const write = () => fs.writeFile(requestFile, JSON.stringify(request));
  const run = mode => runDeclaredChange({ requestFile, mode, bootConfiguration: config });
  const absent = async () => assert.equal((await new sql.Request(observer).input('id', sql.NVarChar(400), id)
    .query('SELECT COUNT(*) AS n FROM model.scenario WHERE scenario_id=@id')).recordset[0].n, 0);
  try {
    await t.test('admission prepares, dry-run and fixture preflight leave no rows', async () => {
      await write();
      const prepared = await run('prepare');
      for (const key of ['authorityDigest', 'parametersDigest', 'modelId']) request[key] = prepared[key];
      await write();
      assert.equal((await run('dry-run')).disposition, 'ROLLED_BACK');
      await absent();
      const preflight = await run('preflight');
      assert.equal(preflight.verification[0].scenarioId, id);
      assert.equal(preflight.verification[0].disposition, 'PASSED');
      await absent();
    });
    for (const [name, mutate, code] of [
      ['unadmitted kind', c => { c.changeKind = 'arbitrary-write'; }, /KIND_NOT_ADMITTED/],
      ['wrong payload contract', c => { c.payload.contractId = 'provider-binding-change.v1'; }, /CONTRACT_MISMATCH/],
      ['another capability', c => { c.payload.capabilityId = 'resolve-equity-market-price-evidence'; }, /INPUT_REJECTED/],
      ['root replacement', c => { c.payload.scenario.root = true; }, /INPUT_REJECTED/],
      ['effectful binding', c => { c.payload.portBindings[0].platformCapabilityId = 'arbitrary-sql'; }, /INPUT_REJECTED/],
      ['authority identity outside grant', c => { c.payload.scenario.eventAuthority = 'unadmitted-authority.v1'; }, /ADMISSION_HELD.*REFERENCES_OUTSIDE_GRANT/],
      ['existing authority identity', c => { c.payload.scenario.eventAuthority = 'say-hello-world.v1'; }, /ADMISSION_HELD.*IDENTITY_ALREADY_OWNED/],
      ['unrelated fixture identity', c => { c.payload.fixtures[0].fixtureId = 'owned-by-someone-else'; }, /ADMISSION_HELD.*FIXTURE_ID_OUTSIDE_GRANT/],
      ['verification against original root', c => { c.payload.fixtures[0].expected.terminalScenarioId = 'say-hello-world'; }, /INPUT_REJECTED|VERIFICATION_REQUIRED/]
    ]) await t.test(name + ' is refused before any write', async () => {
      request = { requestType: 'declared-change-request.v2', change: structuredClone(change) };
      mutate(request.change); await write();
      await assert.rejects(run('prepare'), code);
      await absent();
    });
    await t.test('caller cannot replace the declared verification route', async () => {
      await assert.rejects(runDeclaredChange({ requestFile, mode: 'preflight', bootConfiguration: config,
        capabilityId: 'say-hello-world', inputFile: 'unrelated.json' }), /OVERRIDE_REJECTED/);
      await absent();
    });
    await t.test('an admitted registration cannot be reused to revise its scenario', async () => {
      await withDeclaredChangeScope({ connect, sql }, async transaction => {
        const candidate = { requestType: 'declared-change-request.v2', change: structuredClone(change) };
        const { plan, modelId } = await resolveChangeInTransaction({ transaction, sql, request: candidate, prepare: true });
        Object.assign(candidate, { authorityDigest: plan.authorityDigest, parametersDigest: plan.parametersDigest, modelId });
        await executeDeclaredChangeInTransaction({ transaction, sql, request: candidate });
        candidate.change.payload.scenario.name = 'An unadmitted revision';
        await assert.rejects(resolveChangeInTransaction({ transaction, sql, request: candidate, prepare: true }), /ADMISSION_HELD.*REVISION_NOT_ADMITTED/);
      });
      await absent();
    });
  } finally {
    await observer.close();
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(directory).startsWith('sda-change-family-'));
    await fs.rm(directory, { recursive: true, force: true });
  }
});
