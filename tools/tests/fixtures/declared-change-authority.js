// Shared conformance fixture: each operation needs a separate kind admission.
exports.admitFixtureKind = authority => {
  const entry = authority.changeOperations[0], contract = entry.parameters[0].contract;
  authority.reads.push({ readId: 'admit-fixture', sourceKind: 'tsql', classification: 'observation', statement: 'SELECT admission' });
  authority.changeKinds = [{ changeKind: 'fixture', payloadContract: contract, admissionId: 'fixture-admission',
    install: { changeId: entry.changeId, parameterName: 'document' },
    verification: { kind: 'capability-invocation', capabilityPath: 'capabilityId', inputPath: 'input', dispositionPath: 'disposition' } }];
  authority.changeAdmissions = [{ admissionId: 'fixture-admission', changeKind: 'fixture', lifecycle: 'ADMITTED',
    payloadContract: contract, payloadAdmissionContract: contract, changeId: entry.changeId, parameterName: 'document',
    readId: 'admit-fixture', resultContract: 'admission', privileges: {
      executeProcedure: { sourceKind: 'tsql', name: entry.operation.name },
      suspendGuardSets: entry.preconditions.map(p => p.declaredGuardSuspension) } }];
  authority.changeContracts.admission = { type: 'array', minItems: 1, maxItems: 1, items: { type: 'array', minItems: 1, maxItems: 1,
    items: { type: 'object', required: ['disposition'], properties: { disposition: { const: 'ADMITTED' } } } } };
  Object.assign(authority.changeContracts[contract].properties, { contractId: { const: contract }, capabilityId: { const: 'fixture' },
    input: { type: 'object' }, disposition: { const: 'OK' } });
  return authority;
};
exports.fixtureChange = (value, contractId = 'fixture.v1') => ({ contractId: 'declared-change.v1', changeKind: 'fixture',
  payload: { contractId, value, capabilityId: 'fixture', input: {}, disposition: 'OK' } });
exports.admissionQuery = async () => ({ recordsets: [[{ disposition: 'ADMITTED' }]] });
