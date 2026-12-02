import { resolvePlatformBinding } from './mechanic-registry.mjs';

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
// (D12) and a carrier on the delivery's data access without the port, whose
// `builtInRead` is the delivery's own session (D9, D13): a provider that runs a
// declared capability reads through that session and never through the port.
// The carrier also holds the delivery's lifetime as `deliveryLifetime` (D18).
// Every port the configured form's graphs realize receives a context spread
// from this carrier, and so does every scheduler and declared provider those
// ports build, so each one meets the same lifetime.
export async function resolveDeclaredReadPort({ sdaRoot, providerAuthorityPath } = {}) {
  const context = { sdaRoot, ...(providerAuthorityPath ? { providerAuthorityPath } : {}) };
  const resolved = await resolvePlatformBinding({ platformCapabilityId: DECLARED_READ_PORT_ID }, context);
  if (resolved === null) return null;
  const configuration = resolved.entry.configuration ?? {};
  const carriers = new WeakMap();
  return async (request, { builtInRead, withoutPort, deliveryLifetime }) => {
    if (!carriers.has(withoutPort)) {
      const { readAuthority } = await import('./authority-read.mjs');
      carriers.set(withoutPort, { ...context, builtInRead, dataAccess: withoutPort, deliveryLifetime,
        readAuthority: (selection, options) => readAuthority(selection, { ...options, dataAccess: withoutPort }) });
    }
    return resolved.mechanic(structuredClone(configuration), request, carriers.get(withoutPort));
  };
}

// One declared read through the bound provider (D2-D4), within the lifetime
// of the delivery that makes it (D18).
export async function readThroughDeclaredReadPort(provider, readId, input, options = {}, builtInRead, withoutPort,
  deliveryLifetime) {
  const request = { readId };
  if (input !== undefined && input !== null) request.input = structuredClone(input);
  const bounds = {};
  for (const member of ['rowLimit', 'retainObjects']) if (options?.[member] !== undefined) bounds[member] = options[member];
  if (Object.keys(bounds).length > 0) request.options = bounds;
  const result = await provider(request, { builtInRead, withoutPort, deliveryLifetime });
  if (result === null || typeof result !== 'object' || Array.isArray(result) || !Array.isArray(result.recordsets))
    throw new Error('DECLARED_READ_RESULT_INVALID:' + readId);
  return result;
}

// A delivery's carrier whose every declared read is served by one declared-read
// provider (D1): `read` answers each declared-read-request.v1 with its
// declared-read-result.v1, and no built-in source serves anything. The carrier
// merges the host provider authority at `providerAuthorityPath` into its
// registry. It is the same carrier in every kernel (the JSON boundary of a
// delivery's reads).
export async function declaredReadCarrier(read, providerAuthorityPath, sdaRoot) {
  const [{ createDataAccess }, { readAuthority }] = await Promise.all([
    import('./data-access.mjs'), import('./authority-read.mjs')]);
  const dataAccess = await createDataAccess({ authority: { reads: [] }, declaredRead: async request => read(request) });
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

// A delivery's work on its query runner: the bound provider serves its
// declared reads (D1). Its lifetime ends when the work does, after its last
// read, whatever its disposition, and before the session it ran on closes
// (D18).
export function withDeclaredReadProvider(provider, work) {
  return async (query, ...session) => {
    bindDeclaredReadProvider(query, provider);
    try { return await work(query, ...session); }
    finally { await endDeliveryLifetime(query); }
  };
}
