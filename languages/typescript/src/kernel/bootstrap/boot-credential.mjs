import { invokeSecretVault } from '../../../runtimes/node/secret-vault-provider.mjs';
import { createGovernedEffectContext } from '../../../runtimes/node/native-mechanic-primitives.mjs';
import { CREDENTIAL_STORE_REALIZATION_MECHANIC_ID, resolveCredentialStoreRealization, resolveCredentialVaultLocators } from './credential-realization.mjs';

// The kernel boot's own credential ground. The boot's database connection is
// opened with a connection string that resolves from the declared credential
// vault through the host realization -- the same provider body and the same
// key custody the declared vault Port uses (docs/vault-manager-capabilities.md
// §3/§4: store/apply, no reveal). This is resolver (0) boot code
// (docs/transistor-model.md corollary 2): the reference name, the store locator
// and the realization profile/module/export are non-secret boot configuration,
// and the OS keystore releases the key into the process for the lifetime of the
// connect boundary only.
//
// Nothing here is a capability and nothing here is a Port operation: the boot
// consumes the credential at the connect boundary and discards the binding. The
// credential never reaches process.env, an observation, a child process, a
// result or retained evidence. A sealed or absent entry fails closed with the
// declared refusal (VAULT_SEALED / CREDENTIAL_NOT_AVAILABLE); there is no
// environment fallback.
export const KERNEL_BOOT_CREDENTIAL_CAPABILITY_ID = 'sda-kernel-boot';
export const KERNEL_BOOT_CREDENTIAL_ENDPOINT_DIGEST = 'sda-kernel-boot-database-ground';
export const KERNEL_BOOT_CREDENTIAL_EFFECT_SCOPE = 'kernel-boot-database-connection';
export const KERNEL_BOOT_CREDENTIAL_INJECTION_RULE_ID = 'sda-kernel-boot-credential-reference.v1';

function bootVaultConfiguration({ referenceName, storeLocator, maximumSecretBytes }) {
  return {
    operation: 'apply',
    storeLocator,
    maximumSecretBytes,
    allowedReferenceNames: [referenceName],
    referencePolicy: [{
      referenceName,
      requestingCapabilityIds: [KERNEL_BOOT_CREDENTIAL_CAPABILITY_ID],
      endpointAuthorityDigests: [KERNEL_BOOT_CREDENTIAL_ENDPOINT_DIGEST],
      effectScopes: [KERNEL_BOOT_CREDENTIAL_EFFECT_SCOPE],
      lifetimeMilliseconds: 600000,
      injectionRule: { id: KERNEL_BOOT_CREDENTIAL_INJECTION_RULE_ID, headerName: 'x-sda-kernel-boot-credential' }
    }]
  };
}

function realizationConfiguration(realization) {
  const providerProfileId = realization?.providerProfileId;
  return {
    overlayBindings: [{ mechanicId: CREDENTIAL_STORE_REALIZATION_MECHANIC_ID, providerProfileId,
      implementationRef: providerProfileId }],
    providers: [{ providerProfileId, module: realization?.module, export: realization?.export, factory: true }]
  };
}

// Release one vault-held credential into the boot's connect boundary. The
// realization is resolved through the ordinary provider-profile path (the same
// `resolveCredentialStoreRealization` the declared Port bindings use); the
// vault apply binds the one-use credential to a private effect context that is
// discarded when this function returns.
export async function releaseBootCredential({ referenceName, vault, sdaRoot } = {}) {
  if (typeof referenceName !== 'string' || referenceName.length === 0) throw new Error('BOOT_CREDENTIAL_REFERENCE_REQUIRED');
  const realization = await resolveCredentialStoreRealization(realizationConfiguration(vault?.realization), { sdaRoot });
  const effectContext = createGovernedEffectContext({ credentialStoreRealization: realization });
  const configuration = resolveCredentialVaultLocators(bootVaultConfiguration({
    referenceName, storeLocator: vault?.storeLocator, maximumSecretBytes: vault?.maximumSecretBytes }));
  const evidence = await invokeSecretVault(configuration, {
    credentialReference: referenceName,
    invocationIdentity: KERNEL_BOOT_CREDENTIAL_CAPABILITY_ID,
    requestingCapabilityId: KERNEL_BOOT_CREDENTIAL_CAPABILITY_ID,
    endpointAuthorityDigest: KERNEL_BOOT_CREDENTIAL_ENDPOINT_DIGEST,
    effectScope: KERNEL_BOOT_CREDENTIAL_EFFECT_SCOPE
  }, { sdaRoot }, effectContext);
  if (evidence?.disposition !== 'CREDENTIAL_BOUND') {
    throw new Error(evidence?.disposition === 'VAULT_SEALED' ? 'VAULT_SEALED' : 'CREDENTIAL_NOT_AVAILABLE');
  }
  const binding = effectContext.credentialBindings.get(evidence.opaqueBindingId);
  if (!binding || typeof binding.credential !== 'string' || binding.credential.length === 0) {
    throw new Error('CREDENTIAL_NOT_AVAILABLE');
  }
  return binding.credential;
}
