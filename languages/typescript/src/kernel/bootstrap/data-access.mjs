import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// Declared data-access authority for the kernel boot. Each read the boot needs
// is declared data: a stable read id, the source kind, the statement or
// document, the bind parameters, and the recordset mapping. This module loads
// that declaration, resolves a read id to its entry, and dispatches the entry
// to the source resolver registered for its source kind. No statement text is
// kept here; the query runner is injected by the caller that owns the session.
export const DATA_ACCESS_AUTHORITY_REF = 'kernel/semantic-authority/consumer/sda-node-boot-data-access.authority.v1.json';

const AUTHORITY_BASE = new URL('../../../../../', import.meta.url);
const authorityDocuments = new Map();
const sourceResolvers = new Map();

function authorityBaseUrl(sdaRoot) {
  return typeof sdaRoot === 'string' && sdaRoot.length > 0
    ? pathToFileURL(String(sdaRoot).replace(/\\/g, '/').replace(/\/?$/, '/'))
    : AUTHORITY_BASE;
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

export async function loadDataAccessAuthority({ sdaRoot, authority } = {}) {
  if (authority !== undefined) return authority;
  const url = new URL(DATA_ACCESS_AUTHORITY_REF, authorityBaseUrl(sdaRoot));
  if (!authorityDocuments.has(url.href)) {
    authorityDocuments.set(url.href, fs.readFile(url, 'utf8').then(text => JSON.parse(text)));
  }
  return authorityDocuments.get(url.href);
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
  const read = async (readId, input, options = {}) => {
    const entry = reads.get(readId);
    if (!entry) throw new Error('DATA_ACCESS_READ_NOT_DECLARED:' + readId);
    const resolver = resolvers.get(entry.sourceKind);
    if (typeof resolver !== 'function') throw new Error('DATA_ACCESS_SOURCE_KIND_NOT_RESOLVED:' + entry.sourceKind + ':' + readId);
    return mapDeclaredRecordsets(entry, await resolver(entry, input, { ...context, ...options }));
  };
  return { authority, read };
}
