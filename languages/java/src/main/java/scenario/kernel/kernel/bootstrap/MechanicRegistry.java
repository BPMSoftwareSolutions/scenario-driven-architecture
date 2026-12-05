package scenario.kernel.kernel.bootstrap;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.adapters.ProviderModules;
import scenario.kernel.platform.SemanticExecutionGraphScheduler;

/**
 * The Java target's admitted mechanic registry (python
 * {@code kernel/bootstrap/mechanic_registry.py}, csharp
 * {@code bootstrap/MechanicRegistry.cs}).
 *
 * <p>A Port that names a platform mechanic by {@code platformCapabilityId}
 * carries no module; the kernel resolves the Java implementation from the
 * registry, the built-in registry merged with the host's provider authority.
 * The registry is declared authority and this class only reads it: every entry
 * resolves through {@link ProviderModules}, so a host adds a profile, a port or
 * an overlay rule without an SDA change. The built-in registry is a default and
 * conformance catalog, not an allowlist (KV-011); a host entry whose identity the
 * registry already holds is a conflict ({@code PROVIDER_AUTHORITY_DUPLICATE}).
 */
public final class MechanicRegistry {
    public static final String MECHANIC_REGISTRY_REF =
        "kernel/semantic-authority/consumer/java-mechanic-registry.authority.v1.json";
    private static final List<String> SECTIONS = List.of(
        "graphProviderProfiles", "schedulerProviders", "contractAdmissions", "eventPorts", "stateProjections",
        "executionPatterns", "overlayBindings", "declaredProviders", "schedulerHostFactories");
    private static final Map<String, Map<String, Object>> REGISTRIES = new ConcurrentHashMap<>();

    /** A resolved mechanic with the registry entry that binds it. */
    public record Binding(ProviderModules.Export export, Map<String, Object> entry) {
        /** Invokes the mechanic with the generic envelope; released credentials are registered first (C1). */
        public Object invoke(Object... envelope) throws Exception {
            Object result = export.invoke(envelope);
            if (entry.get("credentialPointers") instanceof List<?> pointers && !pointers.isEmpty()) {
                ReleasedCredentials.PROCESS_CREDENTIALS.registerAt(result, pointers);
            }
            return result;
        }
    }

    private MechanicRegistry() {}

    /** The built-in registry merged with the host's provider authority, read once per process. */
    public static Map<String, Object> read(Path sdaRoot, Object providerAuthorityPath) {
        String key = sdaRoot + "\0" + (providerAuthorityPath == null ? "" : providerAuthorityPath);
        return REGISTRIES.computeIfAbsent(key, ignored -> {
            Map<String, Object> registry = document(sdaRoot.resolve(MECHANIC_REGISTRY_REF), "MECHANIC_REGISTRY_INVALID", null);
            if (providerAuthorityPath == null || String.valueOf(providerAuthorityPath).isEmpty()) return registry;
            Path host = Path.of(String.valueOf(providerAuthorityPath)).toAbsolutePath().normalize();
            return merge(registry, document(host, "PROVIDER_AUTHORITY_INVALID:" + host, "PROVIDER_AUTHORITY_NOT_FOUND:" + host));
        });
    }

    /** The host's sections joined to the built-in registry's; an identity both hold is refused. */
    public static Map<String, Object> merge(Map<String, Object> builtIn, Map<String, Object> host) {
        Map<String, Object> merged = DeclarationCache.copyJson(builtIn) instanceof Map<?, ?> copy ? cast(copy) : new LinkedHashMap<>();
        for (String section : SECTIONS) {
            if (!(host.get(section) instanceof List<?> hostEntries)) continue;
            String identity = identity(section);
            List<Object> target = merged.get(section) instanceof List<?> existing ? new ArrayList<>(existing) : new ArrayList<>();
            Set<String> present = new LinkedHashSet<>();
            for (Object entry : target) {
                if (entry instanceof Map<?, ?> map && map.get(identity) instanceof String id) present.add(id);
            }
            for (Object entry : hostEntries) {
                if (!(entry instanceof Map<?, ?> map)) continue;
                String id = map.get(identity) instanceof String text && !text.isEmpty() ? text : null;
                if (id == null || !present.add(id)) {
                    throw new IllegalStateException("PROVIDER_AUTHORITY_DUPLICATE:" + (id == null ? "unknown" : id));
                }
                target.add(DeclarationCache.copyJson(entry));
            }
            merged.put(section, target);
        }
        if (host.get("providerModuleRoot") instanceof String root && !(merged.get("providerModuleRoot") instanceof String)) {
            merged.put("providerModuleRoot", root);
        }
        return merged;
    }

    /**
     * The direct mechanic a binding names, or null when the registry binds none.
     * A kernel boot port has no binding of its own, so it takes the configuration
     * its entry declares (declared-read port rule D12).
     */
    public static Binding resolvePlatformBinding(
        Map<String, Object> binding, Map<String, Object> registry, String invocation, Path sdaRoot
    ) {
        if (!"configuration".equals(invocation) && !"effects".equals(invocation)) return null;
        if (!(binding.get("platformCapabilityId") instanceof String capabilityId) || capabilityId.isEmpty()) return null;
        List<String> sections = "effects".equals(invocation)
            ? List.of("eventPorts") : List.of("contractAdmissions", "eventPorts", "stateProjections");
        for (String section : sections) {
            for (Object raw : list(registry.get(section))) {
                if (!(raw instanceof Map<?, ?> map)) continue;
                Map<String, Object> entry = cast(map);
                if (capabilityId.equals(entry.get("platformCapabilityId")) && "direct".equals(entry.get("kind"))
                    && invocation.equals(entry.get("invocation")) && entry.get("providerModule") instanceof String
                    && entry.get("providerExport") instanceof String) {
                    ProviderModules.Export export = ProviderModules.export(entry, moduleRoot(registry), sdaRoot);
                    if (export != null) return new Binding(export, entry);
                }
            }
        }
        return null;
    }

    /** Every declared effect port bound to its export; context and options remain invocation-owned. */
    public static Map<String, Binding> resolveEffectPorts(Map<String, Object> registry, Path sdaRoot) {
        Map<String, Binding> ports = new LinkedHashMap<>();
        for (Object raw : list(registry.get("eventPorts"))) {
            if (!(raw instanceof Map<?, ?> map) || !"effects".equals(map.get("invocation"))) continue;
            Map<String, Object> entry = cast(map);
            Binding binding = resolvePlatformBinding(entry, registry, "effects", sdaRoot);
            Object identity = entry.get("platformCapabilityId");
            if (binding == null || !(identity instanceof String id) || ports.containsKey(id)) {
                throw new IllegalStateException("PLATFORM_EFFECT_DECLARATION_INVALID");
            }
            ports.put(id, binding);
        }
        return ports;
    }

    /**
     * Every declared scheduler provider profile, resolved per invocation. A
     * factory export builds one provider per invocation, so per-run provider
     * state does not leak between runs.
     */
    public static Map<String, SemanticExecutionGraphScheduler.Provider> resolveSchedulerProviders(
        Map<String, Object> registry, Map<String, Object> host, Path sdaRoot
    ) throws Exception {
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
        // Only the admitted host registry can supply a missing factory dependency.
        // Keep the original delivery lifetime and never override a carrier binding.
        Map<String, Object> supplied = new LinkedHashMap<>(host == null ? Map.of() : host);
        for (Object raw : list(registry.get("schedulerHostFactories"))) {
            if (!(raw instanceof Map<?, ?> map) || !(map.get("member") instanceof String member)
                    || member.isBlank() || supplied.containsKey(member)) {
                throw new IllegalStateException("SCHEDULER_HOST_BINDING_INVALID");
            }
            Map<String, Object> entry = cast(map);
            ProviderModules.Export factory = ProviderModules.export(entry, moduleRoot(registry), sdaRoot);
            if (factory == null) throw new IllegalStateException("SCHEDULER_HOST_FACTORY_MISSING:" + member);
            Object value = factory.invoke(new LinkedHashMap<>(supplied), entry.get("configuration"));
            if (value == null) throw new IllegalStateException("SCHEDULER_HOST_FACTORY_INVALID:" + member);
            supplied.put(member, value);
        }
        for (Object raw : list(registry.get("schedulerProviders"))) {
            if (!(raw instanceof Map<?, ?> map)) continue;
            Map<String, Object> entry = cast(map);
            if (!(entry.get("providerProfileId") instanceof String profileId) || !(entry.get("providerModule") instanceof String)
                || !(entry.get("providerExport") instanceof String exportName)) {
                throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID");
            }
            ProviderModules.Export export = ProviderModules.export(entry, moduleRoot(registry), sdaRoot);
            if (export == null) throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_EXPORT_MISSING:" + exportName);
            SemanticExecutionGraphScheduler.Provider provider;
            if (Boolean.TRUE.equals(entry.get("factory"))) {
                Object created = export.invoke(supplied);
                if (!(created instanceof SemanticExecutionGraphScheduler.Provider factoryProvider)) {
                    throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_FACTORY_INVALID:" + profileId);
                }
                provider = factoryProvider;
            } else {
                provider = (input, context) -> {
                    Object result = export.invoke(input, context);
                    return result instanceof SemanticExecutionGraphScheduler.ProviderOutcome outcome
                        ? outcome : new SemanticExecutionGraphScheduler.ProviderOutcome(result);
                };
            }
            providers.put(profileId, provider);
        }
        return providers;
    }

    /**
     * The registry entries whose module or export does not resolve to a public
     * Java declaration: a static method, or the module's own class for a type
     * export. An empty list means every entry the registry declares is
     * realizable by this kernel.
     */
    public static List<String> unresolvedEntries(Map<String, Object> registry, Path sdaRoot) {
        List<String> unresolved = new ArrayList<>();
        for (String section : List.of("graphProviderProfiles", "runtimeSupportImports", "schedulerProviders",
            "executionPatterns", "contractAdmissions", "eventPorts", "stateProjections", "evidenceEvaluators")) {
            for (Object raw : list(registry.get(section))) {
                if (!(raw instanceof Map<?, ?> map) || !(map.get("providerModule") instanceof String module)) continue;
                Object exportName = map.get("providerExport") != null ? map.get("providerExport") : map.get("name");
                String label = section + ":" + module + "#" + exportName;
                try {
                    Class<?> type = ProviderModules.load(module, moduleRoot(registry), null, sdaRoot);
                    boolean typeExport = type.getSimpleName().equals(exportName) && java.lang.reflect.Modifier.isPublic(type.getModifiers());
                    if (!typeExport && (!(exportName instanceof String name) || ProviderModules.Export.of(type, name) == null)) {
                        unresolved.add(label);
                    }
                } catch (IllegalStateException missing) {
                    unresolved.add(label + " (" + missing.getMessage() + ")");
                }
            }
        }
        return unresolved;
    }

    public static String moduleRoot(Map<String, Object> registry) {
        return registry != null && registry.get("providerModuleRoot") instanceof String root ? root : null;
    }

    private static String identity(String section) {
        return switch (section) {
            case "schedulerProviders", "declaredProviders" -> "providerProfileId";
            case "schedulerHostFactories" -> "member";
            case "overlayBindings" -> "mechanicId";
            case "graphProviderProfiles" -> "profileId";
            case "executionPatterns" -> "patternType";
            default -> "platformCapabilityId";
        };
    }

    private static Map<String, Object> document(Path path, String invalid, String missing) {
        Object parsed;
        try {
            parsed = JsonDocuments.read(path);
        } catch (java.io.IOException error) {
            throw new IllegalStateException(missing == null ? invalid : missing);
        } catch (RuntimeException error) {
            throw new IllegalStateException(invalid);
        }
        if (!(parsed instanceof Map<?, ?> map)) throw new IllegalStateException(invalid);
        return cast(map);
    }

    private static List<?> list(Object value) {
        return value instanceof List<?> items ? items : List.of();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }
}
