import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { processCredentials } from './released-credentials.mjs';

// The target language's admitted mechanic registry is declared authority. A Port
// that names a platform mechanic by `platformCapabilityId` carries no module
// path; the boot resolves the per-language implementation from the registry.
export const NODE_MECHANIC_REGISTRY_REF = 'kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json';
const registries = new Map();
const sdaBaseUrl = sdaRoot => pathToFileURL(String(sdaRoot).replace(/\\/g, '/').replace(/\/?$/, '/'));

function mergeRegistry(builtIn, host) {
  const merged = structuredClone(builtIn);
  for (const section of ['graphProviderProfiles', 'schedulerProviders', 'contractAdmissions', 'eventPorts', 'stateProjections', 'executionPatterns', 'overlayBindings', 'declaredProviders']) {
    const hostEntries = host?.[section];
    if (!Array.isArray(hostEntries)) continue;
    const target = Array.isArray(merged[section]) ? merged[section] : (merged[section] = []);
    const identity = section === 'schedulerProviders' || section === 'declaredProviders' ? 'providerProfileId'
      : section === 'overlayBindings' ? 'mechanicId'
      : section === 'graphProviderProfiles' ? 'profileId'
        : section === 'executionPatterns' ? 'patternType' : 'platformCapabilityId';
    const present = new Set(target.map(entry => entry?.[identity]));
    for (const entry of hostEntries) {
      const id = entry?.[identity];
      if (typeof id !== 'string' || id.length === 0 || present.has(id)) {
        throw new Error('PROVIDER_AUTHORITY_DUPLICATE:' + (typeof id === 'string' && id ? id : 'unknown'));
      }
      present.add(id);
      target.push(structuredClone(entry));
    }
  }
  if (typeof host?.providerModuleRoot === 'string' && typeof merged.providerModuleRoot !== 'string') {
    merged.providerModuleRoot = host.providerModuleRoot;
  }
  return merged;
}

export async function readNodeMechanicRegistry(sdaRoot, providerAuthorityPath = null) {
  const url = new URL(NODE_MECHANIC_REGISTRY_REF, sdaBaseUrl(sdaRoot));
  const key = providerAuthorityPath ? `${url.href}\0${path.resolve(providerAuthorityPath)}` : url.href;
  if (!registries.has(key)) {
    registries.set(key, (async () => {
      const builtIn = JSON.parse(await fs.readFile(url, 'utf8'));
      if (typeof providerAuthorityPath !== 'string' || providerAuthorityPath.length === 0) return builtIn;
      let host;
      try { host = JSON.parse(await fs.readFile(path.resolve(providerAuthorityPath), 'utf8')); }
      catch (error) { throw new Error('PROVIDER_AUTHORITY_NOT_FOUND:' + providerAuthorityPath, { cause: error }); }
      return mergeRegistry(builtIn, host);
    })());
  }
  return registries.get(key);
}

export async function resolvePlatformMechanic(binding, context) {
  return (await resolvePlatformBinding(binding, context))?.mechanic ?? null;
}

// The resolved mechanic with the registry entry that binds it. A kernel boot
// port has no binding of its own, so it takes the configuration the entry
// declares (declared-read port rule D12).
export async function resolvePlatformBinding(binding, context) {
  const platformCapabilityId = binding?.platformCapabilityId;
  if (typeof platformCapabilityId !== 'string' || platformCapabilityId.length === 0
    || typeof context?.sdaRoot !== 'string' || context.sdaRoot.length === 0) return null;
  const registry = await readNodeMechanicRegistry(context.sdaRoot, context.providerAuthorityPath);
  const entries = [...(registry.contractAdmissions ?? []), ...(registry.eventPorts ?? []), ...(registry.stateProjections ?? [])];
  // A `url-context` Port whose binding declares a provider authority is served
  // by the declared-authority reader: the carrier resolves the authority through
  // the declared data-access read and passes the invocation context, never a
  // repository path. Other `url-context` Ports keep the projected-loader shape.
  const declaredAuthorityBinding = typeof binding?.configuration?.providerAuthorityRef === 'string'
    && binding.configuration.providerAuthorityRef.length > 0;
  const entry = entries.find(candidate => candidate.platformCapabilityId === platformCapabilityId
    && candidate.kind === 'direct'
    && (candidate.invocation === 'configuration' || (candidate.invocation === 'url-context' && declaredAuthorityBinding))
    && typeof candidate.providerModule === 'string' && typeof candidate.providerExport === 'string');
  if (!entry) return null;
  const moduleRoot = typeof entry.providerModuleRoot === 'string'
    ? entry.providerModuleRoot
    : typeof registry.providerModuleRoot === 'string' ? registry.providerModuleRoot : '';
  const moduleUrl = path.isAbsolute(entry.providerModule)
    ? pathToFileURL(entry.providerModule)
    : path.isAbsolute(moduleRoot)
      ? pathToFileURL(path.resolve(moduleRoot, entry.providerModule))
      : new URL(moduleRoot + '/' + entry.providerModule, sdaBaseUrl(context.sdaRoot));
  const providerModule = await import(moduleUrl.href);
  const mechanic = typeof providerModule[entry.providerExport] === 'function' ? providerModule[entry.providerExport] : null;
  // A provider whose entry declares credentialPointers returns released
  // credentials at those pointers; they are registered before the result
  // reaches any cell, so no observation can carry them (C1).
  const pointers = Array.isArray(entry.credentialPointers) ? entry.credentialPointers.filter(item => typeof item === 'string') : [];
  if (mechanic === null) return null;
  if (pointers.length === 0) return { mechanic, entry };
  return { mechanic: async (...args) => {
    const result = await mechanic(...args);
    processCredentials.registerAt(result, pointers);
    return result;
  }, entry };
}

// The target's admitted scheduler provider profiles: every profile the graph
// overlay may bind resolves from the registry, exactly as the C# kernel's
// MechanicRegistry resolves its scheduler providers. A factory export builds
// one provider per carrier context, so occurrence and effect state stay
// invocation-owned. The registry is declared authority; no profile identity
// lives in code.
export async function resolveSchedulerProviders(sdaRoot, host = {}, providerAuthorityPath = null) {
  const registry = await readNodeMechanicRegistry(sdaRoot, providerAuthorityPath);
  const providers = {};
  for (const entry of registry.schedulerProviders ?? []) {
    if (entry === null || typeof entry !== 'object') continue;
    const { providerProfileId, providerModule, providerExport, factory } = entry;
    if (typeof providerProfileId !== 'string' || typeof providerModule !== 'string' || typeof providerExport !== 'string') {
      throw new Error('SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID');
    }
    const moduleRoot = typeof entry.providerModuleRoot === 'string'
      ? entry.providerModuleRoot
      : typeof registry.providerModuleRoot === 'string' ? registry.providerModuleRoot : '';
    const moduleUrl = path.isAbsolute(providerModule)
      ? pathToFileURL(providerModule)
      : path.isAbsolute(moduleRoot)
        ? pathToFileURL(path.resolve(moduleRoot, providerModule))
        : new URL(moduleRoot + '/' + providerModule, sdaBaseUrl(sdaRoot));
    const loaded = await import(moduleUrl.href);
    const exported = loaded[providerExport];
    if (typeof exported !== 'function') {
      throw new Error(`SEMANTIC_EXECUTION_GRAPH_PROVIDER_EXPORT_MISSING: '${providerExport}'`);
    }
    const provider = factory === true ? exported(host) : exported;
    if (typeof provider !== 'function') {
      throw new Error('SEMANTIC_EXECUTION_GRAPH_PROVIDER_FACTORY_INVALID:' + providerProfileId);
    }
    providers[providerProfileId] = provider;
  }
  return providers;
}
