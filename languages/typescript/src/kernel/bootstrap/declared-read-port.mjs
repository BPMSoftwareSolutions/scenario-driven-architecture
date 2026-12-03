import { resolvePlatformBinding } from './mechanic-registry.mjs';
import { timed } from './command-timeline.mjs';

// The kernel's declared reads as one generic operation on the provider the host
// binds to the declared-read port (ADR-0020; rules D1-D16 and D18 of
// kernel/semantic-authority/execution/declared-read-port.semantic-authority.json).
// The binding resolves through the generic resolver; each read is sent as
// declared-read-request.v1 and its declared-read-result.v1 is mapped back. The
// kernel chooses no source: which source answers a read is the provider's.

// The kernel's boot contract identity for its declared reads.
export const DECLARED_READ_PORT_ID = 'sda-kernel-declared-read-port.v1';

// The provider the host's provider authority binds to the port, or null when
// nothing binds it (D1). It receives the configuration its binding declares
// (D12) and a carrier holding the host's sdaRoot and providerAuthorityPath and
// the delivery's lifetime as `deliveryLifetime` (D18). The kernel carries no
// built-in reads (D17): the carrier holds no built-in read and no data access,
// so which source answers every read is the bound provider's alone. Every port
// the configured form's graphs realize receives a context spread from this
// carrier, and so does every scheduler and declared provider those ports
// build, so each one meets the same lifetime.
export async function resolveDeclaredReadPort({ sdaRoot, providerAuthorityPath } = {}) {
  const context = { sdaRoot, ...(providerAuthorityPath ? { providerAuthorityPath } : {}) };
  const resolved = await resolvePlatformBinding({ platformCapabilityId: DECLARED_READ_PORT_ID }, context);
  if (resolved === null) return null;
  const configuration = resolved.entry.configuration ?? {};
  return async (request, { deliveryLifetime } = {}) =>
    resolved.mechanic(structuredClone(configuration), request, { ...context, deliveryLifetime });
}

// One declared read through the bound provider (D2-D4), within the lifetime
// of the delivery that makes it (D18). With nothing bound the read is refused
// DECLARED_READ_PORT_NOT_BOUND:<readId> (D17).
export async function readThroughDeclaredReadPort(provider, readId, input, options = {}, deliveryLifetime) {
  if (typeof provider !== 'function') throw new Error('DECLARED_READ_PORT_NOT_BOUND:' + readId);
  const request = { readId };
  if (input !== undefined && input !== null) request.input = structuredClone(input);
  const bounds = {};
  for (const member of ['rowLimit', 'retainObjects']) if (options?.[member] !== undefined) bounds[member] = options[member];
  if (Object.keys(bounds).length > 0) request.options = bounds;
  const result = await provider(request, { deliveryLifetime });
  if (result === null || typeof result !== 'object' || Array.isArray(result) || !Array.isArray(result.recordsets))
    throw new Error('DECLARED_READ_RESULT_INVALID:' + readId);
  return result;
}

// A document's bytes as a read serves them: a buffer, a {base64} object or
// base64 text.
export function contentBytes(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value && typeof value === 'object' && typeof value.base64 === 'string') return Buffer.from(value.base64, 'base64');
  if (typeof value === 'string') return Buffer.from(value, 'base64');
  throw new Error('DECLARED_READ_CONTENT_UNREADABLE');
}

// A delivery's declared reads: every read goes to the provider bound to the
// declared-read port for the delivery's identity (its reader, below), or to the
// supplied `declaredRead`. Nothing bound refuses each read (D17).
export function createDeclaredReads(context = {}) {
  const provider = context.declaredRead === undefined ? declaredReadProviderFor(context.query) : context.declaredRead;
  // The delivery these reads serve: its reader, or the reads themselves
  // without one. A read is sent within that delivery's lifetime (D18).
  const delivery = () => context.query ?? reads;
  const read = (readId, input, options = {}) => timed('declared-read:' + readId,
    () => readThroughDeclaredReadPort(provider, readId, input, options, deliveryLifetimeFor(delivery())));
  // Ends the delivery these reads serve: its lifetime's releases run (D18).
  const end = () => endDeliveryLifetime(delivery());
  const reads = { read, end };
  return reads;
}

// A delivery's reader: the identity its declared provider, lifetime,
// declarations and assembled authorities ride on. It holds no source: called
// as a statement runner it refuses, since the kernel opens no session.
export function createDeliveryReader(provider) {
  const reader = async () => { throw new Error('DECLARED_READ_SESSION_NOT_BOUND'); };
  bindDeclaredReadProvider(reader, provider);
  return reader;
}

// A delivery's work on its reader: the bound provider serves its declared reads
// (D1). Its lifetime ends when the work does, after its last read, whatever its
// disposition (D18).
export async function withDeclaredReads(provider, work) {
  const reader = createDeliveryReader(provider);
  try { return await work(reader); }
  finally { await endDeliveryLifetime(reader); }
}

// A delivery's carrier whose every declared read is served by one declared-read
// provider (D1): `read` answers each declared-read-request.v1 with its
// declared-read-result.v1. The carrier merges the host provider authority at
// `providerAuthorityPath` into its registry. It is the same carrier in every
// kernel (the JSON boundary of a delivery's reads).
export async function declaredReadCarrier(read, providerAuthorityPath, sdaRoot) {
  const { readAuthority } = await import('./authority-read.mjs');
  const dataAccess = createDeclaredReads({ declaredRead: async request => read(request) });
  return { sdaRoot, ...(providerAuthorityPath ? { providerAuthorityPath } : {}), dataAccess,
    readAuthority: (selection, options) => readAuthority(selection, { ...options, dataAccess }) };
}

// A delivery's declared-read provider rides its query runner identity, exactly
// as the resolved ground authority and the declaration envelope do: every data
// access created on a bound runner reads through the provider.
const providers = new WeakMap();

export function bindDeclaredReadProvider(query, provider) {
  if (typeof provider === 'function' && (typeof query === 'function' || (query !== null && typeof query === 'object')))
    providers.set(query, provider);
  return provider;
}

export function declaredReadProviderFor(query) {
  return typeof query === 'function' || (query !== null && typeof query === 'object') ? providers.get(query) : undefined;
}

// One delivery's lifetime (D18): the function a provider's context carries as
// `deliveryLifetime`. A provider registers a release with it and may key state
// of its own on its identity. When the delivery ends, the kernel runs every
// release once, last first, awaiting each, whatever the delivery's
// disposition. A release that fails does not change the outcome, and one
// registered after the end starts at once. Registering answers nothing, as in
// every kernel. Only the kernel ends a lifetime, so the function a provider
// sees has no way to end it.
const endings = new WeakMap();

export function createDeliveryLifetime() {
  const releases = [];
  let ended = false;
  const lifetime = release => {
    if (typeof release !== 'function') return undefined;
    if (ended) {
      void runRelease(release);
      return undefined;
    }
    releases.push(release);
    return undefined;
  };
  endings.set(lifetime, async () => {
    if (ended) return;
    ended = true;
    while (releases.length > 0) await runRelease(releases.pop());
  });
  return lifetime;
}

async function runRelease(release) {
  try { await release(); } catch { /* A release cannot change the delivery's disposition. */ }
}

// One delivery's lifetime at the JSON boundary (D18): a provider registers one
// release per name, calling `release(name)`; the kernel ends the delivery
// `endings` times; a provider then registers the late names. The releases'
// calls are what the delivery did.
export async function deliveryLifetimeReceipt(registered, endings, registeredAfterEnd, release) {
  const lifetime = createDeliveryLifetime();
  for (const name of Array.isArray(registered) ? registered : []) lifetime(() => release(name));
  for (let ending = 0; ending < endings; ending += 1) await endLifetime(lifetime);
  for (const name of Array.isArray(registeredAfterEnd) ? registeredAfterEnd : []) lifetime(() => release(name));
  return null;
}

// Ends a lifetime. A second end does nothing.
export const endLifetime = async lifetime => endings.get(lifetime)?.();

// A delivery's lifetime rides its query runner identity, as its provider does.
// Every data access on that runner, the port provider's carrier on it, and a
// request-named child on the parent's reads meet the same lifetime.
const lifetimes = new WeakMap();

export function deliveryLifetimeFor(delivery) {
  let lifetime = lifetimes.get(delivery);
  if (lifetime === undefined) lifetimes.set(delivery, lifetime = createDeliveryLifetime());
  return lifetime;
}

// Ends the delivery's lifetime. The entry stays, so a read that work past a
// timeout still makes meets the ended lifetime, and a release it registers
// runs at once.
export const endDeliveryLifetime = delivery => endLifetime(deliveryLifetimeFor(delivery));
