import { createHash } from 'node:crypto';
import Ajv from 'ajv';
import { resolveChangeVerification } from './change-verification.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.length > 0;
const identifier = value => text(value) && value.length <= 128 && !value.includes('\0');
const declaredName = value => text(value) && /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
const declaredTarget = value => text(value) && /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/.test(value);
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

function one(entries, key, value, code) {
  if (!text(value)) fail(code, value);
  const matches = Array.isArray(entries) ? entries.filter(entry => object(entry) && entry[key] === value) : [];
  if (matches.length !== 1) fail(code, value);
  return matches[0];
}

// The envelope is the only caller-controlled install selection. The kind's
// separately declared admission policy grants one installer and named guard
// scopes; a request cannot supply SQL, privileges, a changeId, or parameters.
// The optional `grantExecuteOn` member is admitted only against the admission's
// declared `grantExecuteTo` principal; the runner, never the candidate text,
// owns the grant statement. Operations deliberately live outside the retired
// `changes` catalogue: a v1 transport runtime cannot discover them while
// ignoring per-kind admission.
function resolveKind(authority, change) {
  if (!object(change) || change.contractId !== 'declared-change.v1' || !text(change.changeKind) || !object(change.payload)
    || Object.keys(change).some(key => !['contractId', 'changeKind', 'grantExecuteOn', 'payload'].includes(key)))
    fail('DECLARED_CHANGE_ENVELOPE_INVALID');
  const kind = one(authority.changeKinds, 'changeKind', change.changeKind, 'DECLARED_CHANGE_KIND_NOT_ADMITTED');
  const admission = one(authority.changeAdmissions, 'admissionId', kind.admissionId, 'DECLARED_CHANGE_ADMISSION_REQUIRED');
  if (admission.lifecycle !== 'ADMITTED' || admission.changeKind !== kind.changeKind
    || admission.payloadContract !== kind.payloadContract || change.payload.contractId !== kind.payloadContract)
    fail('DECLARED_CHANGE_KIND_CONTRACT_MISMATCH', kind.changeKind);
  if (!contractValidator(authority, kind.payloadContract)(change.payload)
    || !contractValidator(authority, admission.payloadAdmissionContract)(change.payload))
    fail('DECLARED_CHANGE_INPUT_REJECTED', kind.changeKind);
  const install = kind.install;
  if (!object(install) || !text(install.changeId) || !text(install.parameterName)
    || admission.changeId !== install.changeId || admission.parameterName !== install.parameterName)
    fail('DECLARED_CHANGE_INSTALL_NOT_GRANTED', kind.changeKind);
  const privileges = admission.privileges;
  if (!object(privileges) || Object.keys(privileges).some(key => !['executeProcedure', 'suspendGuardSets', 'grantExecuteTo'].includes(key))
    || !object(privileges.executeProcedure)
    || Object.keys(privileges.executeProcedure).some(key => !['sourceKind', 'name'].includes(key))
    || !Array.isArray(privileges.suspendGuardSets)
    || !privileges.suspendGuardSets.every(text)) fail('DECLARED_CHANGE_PRIVILEGES_REQUIRED', kind.changeKind);
  if (privileges.grantExecuteTo !== undefined && !declaredName(privileges.grantExecuteTo))
    fail('DECLARED_CHANGE_PRIVILEGES_REQUIRED', kind.changeKind);
  const grantTargets = [];
  if (change.grantExecuteOn !== undefined) {
    if (!Array.isArray(change.grantExecuteOn) || change.grantExecuteOn.length === 0)
      fail('DECLARED_CHANGE_GRANT_TARGET_INVALID', kind.changeKind);
    for (const target of change.grantExecuteOn) {
      if (!declaredTarget(target)) fail('DECLARED_CHANGE_GRANT_TARGET_INVALID', kind.changeKind);
      const [schema, name] = target.split('.');
      grantTargets.push({ schema, name });
    }
    if (!declaredName(privileges.grantExecuteTo)) fail('DECLARED_CHANGE_GRANT_NOT_GRANTED', kind.changeKind);
  }
  if (!text(admission.readId)) fail('DECLARED_CHANGE_ADMISSION_READ_REQUIRED', kind.changeKind);
  const read = one(authority.reads, 'readId', admission.readId, 'DECLARED_CHANGE_ADMISSION_READ_REQUIRED');
  if (read.classification !== 'observation') fail('DECLARED_CHANGE_ADMISSION_READ_REQUIRED', kind.changeKind);
  const validateAdmission = contractValidator(authority, admission.resultContract);
  resolveChangeVerification(kind.verification, change.payload);
  return { kind, admission, privileges, grantTargets, validateAdmission };
}

// Admission is completed before any guard is suspended. The pilot vocabulary is
// deliberately bounded: JSON parameters, a named procedure, one serializable
// transaction, explicit DML trigger identities, and a result recordset contract.
export function prepareDeclaredChange(authority, change) {
  const { kind, admission, privileges, grantTargets, validateAdmission } = resolveKind(authority, change);
  const changeId = kind.install.changeId;
  const parameters = { [kind.install.parameterName]: change.payload };
  if (!Array.isArray(authority.changeOperations)) fail('DECLARED_CHANGE_NOT_DECLARED', changeId);
  const matches = authority.changeOperations.filter(entry => entry.changeId === changeId);
  if (matches.length !== 1) fail(matches.length ? 'DECLARED_CHANGE_ID_DUPLICATED' : 'DECLARED_CHANGE_NOT_DECLARED', changeId);
  const entry = structuredClone(matches[0]);
  if (entry.sourceKind !== privileges.executeProcedure.sourceKind || entry.operation?.kind !== 'procedure'
    || entry.operation.name !== privileges.executeProcedure.name)
    fail('DECLARED_CHANGE_INSTALL_NOT_GRANTED', kind.changeKind);
  if (entry.classification !== 'effect') fail('DECLARED_CHANGE_EFFECT_REQUIRED', changeId);
  if (entry.sourceKind !== 'tsql') fail('DECLARED_CHANGE_SOURCE_NOT_SUPPORTED', entry.sourceKind);
  if (entry.scope?.transaction !== 'required' || entry.scope?.isolation !== 'serializable') fail('DECLARED_CHANGE_SCOPE_REQUIRED', changeId);
  if (entry.operation?.kind !== 'procedure' || !text(entry.operation.name)
    || entry.operation.name.split('.').length !== 2 || !entry.operation.name.split('.').every(identifier))
    fail('DECLARED_CHANGE_PROCEDURE_REQUIRED', changeId);
  if (!object(parameters) || !Array.isArray(entry.parameters) || entry.parameters.length === 0)
    fail('DECLARED_CHANGE_PARAMETERS_REQUIRED', changeId);
  if (entry.parameters.length !== 1 || entry.parameters[0].name !== kind.install.parameterName
    || entry.parameters[0].contract !== kind.payloadContract) fail('DECLARED_CHANGE_KIND_CONTRACT_MISMATCH', kind.changeKind);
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
    if (!privileges.suspendGuardSets.includes(condition.declaredGuardSuspension))
      fail('DECLARED_CHANGE_GUARD_NOT_GRANTED', condition.declaredGuardSuspension);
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
  return { entry, change: structuredClone(change), kind: structuredClone(kind), admission: structuredClone(admission),
    parameters: structuredClone(parameters), guards,
    grantee: declaredName(privileges.grantExecuteTo) ? privileges.grantExecuteTo : null,
    grantTargets: structuredClone(grantTargets),
    validateResult, validateAdmission,
    authorityDigest: changeAuthorityDigest(authority), parametersDigest: changeAuthorityDigest(change) };
}

const quote = value => '[' + value.replaceAll(']', ']]') + ']';
const qualified = (schema, name) => quote(schema) + '.' + quote(name);

// K031 ground `node-declared-change-scope-assertion`: the executor must observe
// its own physical session state; the fixed statement carries no values. The
// declared operation's scope is re-checked against this observation, never
// trusted in place of it.
async function assertScope(sql, transaction) {
  const result = await new sql.Request(transaction).query(`SELECT @@TRANCOUNT AS transaction_count, XACT_STATE() AS transaction_state,
    transaction_isolation_level AS isolation_level FROM sys.dm_exec_sessions WHERE session_id=@@SPID;`);
  const state = result.recordset?.[0];
  if (state?.transaction_count !== 1 || state?.transaction_state !== 1
    || state?.isolation_level !== sql.ISOLATION_LEVEL.SERIALIZABLE) fail('DECLARED_CHANGE_TRANSACTION_REQUIRED');
}

// K031 ground `node-declared-change-guard-observation`: the catalog fact behind
// a declared guard set. Schema, table and trigger are driver-bound parameters.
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

// K031 ground `node-declared-change-grant-timestamp`: the server's own instant
// bounds which objects this transaction may grant; the statement is fixed and
// carries no values.
async function observeInstant(sql, transaction) {
  const result = await new sql.Request(transaction).query('SELECT SYSDATETIME() AS observed_at;');
  const observedAt = result.recordset?.[0]?.observed_at;
  return observedAt instanceof Date ? observedAt : null;
}

// K031 ground `node-declared-change-grant-observation`: the catalog fact proving
// one declared grant target exists and was created or altered inside this
// transaction. Schema and name are driver-bound parameters.
async function observeGrantTarget(sql, transaction, target) {
  const result = await new sql.Request(transaction)
    .input('grantSchema', sql.NVarChar(128), target.schema)
    .input('grantName', sql.NVarChar(128), target.name)
    .query(`SELECT o.object_id, o.type, o.modify_date
      FROM sys.objects o JOIN sys.schemas s ON s.schema_id=o.schema_id
      WHERE s.name=@grantSchema AND o.name=@grantName;`);
  const rows = result.recordset ?? [];
  if (rows.length !== 1)
    fail('DECLARED_CHANGE_GRANT_TARGET_MISSING', target.schema + '.' + target.name + ':' + (rows.length === 0 ? 'missing' : 'ambiguous'));
  return rows[0];
}

// One declared target: observed as this change's own work, then granted to the
// admission's declared grantee. Both identifiers were validated as identifiers
// at admission; the grantee never appears as a bound T-SQL value.
async function provisionGrant(sql, transaction, target, grantee, observedAt) {
  const state = await observeGrantTarget(sql, transaction, target);
  if (observedAt === null || !(state.modify_date instanceof Date)
    || state.modify_date.getTime() < observedAt.getTime() - 5)
    fail('DECLARED_CHANGE_GRANT_TARGET_MISSING', target.schema + '.' + target.name + ':stale');
  await new sql.Request(transaction).query(
    'GRANT EXECUTE ON OBJECT::' + qualified(target.schema, target.name) + ' TO ' + quote(grantee) + ';');
  return { object: target.schema + '.' + target.name, objectId: state.object_id, type: state.type, grantee };
}

// Physical T-SQL realization. All requests use the caller's transaction, never
// a pool. Identifiers come only from authority and validated declarations and
// are quoted; every document uses the driver's RPC parameter binding. No trigger
// is dropped or recreated. The two guard toggles and the one grant shape are the
// identifier-realized statements, enumerated as
// `node-declared-change-guard-disable`, `node-declared-change-guard-enable` and
// `node-declared-change-grant-execute` in governance/statement-authority.policy.v1.json:
// T-SQL cannot bind an identifier as a parameter, so the fixed shapes quote
// identities that admission already validated as identifiers.
export async function executePreparedChange(plan, { sql, transaction } = {}) {
  if (!sql || !transaction) fail('DECLARED_CHANGE_TRANSACTION_REQUIRED');
  await assertScope(sql, transaction);
  const grantTargets = Array.isArray(plan.grantTargets) ? plan.grantTargets : [];
  const observedAt = grantTargets.length ? await observeInstant(sql, transaction) : null;
  const observed = [];
  for (const guard of plan.guards) observed.push({ guard, state: await observeGuard(sql, transaction, guard) });
  let failure, result;
  const grants = [];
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
    for (const target of grantTargets) grants.push(await provisionGrant(sql, transaction, target, plan.grantee, observedAt));
  } catch (error) { failure = error; }
  finally {
    // If the transaction is doomed, restoration can also fail. The owner must
    // roll back; neither failure is ever converted into commit permission.
    try {
      for (const { guard, state } of observed) {
        const current = await observeGuard(sql, transaction, guard);
        if (current.object_id !== state.object_id || current.parent_id !== state.parent_id
          || current.definition_digest !== state.definition_digest) fail('DECLARED_CHANGE_GUARD_CHANGED', guard.trigger);
        if (Boolean(current.is_disabled) !== Boolean(state.is_disabled)) {
          const toggle = state.is_disabled ? 'DISABLE TRIGGER ' : 'ENABLE TRIGGER ';
          await new sql.Request(transaction).query(
            toggle + qualified(guard.schema, guard.trigger) + ' ON ' + qualified(guard.schema, guard.table) + ';');
        }
        const restored = await observeGuard(sql, transaction, guard);
        if (Boolean(restored.is_disabled) !== Boolean(state.is_disabled)
          || restored.object_id !== state.object_id || restored.definition_digest !== state.definition_digest)
          fail('DECLARED_CHANGE_GUARD_NOT_RESTORED', guard.trigger);
      }
    } catch (error) { failure = failure ? new AggregateError([failure, error], 'DECLARED_CHANGE_AND_GUARD_RESTORE_FAILED') : error; }
  }
  if (failure) throw failure;
  const receipt = { changeId: plan.entry.changeId, changeKind: plan.kind.changeKind, authorityDigest: plan.authorityDigest,
    guardsRestored: observed.length, recordsets: result.recordsets };
  if (grants.length) receipt.grants = grants;
  return receipt;
}
