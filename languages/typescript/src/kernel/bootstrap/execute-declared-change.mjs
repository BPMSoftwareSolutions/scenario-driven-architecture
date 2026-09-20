import { createDataAccess } from './data-access.mjs';
import { pinModel } from './database-read-session.mjs';

// Authority is read on the same model pin and connection as the write. Preparing
// retains its digest and model identity so dry-run/preflight/install cannot
// silently resolve different declarations or a different selected estate.
export async function resolveChangeInTransaction({ transaction, sql, request, pin = pinModel, prepare = false }) {
  if (request?.requestType !== 'declared-change-request.v1' || typeof request.changeId !== 'string')
    throw new Error('DECLARED_CHANGE_REQUEST_INVALID');
  const pinned = await pin(transaction, { lockMode: 'Exclusive' });
  const access = await createDataAccess({ sql, transaction,
    query: statement => new sql.Request(transaction).input('estate_model_pk', sql.BigInt, pinned.estate_model_pk).query(statement) });
  const plan = access.prepareChange(request.changeId, request.parameters);
  const modelId = String(pinned.estate_model_pk);
  if (!prepare && (request.authorityDigest !== plan.authorityDigest || request.modelId !== modelId))
    throw new Error('DECLARED_CHANGE_AUTHORITY_CHANGED_REPREPARE');
  if (!prepare && request.parametersDigest !== plan.parametersDigest)
    throw new Error('DECLARED_CHANGE_PARAMETERS_CHANGED_REPREPARE');
  return { access, plan, modelId };
}

export async function executeDeclaredChangeInTransaction(context) {
  const { access, modelId } = await resolveChangeInTransaction(context);
  return { ...await access.executeChange(context.request.changeId, context.request.parameters), modelId };
}

// This scope owns exactly one transaction. Named procedures must not manage its
// lifetime. In particular, commit is reachable only after result admission and
// guard restoration. Driver-initiated rollback (XACT_ABORT) is accounted for.
export async function withDeclaredChangeScope({ connect, sql }, invoke, { commit = false } = {}) {
  const pool = await connect();
  const transaction = new sql.Transaction(pool);
  let active = false, beginning = false, result, failure;
  transaction.on('rollback', () => { active = false; });
  try {
    beginning = true;
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    beginning = false;
    active = true;
    result = await invoke(transaction);
    if (!active) throw new Error('DECLARED_CHANGE_TRANSACTION_LOST');
    if (commit) await transaction.commit();
    else await transaction.rollback();
    active = false;
  } catch (error) { failure = error; }
  finally {
    if (active || beginning) {
      try { await transaction.rollback(); } catch (error) { failure ??= error; }
    }
    try { await pool.close(); } catch (error) { failure ??= error; }
  }
  if (failure) throw failure;
  return result;
}
