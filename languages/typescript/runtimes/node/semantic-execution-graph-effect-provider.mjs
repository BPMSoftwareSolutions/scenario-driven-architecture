import { bindExternalCredentialReference } from "./external-credential-reference-binding-provider.mjs";
import { observeGovernedHttpExchange } from "./governed-http-exchange-provider.mjs";
import { observeGovernedFilesystemOutput } from "./governed-filesystem-output-provider.mjs";
import { invokeSecretVault } from "./secret-vault-provider.mjs";
import { invokePlatformEffectMechanic } from "./platform-effect-provider.mjs";
import { createGovernedEffectContext } from "./native-mechanic-primitives.mjs";

// Scheduler-shaped platform-effect provider, symmetric to the pure factory and
// the declared-read provider. It dispatches the cell's declared mechanic to the
// platform effect ports and mechanics and returns `{ outcomeValue }`. This is
// the effect dispatch that previously existed only as a closure inside
// admitted-consumer-platform.mjs#graphProviders.
const PLATFORM_EFFECT_PORTS = new Map([
  ["sda-external-credential-reference-binding-port.v1", bindExternalCredentialReference],
  ["sda-governed-http-exchange-port.v1", observeGovernedHttpExchange],
  ["sda-governed-filesystem-output-port.v1", observeGovernedFilesystemOutput],
  ["sda-credential-vault-port.v1", invokeSecretVault]
]);

export function createPlatformEffectProvider(host = {}) {
  const effectContextOverrides = host.effectContextOverrides;
  const effectContext = host.effectContext ?? createGovernedEffectContext(effectContextOverrides);
  if (host.effectContext !== undefined && effectContextOverrides !== undefined && effectContextOverrides !== null) {
    Object.assign(effectContext, effectContextOverrides);
  }
  return async function invokePlatformEffect(input, context) {
    const binding = context?.configuration?.binding;
    const mechanicId = binding?.platformCapabilityId ?? context?.authorityId;
    const configuration = binding?.configuration ?? context?.configuration ?? {};
    const port = host.effects?.[mechanicId] ?? PLATFORM_EFFECT_PORTS.get(mechanicId);
    if (port) {
      const outcomeValue = await port(configuration, input, { ...context, ...host, rootInput: context?.rootInput }, effectContext);
      return { outcomeValue };
    }
    const operationKind = configuration.operationKind;
    return {
      outcomeValue: await invokePlatformEffectMechanic(operationKind ?? mechanicId, {
        bindingUrl: host.bindingUrl ?? context?.bindingUrl,
        input,
        configuration,
        options: host
      })
    };
  };
}
