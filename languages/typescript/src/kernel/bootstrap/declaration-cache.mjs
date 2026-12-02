import { createHash } from 'node:crypto';

// The resolver's declaration cache (docs/request-declaration-generation-cache.md).
// A resident kernel resolves each declared selection once per declared
// generation instead of once per envelope. The generation is what the
// authority source reports for the envelope: the estate's declared declaration
// generation joined with the envelope's snapshot pin. The cache holds one
// generation at a time; a changed generation or pin drops every entry before
// the envelope resolves anything. A source that reports no generation
// (one-shot delivery, a fixture source, a reuse row without the declared
// column) never caches. Memory only: no SQL, session, provider or filesystem
// concept is known here.

// The cache key's canonical form: members sorted, so member order never splits
// an entry.
export function stableDeclarationKey(value) {
  if (Array.isArray(value)) return '[' + value.map(stableDeclarationKey).join(',') + ']';
  if (value !== null && typeof value === 'object')
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stableDeclarationKey(value[key])).join(',') + '}';
  return value === undefined ? 'null' : JSON.stringify(value);
}

// One envelope's view of the cache and the evidence it reports
// (`outcome.evidence.declarations`). `resolved` counts resolutions through the
// authority and delivery readers; `reused` those served from the cache; `read`
// those read from the authority source, which on a held generation are the
// selections resolved for the first time under it. A hit serves a copy, so a
// caller's change cannot reach the cache.
function declarationEnvelope(cache, generation, generationReused) {
  return envelopeView(cache, generation, generationReused, null,
    { resolved: 0, reused: 0, read: 0, resolveMilliseconds: 0 });
}

// A scoped view serves another source of the same declarations, such as the
// delivery's data access without the declared-read port: the same generation
// and pin, its own keys, so an answer from one source is never served for the
// other, and the envelope's evidence counts.
function envelopeView(cache, generation, generationReused, scope, counts) {
  const views = new Map();
  return {
    async resolve(entry, readDeclaration, copy = structuredClone) {
      const key = scope === null ? stableDeclarationKey(entry) : scope + ':' + stableDeclarationKey(entry);
      const started = performance.now();
      try {
        const cached = cache?.get(generation, key);
        if (cached !== undefined) { counts.reused++; return copy(cached); }
        counts.read++;
        const value = await readDeclaration();
        cache?.store(generation, key, copy(value));
        return value;
      } finally {
        counts.resolved++;
        counts.resolveMilliseconds += performance.now() - started;
      }
    },
    scoped(name) {
      const path = scope === null ? name : scope + '/' + name;
      if (!views.has(path)) views.set(path, envelopeView(cache, generation, generationReused, path, counts));
      return views.get(path);
    },
    evidence() {
      return {
        generationDigest: generation === null ? null : 'sha256:' + createHash('sha256').update(generation).digest('hex'),
        generationReused, resolved: counts.resolved, reused: counts.reused, read: counts.read,
        resolveMilliseconds: counts.resolveMilliseconds
      };
    }
  };
}

export function uncachedDeclarations() {
  return declarationEnvelope(null, null, null);
}

export function createDeclarationCache() {
  let generationKey;
  const entries = new Map();
  // An entry is served and stored only while its envelope's generation is
  // still the cache's generation, so a value read under one generation is
  // never served under another.
  const cache = {
    get: (generation, key) => generation === generationKey ? entries.get(key) : undefined,
    store: (generation, key, value) => { if (generation === generationKey) entries.set(key, value); }
  };
  const begin = generation => {
    if (generation === null || generation === undefined) return uncachedDeclarations();
    const key = stableDeclarationKey(generation);
    const reused = key === generationKey;
    if (!reused) {
      entries.clear();
      generationKey = key;
    }
    return declarationEnvelope(cache, key, reused);
  };
  return {
    begin,
    // One envelope at the JSON boundary: begins it under the generation,
    // resolves each declared {entry, scope?} in order (in the scoped view a
    // scope names) through the host's reader, and answers the envelope's
    // evidence and the values it served.
    async envelopeReceipt(generation, resolutions, read) {
      const declarations = begin(generation);
      const values = [];
      for (const resolution of Array.isArray(resolutions) ? resolutions : []) {
        const view = typeof resolution?.scope === 'string' ? declarations.scoped(resolution.scope) : declarations;
        const entry = resolution?.entry;
        values.push(await view.resolve(entry, () => read(structuredClone(entry))));
      }
      return { evidence: declarations.evidence(), values };
    }
  };
}

// The process's cache, shared by the resident delivery's envelopes.
export const processDeclarationCache = createDeclarationCache();

// The envelope's declarations ride its query runner identity, exactly as the
// resolved ground authority does (`primeDataAccessAuthority`). A runner the
// resident session never bound reads every resolution.
const envelopes = new WeakMap();
const scopes = new WeakMap();

export function bindDeclarations(owner, declarations) {
  envelopes.set(owner, declarations);
  return declarations;
}

// An owner that resolves through another owner's envelope under a scope: its
// declarations are always that owner's current envelope, scoped.
export function bindScopedDeclarations(owner, parent, scope) {
  scopes.set(owner, { parent, scope });
}

export function declarationsFor(owner) {
  if (owner === null || (typeof owner !== 'object' && typeof owner !== 'function')) return uncachedDeclarations();
  const scoped = scopes.get(owner);
  if (scoped !== undefined) return declarationsFor(scoped.parent).scoped(scoped.scope);
  let declarations = envelopes.get(owner);
  if (declarations === undefined) declarations = bindDeclarations(owner, uncachedDeclarations());
  return declarations;
}
