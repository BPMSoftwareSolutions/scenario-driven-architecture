import { dispatchDeclaredChange, resolveHostSession } from "../../src/kernel/bootstrap/host-session.mjs";

// Generic declared-change graph mechanic (profile sda-declared-change-graph-provider.v1):
// the cell's binding configuration and its input go to the host's change
// provider through the generic dispatch, with the provider profile id as the
// operation, and the provider's result envelope is the outcome, unchanged. The
// kernel interprets no change kind, grant or receipt (KV-001; host-session port
// S4). With no change provider bound the host session refuses
// HOST_SESSION_PORT_NOT_BOUND:change.
export function createDeclaredChangeProvider(host = {}) {
  return async function changeDeclared(input, context) {
    const session = await resolveHostSession({ sdaRoot: host.sdaRoot, providerAuthorityPath: host.providerAuthorityPath });
    const configuration = context?.configuration?.binding?.configuration ?? context?.configuration;
    const result = await dispatchDeclaredChange(
      (changeConfiguration, envelope) => session.change(undefined, envelope, changeConfiguration),
      configuration, context?.providerProfileId, input);
    return { outcomeValue: result };
  };
}
