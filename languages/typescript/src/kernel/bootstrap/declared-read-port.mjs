import { resolvePlatformMechanic } from './mechanic-registry.mjs';

// The kernel's declared reads as one generic operation on the provider the host
// binds to the declared-read port (ADR-0020; rules D1-D9 of
// kernel/semantic-authority/execution/declared-read-port.semantic-authority.json).
// The binding resolves through the generic resolver; each read is sent as
// declared-read-request.v1 and its declared-read-result.v1 is mapped back. The
// kernel chooses no source: which source answers a read is the provider's.

// The kernel's boot contract identity for its declared reads.
export const DECLARED_READ_PORT_ID = 'sda-kernel-declared-read-port.v1';

// The provider the host's provider authority binds to the port, or null when
// nothing binds it (D1).
export function resolveDeclaredReadPort({ sdaRoot, providerAuthorityPath } = {}) {
  return resolvePlatformMechanic({ platformCapabilityId: DECLARED_READ_PORT_ID },
    { sdaRoot, ...(providerAuthorityPath ? { providerAuthorityPath } : {}) });
}

// One declared read through the bound provider (D2-D4). The provider's context
// carries `builtInRead`, the delivery's own session (D9).
export async function readThroughDeclaredReadPort(provider, readId, input, options = {}, builtInRead) {
  const request = { readId };
  if (input !== undefined && input !== null) request.input = structuredClone(input);
  const bounds = {};
  for (const member of ['rowLimit', 'retainObjects']) if (options?.[member] !== undefined) bounds[member] = options[member];
  if (Object.keys(bounds).length > 0) request.options = bounds;
  const result = await provider({}, request, { builtInRead });
  if (result === null || typeof result !== 'object' || Array.isArray(result) || !Array.isArray(result.recordsets))
    throw new Error('DECLARED_READ_RESULT_INVALID:' + readId);
  return result;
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
