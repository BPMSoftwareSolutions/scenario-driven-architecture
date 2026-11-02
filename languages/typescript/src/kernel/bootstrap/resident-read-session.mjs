import { beginSpan } from './command-timeline.mjs';
import { createDataAccess, loadDataAccessAuthority, primeDataAccessAuthority } from './data-access.mjs';
import { assertDataAccessAuthoritySchema } from './data-access-authority-schema.mjs';
import { sessionPolicyStatement } from './database-read-session.mjs';
import { bindDeclarations, processDeclarationCache } from './declaration-cache.mjs';

// The resident delivery's session: one boot-credential connection and one
// transaction, applock and coherence pin per envelope, with the declared
// ground authority and model-definition digest reused while the declared
// reuse-generation value is unchanged. Identity is declared data: the
// impersonation statement is executed as declared, its cookie is retained for
// the envelope and reverted before the rollback, so every envelope leaves the
// connection as the boot login.
export const REUSE_GENERATION_READ_ID = 'reuse-generation';
// The reuse row's declared declaration generation: a value the estate declares
// to change on every committed write that can change a declaration read's
// result. A row without it reports no generation, so the resolver's
// declaration cache stays off.
export const DECLARATION_GENERATION_COLUMN = 'declaration_generation';
export const REVERT_IMPERSONATION_STATEMENT = 'REVERT WITH COOKIE = @cookie';
export const IMPERSONATION_COOKIE_PARAMETER = 'cookie';
export const IMPERSONATION_COOKIE_COLUMN = 'cookie';

export class ResidentSessionFatal extends Error {
  constructor(code, message, exitCode = 4) {
    super(message);
    this.name = 'ResidentSessionFatal';
    this.code = code;
    this.exitCode = exitCode;
    this.fatal = true;
  }
}

function impersonationCookie(result) {
  const recordsets = Array.isArray(result) ? result : result?.recordsets;
  if (!Array.isArray(recordsets)) return undefined;
  for (const recordset of recordsets) {
    if (!Array.isArray(recordset)) continue;
    for (const row of recordset) {
      if (row === null || typeof row !== 'object') continue;
      const value = row[IMPERSONATION_COOKIE_COLUMN];
      if (value !== undefined && value !== null) return value;
    }
  }
  return undefined;
}

// The generation the declaration cache keys on: the estate's declared
// declaration generation joined with this envelope's snapshot pin, so a
// changed pin refreshes exactly as a changed generation does.
function declarationGeneration(declared, pinned) {
  if (declared === undefined || declared === null) return null;
  return { declarationGeneration: declared, snapshotId: pinned.snapshot_id ?? null,
    projectionDigest: pinned.projection_id ?? null, viewDefinitionDigest: pinned.viewDefinitionDigest ?? null };
}

export function createResidentReadSession({ connect, sql, pinModel, normalizeSql, stable, hash, digest, queryRowLimit,
  declarationCache = processDeclarationCache }) {
  let pool = null;
  let authority;
  let definitionsDigest;
  let reuseKey;

  const reuseGeneration = async (readQuery, currentAuthority) => {
    try {
      primeDataAccessAuthority(readQuery, currentAuthority);
      const dataAccess = await createDataAccess({ query: readQuery });
      const result = await dataAccess.read(REUSE_GENERATION_READ_ID, undefined, { retainObjects: false, rowLimit: 1 });
      const record = result?.recordsets?.[0]?.[0];
      if (record === undefined || record.reuse_key === undefined || record.reuse_key === null)
        throw new ResidentSessionFatal('DATA_ACCESS_REUSE_GENERATION_MALFORMED:' + REUSE_GENERATION_READ_ID,
          `The declared ${REUSE_GENERATION_READ_ID} read returned no reuse_key.`);
      return { key: stable(record.reuse_key), declared: record[DECLARATION_GENERATION_COLUMN] };
    } catch (error) {
      if (String(error?.message).startsWith('DATA_ACCESS_READ_NOT_DECLARED:' + REUSE_GENERATION_READ_ID))
        return { key: undefined, declared: undefined };
      throw error;
    }
  };

  const refreshAuthority = async (tx, readQuery, pinned) => {
    const groundQuery = (statement, options) => readQuery(statement, options);
    const refreshed = await loadDataAccessAuthority({ query: groundQuery });
    assertDataAccessAuthoritySchema(refreshed);
    const policy = refreshed?.sessionPolicy;
    if (policy === null || typeof policy !== 'object' || Array.isArray(policy))
      throw new ResidentSessionFatal('DATA_ACCESS_SESSION_POLICY_NOT_DECLARED',
        'The loaded data-access authority declares no session policy.');
    const definitions = (await new sql.Request(tx).query(sessionPolicyStatement(policy, 'modelDefinitions'))).recordset;
    const refreshedDigest = digest(Buffer.from(stable(definitions)));
    pinned.viewDefinitionDigest = refreshedDigest;
    primeDataAccessAuthority(readQuery, refreshed);
    return { authority: refreshed, definitionsDigest: refreshedDigest };
  };

  const run = async invoke => {
    const opening = pool === null;
    if (opening) {
      try { pool = await connect(); }
      catch (error) {
        throw new ResidentSessionFatal(error?.code ?? 'DATABASE_CONNECTION_FAILED',
          error?.message ?? 'The resident connection could not be opened.');
      }
    }
    const started = performance.now();
    const evidence = { connections: opening ? 1 : 0, pins: 0, readerSwitches: 0, queries: 0 };
    const setupSpan = beginSpan('session-setup-pin-and-reader');
    let tx, beginning = false, begun = false, accepting = false, failure, fatalFailure, result, queryFailure, cookie;
    let pending = Promise.resolve();
    try {
      tx = new sql.Transaction(pool);
      tx.on('rollback', () => { begun = false; });
      beginning = true;
      await tx.begin();
      beginning = false;
      begun = true;
      const pinned = await pinModel(tx);
      evidence.pins++;
      accepting = true;
      const readQuery = async (statement, { input, rowLimit = queryRowLimit, retainObjects = false, writeReceipt = false, committed = false } = {}) => {
        if (!accepting) throw new Error('DATABASE_READ_SESSION_CLOSED');
        if (typeof retainObjects !== 'boolean') throw new Error('INVALID_QUERY_OBJECT_RETENTION');
        if (retainObjects || writeReceipt) throw new Error('DATABASE_READ_SESSION_MEMORY_ONLY');
        if (committed) throw new Error('DATABASE_READ_SESSION_REQUIRES_PIN');
        if (typeof statement !== 'string' || !statement.trim()) throw new Error('QUERY_TEXT_REQUIRED');
        if (!Number.isSafeInteger(rowLimit) || rowLimit < 1 || rowLimit > 100000) throw new Error('INVALID_QUERY_ROW_LIMIT');
        const inputText = input === undefined ? null : JSON.stringify(input);
        if (input !== undefined && typeof inputText !== 'string') throw new Error('QUERY_INPUT_MUST_BE_JSON');
        const work = pending.then(async () => {
          if (queryFailure) throw queryFailure;
          if (!begun) throw new Error('DATABASE_READ_SESSION_CLOSED');
          evidence.queries++;
          const raw = await new sql.Request(tx)
            .input('estate_model_pk', sql.BigInt, pinned.estate_model_pk)
            .input('snapshot_id', sql.VarChar(71), pinned.snapshot_id)
            .input('projection_id', sql.VarChar(71), pinned.projection_id)
            .input('view_definition_digest', sql.VarChar(71), pinned.viewDefinitionDigest ?? null)
            .input('input', sql.NVarChar(sql.MAX), inputText).query(statement);
          const truncated = raw.recordsets.some(rows => rows.length > rowLimit);
          const recordsets = raw.recordsets.map(rows => rows.slice(0, rowLimit).map(normalizeSql));
          return { snapshotId: pinned.snapshot_id, projectionDigest: pinned.projection_id,
            viewDefinitionDigest: pinned.viewDefinitionDigest ?? null, queryDigest: digest(Buffer.from(statement)),
            resultDigest: hash(recordsets.map(rows => rows.map(stable).sort())),
            resultObjectDigest: hash(recordsets), resultCanonicalization: 'sorted-multiset-per-recordset.v1',
            objectRetention: 'MEMORY_ONLY', rowLimit, truncated, rowCounts: recordsets.map(rows => rows.length),
            disposition: truncated ? 'READ_QUERY_TRUNCATED' : 'READ_QUERY_COMPLETE',
            ...(inputText === null ? {} : { inputDigest: hash(JSON.parse(inputText)) }), recordsets };
        });
        pending = work.then(() => {}, error => { queryFailure ??= error; });
        return work;
      };
      let generation;
      if (authority !== undefined) {
        primeDataAccessAuthority(readQuery, authority);
        pinned.viewDefinitionDigest = definitionsDigest;
        generation = await reuseGeneration(readQuery, authority);
        if (generation.key === undefined || reuseKey === undefined || generation.key !== reuseKey) {
          const refreshed = await refreshAuthority(tx, readQuery, pinned);
          authority = refreshed.authority;
          definitionsDigest = refreshed.definitionsDigest;
          generation = await reuseGeneration(readQuery, authority);
          reuseKey = generation.key;
        }
      } else {
        const refreshed = await refreshAuthority(tx, readQuery, pinned);
        authority = refreshed.authority;
        definitionsDigest = refreshed.definitionsDigest;
        generation = await reuseGeneration(readQuery, authority);
        reuseKey = generation.key;
      }
      bindDeclarations(readQuery, declarationCache.begin(declarationGeneration(generation.declared, pinned)));
      const policy = authority?.sessionPolicy;
      if (policy === null || typeof policy !== 'object' || Array.isArray(policy))
        throw new ResidentSessionFatal('DATA_ACCESS_SESSION_POLICY_NOT_DECLARED',
          'The loaded data-access authority declares no session policy.');
      const impersonation = await new sql.Request(tx).batch(sessionPolicyStatement(policy, 'impersonation'));
      cookie = impersonationCookie(impersonation);
      if (cookie === undefined) throw new ResidentSessionFatal('SESSION_POLICY_IMPERSONATION_NOT_REVERTIBLE',
        'The declared session impersonation returned no cookie; the envelope cannot be reverted.');
      evidence.readerSwitches++;
      evidence.setupMs = performance.now() - started;
      setupSpan?.close();
      result = await invoke(readQuery, evidence, authority);
    } catch (error) {
      failure = error;
    } finally {
      setupSpan?.close();
      const closeSpan = beginSpan('session-rollback-and-close');
      accepting = false;
      await pending;
      if (cookie !== undefined) {
        try {
          await new sql.Request(tx).input(IMPERSONATION_COOKIE_PARAMETER, sql.VarBinary(8000), cookie)
            .query(REVERT_IMPERSONATION_STATEMENT);
        } catch {
          fatalFailure ??= new ResidentSessionFatal('SESSION_POLICY_IMPERSONATION_NOT_REVERTIBLE',
            'The resident session could not revert the declared impersonation.');
        }
      }
      if (begun || beginning) {
        try { await tx.rollback(); } catch (error) { failure ??= error; }
      }
      evidence.totalMs = performance.now() - started;
      closeSpan?.close();
    }
    if (fatalFailure) throw fatalFailure;
    if (failure) throw failure;
    return result;
  };

  // A served delivery's envelope (ADR-0020): the host bundle answers every
  // declared read, and the estate envelope (transaction, pin, impersonation)
  // begins only when a data query first needs it. A delivery that queries no
  // data never opens one; one that does is rolled back at its end, as any
  // envelope is.
  const runDeferred = async invoke => {
    const evidence = { connections: 0, pins: 0, readerSwitches: 0, queries: 0 };
    let estate;
    const begin = () => {
      let release, provide, refuse;
      const held = new Promise(resolve => { release = resolve; });
      const ready = new Promise((resolve, reject) => { provide = resolve; refuse = reject; });
      const finished = run(async (readQuery, sessionEvidence) => {
        provide({ readQuery, sessionEvidence });
        await held;
      });
      finished.catch(refuse);
      return { ready, release, finished };
    };
    const readQuery = async (statement, options) => {
      estate ??= begin();
      return (await estate.ready).readQuery(statement, options);
    };
    let result, failure;
    try { result = await invoke(readQuery, evidence); }
    catch (error) { failure = error; }
    if (estate !== undefined) {
      estate.release();
      try { await estate.finished; }
      catch (error) {
        if (error?.fatal === true) throw error;
        failure ??= error;
      }
      const begun = await estate.ready.catch(() => undefined);
      if (begun !== undefined) Object.assign(evidence, begun.sessionEvidence);
    }
    if (failure) throw failure;
    return result;
  };

  const close = async () => {
    if (pool === null) return;
    const closing = pool;
    pool = null;
    authority = undefined;
    definitionsDigest = undefined;
    reuseKey = undefined;
    await closing.close();
  };

  return { run, runDeferred, close };
}
