import { resolvePlatformBinding } from './mechanic-registry.mjs';

// The delivery's session as one generic operation on the provider the host
// binds to the host-session port (ADR-0020; rules S1-S7 of
// kernel/semantic-authority/execution/host-session-port.semantic-authority.json).
// The binding resolves through the generic resolver; each operation is sent as
// host-session-request.v1 and its host-session-result.v1 is mapped back. The
// kernel opens no connection, pins no source and holds no credential: how a host
// opens, pins, reads, changes, reverts and closes its session is the provider's.

export const HOST_SESSION_PORT_ID = 'sda-kernel-host-session-port.v1';

const coded = (code, message = code) => Object.assign(new Error(message), { code });
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

// The session the host's provider authority binds to the port. With nothing
// bound, every operation refuses HOST_SESSION_PORT_NOT_BOUND:<operation>: the
// kernel has no built-in session and no fallback (S1).
export async function resolveHostSession({ sdaRoot, providerAuthorityPath } = {}) {
  const context = { sdaRoot, ...(providerAuthorityPath ? { providerAuthorityPath } : {}) };
  const resolved = await resolvePlatformBinding({ platformCapabilityId: HOST_SESSION_PORT_ID }, context);
  const configuration = resolved?.entry.configuration ?? {};
  const send = (operation, session, input, changeConfiguration) => {
    if (resolved === null) throw coded('HOST_SESSION_PORT_NOT_BOUND:' + operation);
    const request = { operation, ...(session === undefined ? {} : { session }) };
    if (input !== undefined && input !== null) request.input = structuredClone(input);
    if (changeConfiguration !== undefined && changeConfiguration !== null) request.configuration = structuredClone(changeConfiguration);
    return resolved.mechanic(structuredClone(configuration), request, { ...context });
  };
  return hostSession(send);
}

// The kernel's view of a session provider, over one send function (the generic
// provider call with the operation named): S2-S6.
export function hostSession(send) {
  return {
    // One session for one envelope's work; the answer names it.
    async open() {
      const result = await send('open');
      if (!object(result) || typeof result.session !== 'string' || result.session.length === 0)
        throw coded('HOST_SESSION_RESULT_INVALID:open');
      return result.session;
    },
    // A declared read on the session: declared-read-request.v1 in, declared-read-result.v1 out.
    async read(session, request) {
      const result = await send('read', session, request);
      if (!object(result) || !Array.isArray(result.recordsets))
        throw coded('DECLARED_READ_RESULT_INVALID:' + request?.readId);
      return result;
    },
    // A declared change on the session: the generic operation envelope in, the
    // provider's result envelope out, unchanged (S4).
    async change(session, envelope, configuration) {
      const result = await send('change', session, envelope, configuration);
      if (!object(result)) throw coded('HOST_SESSION_RESULT_INVALID:change');
      return result;
    },
    // The envelope's work on the session is over: the host reverts whatever it holds for it (S5).
    async settle(session) { await send('settle', session); },
    // The session's provider-side resources are released; the loop ends (S5).
    async close() { await send('close'); }
  };
}

// A declared change is one generic provider operation (S4): the provider the
// cell's binding names receives exactly {operation, input} under the binding's
// own configuration, and its result envelope is the call's result unchanged.
// The kernel interprets no change kind, receipt, transaction or grant; a
// provider's failure is the call's refusal.
export async function dispatchDeclaredChange(provider, configuration, operation, input) {
  const result = await provider(structuredClone(configuration ?? {}), { operation, input: structuredClone(input) });
  if (!object(result)) throw coded('DECLARED_CHANGE_RESULT_INVALID');
  return structuredClone(result);
}
