// The credentials this kernel process has released (rules C1-C7 of
// kernel/semantic-authority/execution/observation-credential-redaction.semantic-authority.json).
// A value is registered when a provider whose registry entry declares
// credentialPointers returns it at a declared pointer, or when the kernel's own
// credential boundary releases it; it stays registered for the life of the
// process. Before a record reaches the observation channel, every string that
// contains a registered credential, its JSON-escaped form or its base64 form is
// replaced by the fixed marker. Redaction returns a redacted copy and never
// touches execution state.
export const CREDENTIAL_MARKER = Object.freeze({ redacted: 'vault-credential' });

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function resolvePointer(document, pointer) {
  if (pointer === '') return document;
  if (typeof pointer !== 'string' || !pointer.startsWith('/')) return undefined;
  let node = document;
  for (const raw of pointer.slice(1).split('/')) {
    const token = raw.replaceAll('~1', '/').replaceAll('~0', '~');
    if (Array.isArray(node)) node = /^(0|[1-9][0-9]*)$/.test(token) ? node[Number(token)] : undefined;
    else if (object(node)) node = Object.hasOwn(node, token) ? node[token] : undefined;
    else return undefined;
    if (node === undefined) return undefined;
  }
  return node;
}

function* strings(node) {
  if (typeof node === 'string') yield node;
  else if (Array.isArray(node)) for (const item of node) yield* strings(item);
  else if (object(node)) for (const value of Object.values(node)) yield* strings(value);
}

export function createReleasedCredentials() {
  const registered = new Set();
  let needles = [];
  const matches = text => needles.some(needle => text.includes(needle));
  const carries = node => typeof node === 'string' ? matches(node)
    : Array.isArray(node) ? node.some(carries)
      : object(node) ? Object.values(node).some(carries) : false;
  const replace = node => typeof node === 'string' ? (matches(node) ? { ...CREDENTIAL_MARKER } : node)
    : Array.isArray(node) ? node.map(replace)
      : object(node) ? Object.fromEntries(Object.entries(node).map(([key, value]) => [key, replace(value)])) : node;
  const register = value => {
    if (typeof value !== 'string' || value.length === 0 || registered.has(value)) return;
    registered.add(value);
    const forms = new Set([...needles, value, JSON.stringify(value).slice(1, -1), Buffer.from(value, 'utf8').toString('base64')]);
    needles = [...forms].filter(form => form.length > 0);
  };
  return Object.freeze({
    register,
    // Registers every non-empty string at, or nested under, each declared JSON
    // Pointer (RFC 6901) of a provider's result. A pointer the result does not
    // hold registers nothing.
    registerAt(result, pointers) {
      for (const pointer of pointers ?? []) for (const text of strings(resolvePointer(result, pointer))) register(text);
    },
    // The record as it may be observed: the same object when it carries no
    // registered credential, otherwise a copy in which every string that
    // carries one is the marker.
    redact(record) {
      if (needles.length === 0 || !carries(record)) return record;
      return replace(record);
    },
    // An observer that only ever sees redacted records: no record reaches it
    // while it carries a registered credential (C3).
    sink(onObservation) {
      return observation => onObservation(this.redact(observation));
    }
  });
}

// The kernel process's registry; every release and every observation uses it.
export const processCredentials = createReleasedCredentials();
