import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { observationBounds } from './observation-channel.mjs';

// Boot configuration: the delivery's own database ground. This is resolver (0)
// boot config (docs/transistor-model.md corollary 2), not declared capability
// meaning. The kernel names one vault credential reference for the connection
// string -- `DB_CONNECTION_STRING` -- and the string itself resolves from the
// declared credential vault at boot through the host realization before the
// connect boundary opens (credential-realization.mjs / boot-credential.mjs).
// There is no connection environment variable: the secret never lives in the
// process environment, and the boot never falls back to one. The store locator,
// the realization profile/module/export and the read bounds are non-secret boot
// configuration; the key stays in the OS keystore. The kernel resolves its own
// root from this module's location.
export const SDA_KERNEL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
// The members a boot file no longer carries: the retired connection environment
// variable, and every data source, credential, row limit and change mode, which
// are the host provider's own configuration (ADR-0020). A file that names one is
// refused whole. The list is the boot's own: the file is read before any declared
// root is trusted, and an installed closure carries no schema directory.
const RETIRED_BOOT_MEMBERS = Object.freeze(['connectionEnvironmentVariable', 'connectionCredentialReference',
  'connectionString', 'dataSource', 'queryRowLimit', 'declaredChangeMode']);
export const DEFAULT_CONNECTION_CREDENTIAL_REFERENCE = 'DB_CONNECTION_STRING';
export const DEFAULT_CREDENTIAL_VAULT_STORE_LOCATOR = '%LOCALAPPDATA%\\sfx\\vault';
export const DEFAULT_CREDENTIAL_VAULT_MAXIMUM_SECRET_BYTES = 8192;
export const DEFAULT_CREDENTIAL_STORE_REALIZATION = Object.freeze({
  providerProfileId: 'windows-credential-store-provider',
  module: 'languages/typescript/runtimes/node/windows-credential-store-provider.mjs',
  export: 'createWindowsCredentialStoreRealization'
});
export const DEFAULT_QUERY_ROW_LIMIT = 1000;
export const DEFAULT_REQUEST_TIMEOUT_MS = 600000;

function credentialVaultConfiguration(declared = {}) {
  const realization = DEFAULT_CREDENTIAL_STORE_REALIZATION;
  const declaredRealization = declared.credentialStoreRealization;
  return {
    locatorBindings: declared.credentialVaultLocatorBindings ?? {},
    storeLocator: typeof declared.credentialVaultStoreLocator === 'string'
      ? declared.credentialVaultStoreLocator : DEFAULT_CREDENTIAL_VAULT_STORE_LOCATOR,
    maximumSecretBytes: Number.isInteger(declared.credentialVaultMaximumSecretBytes)
      ? declared.credentialVaultMaximumSecretBytes : DEFAULT_CREDENTIAL_VAULT_MAXIMUM_SECRET_BYTES,
    realization: {
      providerProfileId: typeof declaredRealization?.providerProfileId === 'string'
        ? declaredRealization.providerProfileId : realization.providerProfileId,
      module: typeof declaredRealization?.module === 'string' ? declaredRealization.module : realization.module,
      export: typeof declaredRealization?.export === 'string' ? declaredRealization.export : realization.export
    }
  };
}

export function readKernelBootConfiguration() {
  return { sdaRoot: SDA_KERNEL_ROOT,
    connectionCredentialReference: DEFAULT_CONNECTION_CREDENTIAL_REFERENCE,
    credentialVault: credentialVaultConfiguration(),
    providerAuthorityPath: null,
    queryRowLimit: DEFAULT_QUERY_ROW_LIMIT, requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
    // The governed declared-change execution class defaults to the proof mode:
    // the change is fully executed and rolled back. An operator opts a host
    // into durable installs with `declaredChangeMode: "install"`; the change
    // admission still authorizes the writer either way.
    declaredChangeMode: 'preflight' };
}

// A lifecycle caller may still supply a boot file; only the keys above are boot
// config, and a relative `sdaRoot` resolves against the file. A file that still
// names a connection environment variable is rejected: the retired env contract
// is not a lookalike the boot will honor. Unknown keys are not retained: a
// former database checkout path has no boot meaning.
export async function readRuntimeConfiguration(configurationFile) {
  if (configurationFile === undefined) return readKernelBootConfiguration();
  const configFile = path.resolve(configurationFile);
  const declared = JSON.parse(await fs.readFile(configFile, 'utf8'));
  if (declared === null || typeof declared !== 'object' || Array.isArray(declared)) throw new Error('RUNTIME_CONFIGURATION_REJECTED');
  if (declared.configurationType !== 'sfx-database-memory-runtime.v1') throw new Error('RUNTIME_CONFIGURATION_REJECTED');
  // The retired members (the connection environment variable, and every data
  // source, credential, row limit and change mode: ADR-0020) refuse the file.
  if (RETIRED_BOOT_MEMBERS.some(member => Object.hasOwn(declared, member))) throw new Error('RUNTIME_CONFIGURATION_REJECTED');
  const config = readKernelBootConfiguration();
  if (typeof declared.sdaRoot === 'string') config.sdaRoot = path.resolve(path.dirname(configFile), declared.sdaRoot);
  config.credentialVault = credentialVaultConfiguration(declared);
  if (typeof declared.providerAuthorityPath === 'string' && declared.providerAuthorityPath.length > 0) {
    config.providerAuthorityPath = path.resolve(path.dirname(configFile), declared.providerAuthorityPath);
  }
  // The read bounds are integers, as every kernel reads them; anything else
  // refuses the file.
  for (const key of ['requestTimeoutMs']) {
    if (declared[key] === undefined) continue;
    if (!Number.isInteger(declared[key])) throw new Error('RUNTIME_CONFIGURATION_REJECTED');
    config[key] = declared[key];
  }
  if (declared.observation !== undefined) config.observation = observationBounds(declared.observation);
  if (declared.resident !== undefined) config.resident = residentBounds(declared.resident);
  return config;
}

// The resident delivery's bounds are host data: how many tagged envelopes a
// resident kernel serves at once (R2), and how many detached deliveries it
// holds, pending or running (R4; none unless the host declares them). An absent
// member keeps its default; an unknown member, or one that is not an integer
// within its range, rejects the configuration.
const RESIDENT_BOUND_RANGES = Object.freeze({ concurrentEnvelopes: [1, 64], detachedDeliveries: [0, 256] });
export const DEFAULT_RESIDENT_BOUNDS = Object.freeze({ concurrentEnvelopes: 1, detachedDeliveries: 0 });

export function residentBounds(declared) {
  if (declared === null || typeof declared !== 'object' || Array.isArray(declared)
    || !Object.keys(declared).every(key => Object.hasOwn(RESIDENT_BOUND_RANGES, key)))
    throw new Error('RUNTIME_CONFIGURATION_REJECTED');
  const bounds = { ...DEFAULT_RESIDENT_BOUNDS };
  for (const [key, [minimum, maximum]] of Object.entries(RESIDENT_BOUND_RANGES)) {
    if (declared[key] === undefined) continue;
    if (!Number.isInteger(declared[key]) || declared[key] < minimum || declared[key] > maximum)
      throw new Error('RUNTIME_CONFIGURATION_REJECTED');
    bounds[key] = declared[key];
  }
  return Object.freeze(bounds);
}
