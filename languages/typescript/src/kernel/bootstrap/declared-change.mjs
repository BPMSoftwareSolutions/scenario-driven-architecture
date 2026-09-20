import { createHash } from 'node:crypto';
import Ajv from 'ajv';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.length > 0;
const identifier = value => text(value) && value.length <= 128 && !value.includes('\0');
const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']'
  : object(value) ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}'
    : JSON.stringify(value);
export const changeAuthorityDigest = authority => 'sha256:' + createHash('sha256').update(canonical(authority)).digest('hex');

function fail(code, detail) { throw new Error(code + (detail === undefined ? '' : ':' + detail)); }
function contractValidator(authority, contractId) {
  if (!object(authority.changeContracts) || !Object.hasOwn(authority.changeContracts, contractId))
    fail('DECLARED_CHANGE_CONTRACT_NOT_DECLARED', contractId);
  const schema = authority.changeContracts?.[contractId];
  if (!text(contractId) || !object(schema)) fail('DECLARED_CHANGE_CONTRACT_NOT_DECLARED', contractId);
  return new Ajv({ strict: true, allErrors: true }).compile(schema);
}

// Admission is completed before any guard is suspended. The pilot vocabulary is
// deliberately bounded: JSON parameters, a named procedure, one serializable
// transaction, explicit DML trigger identities, and a result recordset contract.
export function prepareDeclaredChange(authority, changeId, parameters) {
  if (!Array.isArray(authority.changes)) fail('DECLARED_CHANGE_NOT_DECLARED', changeId);
  const matches = authority.changes.filter(entry => entry.changeId === changeId);
  if (matches.length !== 1) fail(matches.length ? 'DECLARED_CHANGE_ID_DUPLICATED' : 'DECLARED_CHANGE_NOT_DECLARED', changeId);
  const entry = structuredClone(matches[0]);
  if (entry.classification !== 'effect') fail('DECLARED_CHANGE_EFFECT_REQUIRED', changeId);
  if (entry.sourceKind !== 'tsql') fail('DECLARED_CHANGE_SOURCE_NOT_SUPPORTED', entry.sourceKind);
  if (entry.scope?.transaction !== 'required' || entry.scope?.isolation !== 'serializable') fail('DECLARED_CHANGE_SCOPE_REQUIRED', changeId);
  if (entry.operation?.kind !== 'procedure' || !text(entry.operation.name)
    || entry.operation.name.split('.').length !== 2 || !entry.operation.name.split('.').every(identifier))
    fail('DECLARED_CHANGE_PROCEDURE_REQUIRED', changeId);
  if (!object(parameters) || !Array.isArray(entry.parameters) || entry.parameters.length === 0)
    fail('DECLARED_CHANGE_PARAMETERS_REQUIRED', changeId);
  const names = new Set();
  for (const parameter of entry.parameters) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(parameter.name ?? '') || names.has(parameter.name)
      || parameter.binding !== 'parameter' || parameter.encoding !== 'json') fail('DECLARED_CHANGE_PARAMETER_INVALID', changeId);
    names.add(parameter.name);
    if (!Object.hasOwn(parameters, parameter.name) || !contractValidator(authority, parameter.contract)(parameters[parameter.name]))
      fail('DECLARED_CHANGE_INPUT_REJECTED', parameter.name);
  }
  if (Object.keys(parameters).some(name => !names.has(name))) fail('DECLARED_CHANGE_PARAMETER_UNDECLARED', changeId);
  if (!Array.isArray(entry.preconditions)) fail('DECLARED_CHANGE_PRECONDITIONS_REQUIRED', changeId);
  const guards = [], guardNames = new Set();
  for (const condition of entry.preconditions) {
    if (!text(condition.declaredGuardSuspension) || condition.restoreRequired !== true)
      fail('DECLARED_CHANGE_GUARD_RESTORE_REQUIRED', changeId);
    const sets = (authority.guardSuspensions ?? []).filter(set => set.guardSetId === condition.declaredGuardSuspension);
    if (sets.length !== 1 || !Array.isArray(sets[0].guards)) fail('DECLARED_CHANGE_GUARD_SET_NOT_DECLARED', condition.declaredGuardSuspension);
    for (const guard of sets[0].guards) {
      if (![guard.schema, guard.table, guard.trigger].every(identifier)) fail('DECLARED_CHANGE_GUARD_INVALID', condition.declaredGuardSuspension);
      const key = JSON.stringify([guard.schema, guard.table, guard.trigger]);
      if (guardNames.has(key)) fail('DECLARED_CHANGE_GUARD_DUPLICATED', key);
      guardNames.add(key);
      guards.push(structuredClone(guard));
    }
  }
  const validateResult = contractValidator(authority, entry.resultContract);
  return { entry, parameters: structuredClone(parameters), guards, validateResult,
    authorityDigest: changeAuthorityDigest(authority), parametersDigest: changeAuthorityDigest(parameters) };
}

const quote = value => '[' + value.replaceAll(']', ']]') + ']';
const qualified = (schema, name) => quote(schema) + '.' + quote(name);

async function assertScope(sql, transaction) {
  const result = await new sql.Request(transaction).query(`SELECT @@TRANCOUNT AS transaction_count, XACT_STATE() AS transaction_state,
    transaction_isolation_level AS isolation_level FROM sys.dm_exec_sessions WHERE session_id=@@SPID;`);
  const state = result.recordset?.[0];
  if (state?.transaction_count !== 1 || state?.transaction_state !== 1
    || state?.isolation_level !== sql.ISOLATION_LEVEL.SERIALIZABLE) fail('DECLARED_CHANGE_TRANSACTION_REQUIRED');
}

async function observeGuard(sql, transaction, guard) {
  const result = await new sql.Request(transaction)
    .input('schema', sql.NVarChar(128), guard.schema)
    .input('table', sql.NVarChar(128), guard.table)
    .input('trigger', sql.NVarChar(128), guard.trigger)
    .query(`SELECT t.object_id, t.parent_id, t.is_disabled,
      CONVERT(varchar(64), HASHBYTES('SHA2_256', m.definition), 2) AS definition_digest
      FROM sys.triggers t JOIN sys.tables p ON p.object_id=t.parent_id
      JOIN sys.schemas s ON s.schema_id=p.schema_id
      JOIN sys.sql_modules m ON m.object_id=t.object_id
      WHERE s.name=@schema AND p.name=@table AND t.name=@trigger;`);
  if (result.recordset?.length !== 1 || !result.recordset[0].definition_digest)
    fail('DECLARED_CHANGE_GUARD_NOT_FOUND', guard.trigger);
  return result.recordset[0];
}

// Physical T-SQL realization. All requests use the caller's transaction, never
// a pool. Identifiers come only from authority and are quoted; every document
// uses the driver's RPC parameter binding. No trigger is dropped or recreated.
export async function executePreparedChange(plan, { sql, transaction } = {}) {
  if (!sql || !transaction) fail('DECLARED_CHANGE_TRANSACTION_REQUIRED');
  await assertScope(sql, transaction);
  const observed = [];
  for (const guard of plan.guards) observed.push({ guard, state: await observeGuard(sql, transaction, guard) });
  let failure, result;
  try {
    for (const { guard, state } of observed) {
      if (!state.is_disabled) await new sql.Request(transaction).query(
        'DISABLE TRIGGER ' + qualified(guard.schema, guard.trigger) + ' ON ' + qualified(guard.schema, guard.table) + ';');
    }
    const request = new sql.Request(transaction);
    for (const parameter of plan.entry.parameters)
      request.input(parameter.name, sql.NVarChar(sql.MAX), JSON.stringify(plan.parameters[parameter.name]));
    result = await request.execute(plan.entry.operation.name.split('.').map(quote).join('.'));
    await assertScope(sql, transaction);
    if (result.returnValue !== 0 || !plan.validateResult(result.recordsets)) fail('DECLARED_CHANGE_RESULT_REJECTED', plan.entry.changeId);
  } catch (error) { failure = error; }
  finally {
    // If the transaction is doomed, restoration can also fail. The owner must
    // roll back; neither failure is ever converted into commit permission.
    try {
      for (const { guard, state } of observed) {
        const current = await observeGuard(sql, transaction, guard);
        if (current.object_id !== state.object_id || current.parent_id !== state.parent_id
          || current.definition_digest !== state.definition_digest) fail('DECLARED_CHANGE_GUARD_CHANGED', guard.trigger);
        if (Boolean(current.is_disabled) !== Boolean(state.is_disabled)) await new sql.Request(transaction).query(
          (state.is_disabled ? 'DISABLE' : 'ENABLE') + ' TRIGGER ' + qualified(guard.schema, guard.trigger)
          + ' ON ' + qualified(guard.schema, guard.table) + ';');
        const restored = await observeGuard(sql, transaction, guard);
        if (Boolean(restored.is_disabled) !== Boolean(state.is_disabled)
          || restored.object_id !== state.object_id || restored.definition_digest !== state.definition_digest)
          fail('DECLARED_CHANGE_GUARD_NOT_RESTORED', guard.trigger);
      }
    } catch (error) { failure = failure ? new AggregateError([failure, error], 'DECLARED_CHANGE_AND_GUARD_RESTORE_FAILED') : error; }
  }
  if (failure) throw failure;
  return { changeId: plan.entry.changeId, authorityDigest: plan.authorityDigest,
    guardsRestored: observed.length, recordsets: result.recordsets };
}
