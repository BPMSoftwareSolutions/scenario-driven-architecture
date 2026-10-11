import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// The target language's admitted mechanic registry is declared authority. A Port
// that names a platform mechanic by `platformCapabilityId` carries no module
// path; the boot resolves the per-language implementation from the registry.
export const NODE_MECHANIC_REGISTRY_REF = 'kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json';
const registries = new Map();
const sdaBaseUrl = sdaRoot => pathToFileURL(String(sdaRoot).replace(/\\/g, '/').replace(/\/?$/, '/'));

export async function readNodeMechanicRegistry(sdaRoot) {
  const url = new URL(NODE_MECHANIC_REGISTRY_REF, sdaBaseUrl(sdaRoot));
  if (!registries.has(url.href)) registries.set(url.href, fs.readFile(url, 'utf8').then(text => JSON.parse(text)));
  return registries.get(url.href);
}

export async function resolvePlatformMechanic(binding, context) {
  const platformCapabilityId = binding?.platformCapabilityId;
  if (typeof platformCapabilityId !== 'string' || platformCapabilityId.length === 0
    || typeof context?.sdaRoot !== 'string' || context.sdaRoot.length === 0) return null;
  const registry = await readNodeMechanicRegistry(context.sdaRoot);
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
  const moduleRoot = typeof registry.providerModuleRoot === 'string' ? registry.providerModuleRoot : '';
  const providerModule = await import(new URL(moduleRoot + '/' + entry.providerModule, sdaBaseUrl(context.sdaRoot)).href);
  return typeof providerModule[entry.providerExport] === 'function' ? providerModule[entry.providerExport] : null;
}

// The target's admitted scheduler provider profiles: every profile the graph
// overlay may bind resolves from the registry, exactly as the C# kernel's
// MechanicRegistry resolves its scheduler providers. A factory export builds
// one provider per carrier context, so occurrence and effect state stay
// invocation-owned. The registry is declared authority; no profile identity
// lives in code.
export async function resolveSchedulerProviders(sdaRoot, host = {}) {
  const registry = await readNodeMechanicRegistry(sdaRoot);
  const providers = {};
  for (const entry of registry.schedulerProviders ?? []) {
    if (entry === null || typeof entry !== 'object') continue;
    const { providerProfileId, providerModule, providerExport, factory } = entry;
    if (typeof providerProfileId !== 'string' || typeof providerModule !== 'string' || typeof providerExport !== 'string') {
      throw new Error('SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID');
    }
    const moduleRoot = typeof registry.providerModuleRoot === 'string' ? registry.providerModuleRoot : '';
    const loaded = await import(new URL(moduleRoot + '/' + providerModule, sdaBaseUrl(sdaRoot)).href);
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
