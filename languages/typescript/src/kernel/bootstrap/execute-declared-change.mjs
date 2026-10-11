import { createDataAccess } from './data-access.mjs';
import { pinModel } from './database-read-session.mjs';
import { executePreparedChange } from './declared-change.mjs';

// Authority is read on the same model pin and connection as the write. Preparing
// retains its digest and model identity so dry-run/preflight/install cannot
// silently resolve different declarations or a different selected estate. The
// lifecycle path pins Exclusive; a writer riding the circuit shares the pin its
// caller's read session already holds (the outer session owns the coherence
// window, so the writer cannot take Exclusive without deadlocking the caller).
export async function resolveChangeInTransaction({ transaction, sql, request, pin = pinModel, prepare = false, lockMode = 'Exclusive' }) {
  if (request?.requestType !== 'declared-change-request.v2'
    || Object.keys(request).some(key => !['requestType', 'change', 'authorityDigest', 'parametersDigest', 'modelId'].includes(key)))
    throw new Error('DECLARED_CHANGE_REQUEST_INVALID');
  const pinned = await pin(transaction, { lockMode });
  const access = await createDataAccess({ sql, transaction,
    query: (statement, { input } = {}) => new sql.Request(transaction)
      .input('estate_model_pk', sql.BigInt, pinned.estate_model_pk)
      .input('input', sql.NVarChar(sql.MAX), input === undefined ? null : JSON.stringify(input)).query(statement) });
  const plan = access.prepareChange(request.change);
  const modelId = String(pinned.estate_model_pk);
  if (!prepare && (request.authorityDigest !== plan.authorityDigest || request.modelId !== modelId))
    throw new Error('DECLARED_CHANGE_AUTHORITY_CHANGED_REPREPARE');
  if (!prepare && request.parametersDigest !== plan.parametersDigest)
    throw new Error('DECLARED_CHANGE_PARAMETERS_CHANGED_REPREPARE');
  const admittedPlan = await access.admitChange(request.change);
  return { access, plan: admittedPlan, modelId };
}

export async function executeDeclaredChangeInTransaction(context) {
  const { plan, modelId } = await resolveChangeInTransaction(context);
  return { ...await executePreparedChange(plan, context), modelId };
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
