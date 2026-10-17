import { readKernelBootConfiguration } from './runtime-configuration.mjs';
import { createDatabaseConnectBoundary, connectionString, sql } from './database-connect-boundary.mjs';
import { resolveChangeInTransaction, withDeclaredChangeScope } from './execute-declared-change.mjs';
import { executePreparedChange } from './declared-change.mjs';

// The governed write execution class. A declared change is resolved and
// admitted against the selected boot authority (kind, admission, installer
// grant, guard scope), executed in its own explicit serializable transaction
// with guard suspension and restore-required, validated against the declared
// result contract, and returned as a mutation receipt carrying the admission
// (before) record, the installer result recordsets (post-write state) and, when
// the change declared grant targets, the provisioned grants. The
// class never invents a writer: the estate's admitted change vocabulary names
// every installer. `install` commits; `preflight` proves the same write and
// rolls it back, so a caller sees which half it ran in the receipt.
const RUNNER_MODES = new Set(['preflight', 'install']);

export function createDeclaredChangeRunner({ bootConfiguration, mode, connect } = {}) {
  const config = bootConfiguration ?? readKernelBootConfiguration();
  const defaultMode = mode ?? config.declaredChangeMode ?? 'preflight';
  if (!RUNNER_MODES.has(defaultMode)) throw new Error('DECLARED_CHANGE_RUNNER_MODE_INVALID');
  return async function executeDeclaredChange(change, options = {}) {
    if (change === null || typeof change !== 'object' || Array.isArray(change)
      || change.contractId !== 'declared-change.v1'
      || typeof change.changeKind !== 'string' || change.changeKind.length === 0
      || change.payload === null || typeof change.payload !== 'object' || Array.isArray(change.payload)) {
      throw new Error('DECLARED_CHANGE_ENVELOPE_INVALID');
    }
    const declaredMode = options.mode ?? defaultMode;
    if (!RUNNER_MODES.has(declaredMode)) throw new Error('DECLARED_CHANGE_RUNNER_MODE_INVALID');
    const open = connect ?? createDatabaseConnectBoundary({ sql,
      connectionString: await connectionString(config),
      connectionName: config.connectionCredentialReference, requestTimeoutMs: config.requestTimeoutMs });
    const request = { requestType: 'declared-change-request.v2', change };
    return withDeclaredChangeScope({ connect: open, sql }, async transaction => {
      const { plan, modelId } = await resolveChangeInTransaction({ transaction, sql, request, prepare: true, lockMode: 'Shared' });
      const result = await executePreparedChange(plan, { transaction, sql });
      return {
        contractId: 'declared-change-receipt.v1',
        changeId: result.changeId,
        changeKind: result.changeKind,
        authorityDigest: result.authorityDigest,
        parametersDigest: plan.parametersDigest,
        modelId,
        mode: declaredMode,
        disposition: declaredMode === 'install' ? 'COMMITTED' : 'ROLLED_BACK',
        guardsRestored: result.guardsRestored,
        before: plan.admissionResult ?? null,
        result: result.recordsets,
        ...(result.grants ? { grants: result.grants } : {})
      };
    }, { commit: declaredMode === 'install' });
  };
}
