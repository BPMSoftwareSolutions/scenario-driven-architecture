import { createDeclaredReads } from './declared-read-port.mjs';
import { declarationsFor } from './declaration-cache.mjs';

// The loader's declaration read. It assembles a capability's executable
// authority by resolving declared data-access reads -- never by carrying a
// statement of its own. Read ids, source kinds, statements, bind parameters and
// recordset mappings are declared data; this module names the read ids and keeps
// the coherence checks. The query runner is injected by the caller that owns the
// session; this module never resolves a database checkout.
//
// `resolution` chooses how much of the resolution map is retained.
//
//   'closure' (default) reads the chosen Scenario's declared downstream closure
//       only. Invocation needs nothing else -- the executable graph and its
//       providers come with the estate's own execution declaration.
//   'requirements' additionally reads the language-resolution map, which costs
//       ~30 s because the map expands every capability/scenario pair before
//       filtering. Diagnostics and proof paths ask for it deliberately;
//       invocation does not.
// `documents: false` keeps only graph-required assembly. Explicit extraction
// retains the full document set as JSON in the primary row's `documents` column.
// The frontdoor supplies `query` and invocation-local mechanics; direct extraction
// can still use the standalone query primitive.
//
// The read resolves through the envelope's declaration cache: a selection
// already resolved under the same generation and pin is served without a read.
// The selection and the read options form the key, so a different selection or
// option is a different read. Supplied mechanics stand in for the mechanics
// read only when they share this capability's authority identity; a capability
// from another source reads its own (D10). Every assembled authority's identity
// is recorded on the query runner (or data access) it was read through.
export async function readAuthority(selection, options = {}, legacyOptions) {
  // Lifecycle callers still pass an ignored first argument before the selection;
  // their rebase is a later unit. Invocation passes the selection first.
  if (typeof selection === 'string') { selection = options; options = legacyOptions ?? {}; }
  const { retainObjects = true, resolution = 'closure', documents = true, query, mechanics, dataAccess } = options;
  const mechanicsSupplied = mechanics !== undefined && mechanics !== null;
  const bundle = await declarationsFor(query ?? dataAccess).resolve(
    { read: 'capability-authority', selection, retainObjects, resolution, documents, mechanicsSupplied },
    () => readDeclaredAuthority(selection, options));
  const resolved = mechanicsSupplied && sameSource(mechanics, bundle.authority) ? { ...bundle, mechanics } : bundle;
  const source = query ?? dataAccess;
  if (source) {
    if (!assembled.has(source)) assembled.set(source, []);
    assembled.get(source).push({ capabilityId: resolved.selection.capabilityId ?? null,
      scenarioId: resolved.selection.scenarioId ?? null, snapshotId: resolved.authority.snapshotId ?? null,
      projectionDigest: resolved.authority.projectionDigest ?? null,
      viewDefinitionDigest: resolved.authority.viewDefinitionDigest ?? null });
  }
  return resolved;
}

const sameSource = (result, authority) => ['snapshotId', 'projectionDigest', 'viewDefinitionDigest']
  .every(field => result[field] === authority[field]);

// The identity of every capability authority assembled through one query
// runner or data access, in read order (D10); a delivery reports the ones it read.
const assembled = new WeakMap();

export const assembledAuthorityCount = source => (source ? assembled.get(source)?.length ?? 0 : 0);

// The distinct capability authorities assembled through the source from record
// `from` on, in read order: a delivery's own and those of every capability it
// composed (D10).
export function authoritiesSince(source, from) {
  const seen = new Set();
  const authorities = [];
  for (const identity of (source ? assembled.get(source) ?? [] : []).slice(from)) {
    const key = JSON.stringify(identity);
    if (!seen.has(key)) { seen.add(key); authorities.push({ ...identity }); }
  }
  return authorities;
}

async function readDeclaredAuthority(selection, options) {
  const { retainObjects = true, timings, resolution = 'closure', documents = true,
    query: suppliedQuery, mechanics: suppliedMechanics, dataAccess: suppliedDataAccess } = options;
  const dataAccess = suppliedDataAccess ?? createDeclaredReads({ query: suppliedQuery });
  const measure = async (name, work) => {
    const start = performance.now();
    try { return await work(); }
    finally { if (timings) timings[name] = performance.now() - start; }
  };
  const read = (name, readId, input) => measure(name, () => dataAccess.read(readId, input, { rowLimit: 100000, retainObjects }));
  const authority = await read('capability-authority', 'capability-authority', { ...selection, includeDocuments: documents ? 1 : 0 });
  const root = authority.recordsets[0]?.[0];
  if (!root) throw new Error('CAPABILITY_NOT_FOUND');
  if (selection.scenarioId === undefined && (authority.truncated || authority.recordsets[0].length !== 1)) throw new Error('CAPABILITY_ROOT_SCENARIO_UNRESOLVED');
  const scenarioId = selection.scenarioId ?? root.scenario_id;
  if (scenarioId === undefined) throw new Error('CAPABILITY_ROOT_SCENARIO_UNRESOLVED');
  selection = { ...selection, scenarioId, ...(root.namespace_id === undefined ? {} : { namespaceId: root.namespace_id }) };
  const closure = await read('capability-closure', 'capability-closure', selection);
  const resolutions = resolution === 'requirements' ? await read('scenario-resolver-map', 'scenario-resolver-map', selection) : null;
  const mechanics = suppliedMechanics !== undefined && suppliedMechanics !== null && sameSource(suppliedMechanics, authority)
    ? suppliedMechanics : await read('mechanic-definitions', 'mechanic-definitions', selection);
  // Coherence is one capability's own reads (D10): every retained read
  // describes the same snapshot, projection and view definitions. A skipped
  // resolver read is simply not among them, and another capability of the
  // delivery may come from another source.
  for (const result of [authority, closure, resolutions, mechanics].filter(Boolean)) {
    if (result.truncated || !sameSource(result, authority)) throw new Error('DATABASE_AUTHORITY_NOT_COHERENT');
  }
  const graphSource = JSON.parse(root.graph_source);
  return { selection, authority, closure, resolutions, mechanics, graphSource };
}
