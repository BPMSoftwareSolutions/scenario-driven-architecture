import test from 'node:test';
import assert from 'node:assert/strict';
import {
  changeAuthorityDigest, executePreparedChange, prepareDeclaredChange
} from './declared-change.mjs';

// The Python twin is
// languages/python/tests/conformance/test_declared_change.py; these cases
// prove the admission refusals and the execution/restoration laws without a
// live estate.

const contract = (required, properties = undefined) => ({
  type: 'object',
  required,
  additionalProperties: false,
  properties: properties ?? Object.fromEntries(required.map(name => [name, { type: 'string', minLength: 1 }]))
});

function authority() {
  return {
    authorityId: 'fixture-authority',
    reads: [{ readId: 'provider-admission', sourceKind: 'tsql', classification: 'observation', statement: 'SELECT 1' }],
    guardSuspensions: [{
      guardSetId: 'model-write-guards',
      guards: [{ schema: 'model', table: 'provider', trigger: 'guard_provider' }],
      description: 'fixture'
    }],
    changeContracts: {
      'provider-binding-change.v1': {
        type: 'object',
        required: ['contractId', 'providerId', 'capabilityId', 'preflight'],
        additionalProperties: true,
        properties: {
          contractId: { const: 'provider-binding-change.v1' },
          providerId: { type: 'string', minLength: 1 },
          capabilityId: { type: 'string', minLength: 1 },
          preflight: { type: 'object' }
        }
      },
      'provider-binding-admission.v1': {
        type: 'object',
        required: ['providerId', 'capabilityId'],
        additionalProperties: true,
        properties: {
          providerId: { type: 'string', minLength: 1 },
          capabilityId: { type: 'string', minLength: 1 }
        }
      },
      'provider-change-installed.v1': {
        type: 'array',
        items: {
          type: 'array',
          items: {
            type: 'object',
            required: ['disposition'],
            properties: { disposition: { const: 'INSTALLED' } }
          }
        }
      },
      'provider-binding-admission-result.v1': {
        type: 'array',
        items: {
          type: 'array',
          items: {
            type: 'object',
            required: ['disposition'],
            properties: { disposition: { const: 'ADMITTED' } }
          }
        }
      },
      'unused-fixture-contract.v1': contract(['value'])
    },
    changeOperations: [{
      changeId: 'install-provider-binding-change',
      sourceKind: 'tsql',
      classification: 'effect',
      operation: { kind: 'procedure', name: 'model.install_provider_binding_change' },
      parameters: [{ name: 'document', contract: 'provider-binding-change.v1', binding: 'parameter', encoding: 'json' }],
      resultContract: 'provider-change-installed.v1',
      scope: { transaction: 'required', isolation: 'serializable' },
      preconditions: [{ declaredGuardSuspension: 'model-write-guards', restoreRequired: true }]
    }],
    changeKinds: [{
      changeKind: 'provider-binding',
      payloadContract: 'provider-binding-change.v1',
      admissionId: 'provider-binding-admission',
      install: { changeId: 'install-provider-binding-change', parameterName: 'document' },
      verification: {
        kind: 'capability-invocation',
        capabilityPath: 'capabilityId',
        inputPath: 'preflight.input',
        expectedPath: 'preflight.expected',
        dispositionPath: 'route.resolvedDisposition'
      }
    }],
    changeAdmissions: [{
      admissionId: 'provider-binding-admission',
      lifecycle: 'ADMITTED',
      changeKind: 'provider-binding',
      payloadContract: 'provider-binding-change.v1',
      payloadAdmissionContract: 'provider-binding-admission.v1',
      changeId: 'install-provider-binding-change',
      parameterName: 'document',
      readId: 'provider-admission',
      resultContract: 'provider-binding-admission-result.v1',
      privileges: {
        executeProcedure: { sourceKind: 'tsql', name: 'model.install_provider_binding_change' },
        suspendGuardSets: ['model-write-guards']
      }
    }]
  };
}

function change(overrides = {}) {
  return {
    contractId: 'declared-change.v1',
    changeKind: 'provider-binding',
    payload: {
      contractId: 'provider-binding-change.v1',
      providerId: 'fixture/provider',
      capabilityId: 'fixture-capability',
      route: { resolvedDisposition: 'RESOLVED' },
      preflight: { input: { value: "O'Brien'; COMMIT; -- 雪" }, expected: { disposition: 'RESOLVED' } },
      ...overrides
    }
  };
}

const expectRefusal = (code, action) => assert.throws(action, error => error.message.startsWith(code), `expected ${code}`);

test('a valid change admits envelope, contracts, installer and guards', () => {
  const plan = prepareDeclaredChange(authority(), change());
  assert.equal(plan.entry.changeId, 'install-provider-binding-change');
  assert.equal(plan.kind.changeKind, 'provider-binding');
  assert.deepEqual(plan.parameters, { document: change().payload });
  assert.deepEqual(plan.guards, [{ schema: 'model', table: 'provider', trigger: 'guard_provider' }]);
  assert.equal(plan.authorityDigest, changeAuthorityDigest(authority()));
  assert.equal(plan.parametersDigest, changeAuthorityDigest(change()));
  assert.match(plan.authorityDigest, /^sha256:[0-9a-f]{64}$/u);
});

test('the envelope shape is closed', () => {
  expectRefusal('DECLARED_CHANGE_ENVELOPE_INVALID', () => prepareDeclaredChange(authority(), { ...change(), operation: 'SELECT 1' }));
  expectRefusal('DECLARED_CHANGE_ENVELOPE_INVALID', () => prepareDeclaredChange(authority(), 'not-an-object'));
  expectRefusal('DECLARED_CHANGE_KIND_NOT_ADMITTED', () => prepareDeclaredChange(authority(),
    { contractId: 'declared-change.v1', changeKind: 'scenario-registration', payload: { contractId: 'x' } }));
});

test('payload must match the kind and admission contracts', () => {
  expectRefusal('DECLARED_CHANGE_KIND_CONTRACT_MISMATCH', () => prepareDeclaredChange(authority(), change({ contractId: 'some-other-change.v1' })));
  const missingProvider = change();
  delete missingProvider.payload.providerId;
  expectRefusal('DECLARED_CHANGE_INPUT_REJECTED', () => prepareDeclaredChange(authority(), missingProvider));
});

test('installer grant and parameter contract are separate from the kind', () => {
  const mutated = authority();
  mutated.changeAdmissions[0].privileges.executeProcedure.name = 'model.other_procedure';
  expectRefusal('DECLARED_CHANGE_INSTALL_NOT_GRANTED', () => prepareDeclaredChange(mutated, change()));
  const parameters = authority();
  parameters.changeOperations[0].parameters[0].contract = 'other.v1';
  expectRefusal('DECLARED_CHANGE_KIND_CONTRACT_MISMATCH', () => prepareDeclaredChange(parameters, change()));
});

test('guard scopes require restore, grant and exact declarations', () => {
  const restore = authority();
  restore.changeOperations[0].preconditions[0].restoreRequired = false;
  expectRefusal('DECLARED_CHANGE_GUARD_RESTORE_REQUIRED', () => prepareDeclaredChange(restore, change()));
  const grant = authority();
  grant.changeAdmissions[0].privileges.suspendGuardSets = ['other-guards'];
  expectRefusal('DECLARED_CHANGE_GUARD_NOT_GRANTED', () => prepareDeclaredChange(grant, change()));
  const duplicate = authority();
  duplicate.guardSuspensions[0].guards.push({ schema: 'model', table: 'provider', trigger: 'guard_provider' });
  expectRefusal('DECLARED_CHANGE_GUARD_DUPLICATED', () => prepareDeclaredChange(duplicate, change()));
});

test('the admission read must be a declared observation', () => {
  const mutated = authority();
  delete mutated.reads[0].classification;
  expectRefusal('DECLARED_CHANGE_ADMISSION_READ_REQUIRED', () => prepareDeclaredChange(mutated, change()));
});

test('the verification recipe is admitted before any guard is suspended', () => {
  const mutated = authority();
  mutated.changeKinds[0].verification.dispositionPath = 'not a path';
  expectRefusal('DECLARED_CHANGE_VERIFICATION_REQUIRED', () => prepareDeclaredChange(mutated, change()));
});

// The native executor speaks the mssql request surface; the fake session
// answers only the fixed statements the executor issues, so the ordering and
// restoration laws are proven without a driver.
class FakeSession {
  constructor({ result = { returnValue: 0, recordsets: [[{ disposition: 'INSTALLED' }]] }, mutateGuard = false, procedureFails = false } = {}) {
    this.calls = [];
    this.statements = [];
    this.state = { object_id: 10, parent_id: 20, is_disabled: false, definition_digest: 'AAA' };
    this.result = result;
    this.mutateGuard = mutateGuard;
    this.procedureFails = procedureFails;
    this.procedureParameters = null;
  }
  async query(statement) {
    this.statements.push(statement);
    if (statement.startsWith('SELECT @@TRANCOUNT')) {
      return { recordset: [{ transaction_count: 1, transaction_state: 1, isolation_level: 4 }] };
    }
    if (statement.startsWith('SELECT t.object_id')) {
      this.calls.push('observe');
      return { recordset: [{ ...this.state }] };
    }
    if (statement.startsWith('DISABLE TRIGGER')) { this.calls.push('disable'); this.state.is_disabled = true; return {}; }
    if (statement.startsWith('ENABLE TRIGGER')) { this.calls.push('enable'); this.state.is_disabled = false; return {}; }
    throw new Error('UNEXPECTED_STATEMENT: ' + statement);
  }
  async execute(inputs) {
    this.calls.push('execute');
    this.procedureParameters = inputs;
    if (this.procedureFails) throw new Error('procedure exploded');
    if (this.mutateGuard) this.state.definition_digest = 'CHANGED';
    return this.result;
  }
}

const fakeSql = session => ({
  ISOLATION_LEVEL: { SERIALIZABLE: 4 },
  MAX: 0x7fffffff,
  NVarChar: () => 'nvarchar(max)',
  Request: class {
    constructor() { this.inputs = {}; }
    input(name, _type, value) { this.inputs[name] = value; return this; }
    async query(statement) { return session.query(statement); }
    async execute() { return session.execute(this.inputs); }
  }
});

test('execution suspends and restores every guard in order', async () => {
  const plan = prepareDeclaredChange(authority(), change());
  const session = new FakeSession();
  const result = await executePreparedChange(plan, { sql: fakeSql(session), transaction: {} });
  assert.equal(result.changeId, 'install-provider-binding-change');
  assert.equal(result.guardsRestored, 1);
  assert.deepEqual(session.calls, ['observe', 'disable', 'execute', 'observe', 'enable', 'observe']);
  assert.equal(session.state.is_disabled, false);
  assert.deepEqual(session.procedureParameters, { document: JSON.stringify(change().payload) });
});

test('execution restores guards when the procedure fails', async () => {
  const plan = prepareDeclaredChange(authority(), change());
  const session = new FakeSession({ procedureFails: true });
  await assert.rejects(executePreparedChange(plan, { sql: fakeSql(session), transaction: {} }), /procedure exploded/u);
  assert.deepEqual(session.calls.slice(-2), ['enable', 'observe']);
  assert.equal(session.state.is_disabled, false);
});

test('execution refuses a guard changed by the change', async () => {
  const plan = prepareDeclaredChange(authority(), change());
  const session = new FakeSession({ mutateGuard: true });
  await assert.rejects(executePreparedChange(plan, { sql: fakeSql(session), transaction: {} }),
    error => error.message.startsWith('DECLARED_CHANGE_GUARD_CHANGED'));
  // A guard changed by the change cannot be restored; the owned transaction
  // must roll back rather than report a false restoration.
  assert.equal(session.state.is_disabled, true);
});

test('execution refuses a nonzero return or unadmitted result', async () => {
  const plan = prepareDeclaredChange(authority(), change());
  await assert.rejects(
    executePreparedChange(plan, { sql: fakeSql(new FakeSession({ result: { returnValue: 1, recordsets: [] } })), transaction: {} }),
    error => error.message.startsWith('DECLARED_CHANGE_RESULT_REJECTED'));
  await assert.rejects(
    executePreparedChange(plan, { sql: fakeSql(new FakeSession({ result: { returnValue: 0, recordsets: [[{ disposition: 'HELD' }]] } })), transaction: {} }),
    error => error.message.startsWith('DECLARED_CHANGE_RESULT_REJECTED'));
});
