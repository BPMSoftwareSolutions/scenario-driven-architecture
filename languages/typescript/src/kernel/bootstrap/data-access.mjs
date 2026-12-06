import { CommandTimeline, timingEnabled, beginSpan, timed } from './command-timeline.mjs';
import { createHash } from 'node:crypto';
import { prepareDeclaredChange, executePreparedChange } from './declared-change.mjs';
import { declaredReadProviderFor, deliveryLifetimeFor, endDeliveryLifetime, readThroughDeclaredReadPort }
  from './declared-read-port.mjs';
import { bindScopedDeclarations } from './declaration-cache.mjs';

// The kernel boot's irreducible ground: one fixed statement that fetches the
// declared data-access authority itself. Declarations are rows; if this read
// were declared, discovering that declaration would require already being able
// to read the database -- circular (docs/target-architecture.md, "proof by
// circularity"). Every other read the boot needs is declared inside the
// authority this single statement returns; no statement text, and no repository
// path, is kept here. Enumerated as `node-boot-authority-ground-read` in
// governance/statement-authority.policy.v1.json (K031): a single literal whose
// declared id is the authority's own fixed identity.
export const DATA_ACCESS_AUTHORITY_ID = 'sda-kernel-boot-data-access.v1';
export const DATA_ACCESS_AUTHORITY_GROUND_READ = `SELECT co.byte_length,
       LOWER(CONVERT(varchar(64),co.content_digest,2)) AS content_digest,
       co.content_bytes
FROM analysis.v_selected_semantic_definition d
JOIN source.content_object co
  ON co.content_digest=CONVERT(binary(32),REPLACE(JSON_VALUE(d.definition_json,'$.semantics.contentDigest'),'sha256:',''),2)
WHERE d.estate_model_pk=@estate_model_pk
  AND d.object_kind='AUTHORITY'
  AND d.declared_id=N'sda-kernel-boot-data-access.v1'`;

const sourceResolvers = new Map();
const groundReads = new WeakMap();

export function contentBytes(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value && typeof value === 'object' && typeof value.base64 === 'string') return Buffer.from(value.base64, 'base64');
  if (typeof value === 'string') return Buffer.from(value, 'base64');
  throw new Error('DATA_ACCESS_AUTHORITY_CONTENT_UNREADABLE');
}

function mapDeclaredRecordsets(entry, result) {
  const declared = entry.resultMapping?.recordsets;
  if (!Array.isArray(declared) || declared.length === 0) return result;
  if (!result || !Array.isArray(result.recordsets)) throw new Error('DATA_ACCESS_RESULT_RECORDSETS_MISSING:' + entry.readId);
  for (const recordset of declared) {
    if (!Number.isSafeInteger(recordset.index) || result.recordsets[recordset.index] === undefined) {
      throw new Error('DATA_ACCESS_RESULT_MAPPING_MISMATCH:' + entry.readId + ':' + recordset.index);
    }
  }
  return result;
}

// A source resolver receives (entry, input, context) and returns the read
// result. Registering a new source kind -- for example one that reads a JSON
// document instead of a statement -- needs no change to this boot module or to
// its callers. The built-in resolver below realizes declared statements through
// the injected query runner (one pinned read session); recordsets and session
// identity pass through unchanged.
export function registerDataSourceResolver(sourceKind, resolver) {
  if (typeof sourceKind !== 'string' || sourceKind.length === 0) throw new Error('DATA_ACCESS_SOURCE_KIND_REQUIRED');
  if (typeof resolver !== 'function') throw new Error('DATA_ACCESS_SOURCE_RESOLVER_REQUIRED');
  sourceResolvers.set(sourceKind, resolver);
}

registerDataSourceResolver('tsql', async (entry, input, context) => {
  if (typeof context.query !== 'function') throw new Error('DATA_ACCESS_QUERY_RUNNER_REQUIRED:' + entry.readId);
  return context.query(entry.statement, { input, rowLimit: context.rowLimit, retainObjects: context.retainObjects });
});

async function readGroundAuthority(query) {
  const result = await query(DATA_ACCESS_AUTHORITY_GROUND_READ, { retainObjects: false, rowLimit: 10 });
  const record = result?.recordsets?.[0]?.[0];
  if (!record) throw new Error('DATA_ACCESS_AUTHORITY_NOT_DECLARED:' + DATA_ACCESS_AUTHORITY_ID);
  const bytes = contentBytes(record.content_bytes);
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (typeof record.content_digest === 'string' && record.content_digest.length > 0
    && record.content_digest.toLowerCase() !== digest)
    throw new Error('DATA_ACCESS_AUTHORITY_CONTENT_DIVERGED:' + DATA_ACCESS_AUTHORITY_ID);
  let authority;
  try { authority = JSON.parse(bytes.toString('utf8')); }
  catch { throw new Error('DATA_ACCESS_AUTHORITY_MALFORMED:' + DATA_ACCESS_AUTHORITY_ID); }
  if (!Array.isArray(authority.reads)) throw new Error('DATA_ACCESS_AUTHORITY_MALFORMED:' + DATA_ACCESS_AUTHORITY_ID);
  return authority;
}

// A resident session resolved the authority once and reuses it across
// envelopes; priming binds that authority to the delivery's query identity so
// every consumer that asks for the ground authority on this runner receives
// the resolved declaration instead of re-reading it.
export function primeDataAccessAuthority(query, authority) {
  if (typeof query !== 'function') throw new Error('DATA_ACCESS_GROUND_READ_REQUIRED');
  groundReads.set(query, Promise.resolve(authority));
  return authority;
}

// The ground read resolves the boot's read declaration once per session query
// runner and is shared by every consumer on that session. A caller may supply
// an already resolved authority (the preflight and conformance hosts do).
export async function loadDataAccessAuthority({ query, authority } = {}) {
  if (authority !== undefined) return authority;
  if (typeof query !== 'function') throw new Error('DATA_ACCESS_GROUND_READ_REQUIRED');
  let pending = groundReads.get(query);
  if (pending === undefined) {
    pending = readGroundAuthority(query);
    groundReads.set(query, pending);
  }
  return pending;
}

export async function createDataAccess(context = {}) {
  const authority = await loadDataAccessAuthority(context);
  const reads = new Map();
  for (const entry of authority.reads ?? []) {
    if (typeof entry?.readId !== 'string' || entry.readId.length === 0) throw new Error('DATA_ACCESS_READ_ID_REQUIRED');
    if (reads.has(entry.readId)) throw new Error('DATA_ACCESS_READ_ID_DUPLICATED:' + entry.readId);
    reads.set(entry.readId, entry);
  }
  const resolvers = new Map([...sourceResolvers, ...Object.entries(context.sources ?? {})]);
  // The provider the host binds to the declared-read port serves every read,
  // and the built-in sources serve none (D1). An explicit null is a data
  // access without the port.
  const declaredRead = context.declaredRead === null ? null : context.declaredRead ?? declaredReadProviderFor(context.query);
  const readBuiltIn = async (readId, input, options = {}) => {
    const entry = reads.get(readId);
    if (!entry) throw new Error('DATA_ACCESS_READ_NOT_DECLARED:' + readId);
    const resolver = resolvers.get(entry.sourceKind);
    if (typeof resolver !== 'function') throw new Error('DATA_ACCESS_SOURCE_KIND_NOT_RESOLVED:' + entry.sourceKind + ':' + readId);
    return mapDeclaredRecordsets(entry, await resolver(entry, input, { ...context, ...options }));
  };
  // The port's pass-through (D9): a declared-read-request.v1 answered by the
  // built-in reads on this data access's own session.
  const builtInRead = async request => {
    if (typeof request?.readId !== 'string' || request.readId.length === 0) throw new Error('DECLARED_READ_REQUEST_INVALID');
    return readBuiltIn(request.readId, request.input, request.options ?? {});
  };
  // This data access without the port: the built-in reads on the same session.
  // The port's provider runs on it, so the provider's own reads never reach the
  // port (D9, D13).
  // Its declarations are this delivery's envelope under the built-in scope.
  let withoutPort;
  // The delivery this data access serves: its query runner, as for its
  // provider and declarations, or the data access itself without one. A read
  // through the port is sent within that delivery's lifetime (D18).
  const delivery = () => context.query ?? dataAccess;
  const read = async (readId, input, options = {}) => timed("declared-read:" + readId, async () => {
    if (typeof declaredRead === 'function') {
      withoutPort ??= createDataAccess({ ...context, authority, declaredRead: null }).then(access => {
        bindScopedDeclarations(access, context.query ?? dataAccess, 'built-in');
        return access;
      });
      const answered = await readThroughDeclaredReadPort(declaredRead, readId, input, options, builtInRead, await withoutPort,
        deliveryLifetimeFor(delivery()));
      const declaredEntry = reads.get(readId);
      return declaredEntry ? mapDeclaredRecordsets(declaredEntry, answered) : answered;
    }
    return readBuiltIn(readId, input, options);
  });
  const prepareChange = change => prepareDeclaredChange(authority, change);
  const admitChange = async change => {
    const plan = prepareChange(change);
    const admission = await read(plan.admission.readId, plan.change.payload, { retainObjects: false });
    if (admission?.truncated || admission?.recordsets?.length !== 1 || admission.recordsets[0]?.length !== 1
      || admission.recordsets[0][0]?.disposition !== 'ADMITTED' || !plan.validateAdmission(admission.recordsets))
      throw new Error('DECLARED_CHANGE_ADMISSION_HELD:' + plan.kind.changeKind + ':'
        + (admission?.recordsets?.[0]?.[0]?.reason ?? 'ADMITTED_RESULT_REQUIRED'));
    // The admitted row is the change's authorization and before-state evidence;
    // the executor receipt carries it verbatim.
    plan.admissionResult = structuredClone(admission.recordsets[0][0]);
    return plan;
  };
  const executeChange = async change => executePreparedChange(await admitChange(change), context);
  // Ends the delivery this data access serves: its lifetime's releases run (D18).
  const end = () => endDeliveryLifetime(delivery());
  const dataAccess = { authority, read, prepareChange, admitChange, executeChange, end };
  if (declaredRead?.authorityRevision) dataAccess.authorityRevision = declaredRead.authorityRevision;
  return dataAccess;
}
