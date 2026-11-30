package scenario.kernel.platform;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import scenario.kernel.kernel.bootstrap.AuthorityRead;
import scenario.kernel.kernel.bootstrap.DeclarationCache;
import scenario.kernel.kernel.bootstrap.DeclaredOperationCarrier;
import scenario.kernel.kernel.bootstrap.DeclaredReadPort;
import scenario.kernel.kernel.bootstrap.DeliveryRead;
import scenario.kernel.kernel.bootstrap.DeliveryScope;
import scenario.kernel.kernel.bootstrap.MechanicRegistry;

/**
 * The kernel's built-in provider-requirements port (provider requirements Q1;
 * python {@code platform/provider_requirements_provider.py}, csharp
 * {@code bootstrap/ProviderRequirementsProvider.cs}).
 *
 * <p>Bound through the built-in registry's overlay rule,
 * sda-kernel-provider-requirements.v1 answers what a capability's plan binds
 * before anything executes it: the kernel compiles the capability exactly as a
 * delivery does, through the declared graph runner on the invoking delivery's
 * declared reads (D17), and stops at the compiled plan as the compile-only verb
 * does, so no cell runs and no effect happens. It realizes the plan's overlay
 * with the rules a delivery realizes it with: the runner's execution
 * configuration, read and never invoked, and the registry's rules (D15). The
 * answer is provider-requirements.v1. Outside a delivery's carrier there are no
 * reads to compile on, and the port refuses.
 */
public final class ProviderRequirementsProvider {
    private static final String STOP_MEMBER = "canonicalGraph";
    /** What the compile reaches of the carrier's host: its effect seams and authorities. */
    private static final List<String> CARRIED_HOST_MEMBERS =
        List.of("effectContext", "resolveDeclaredApplication", "executeDeclaredChange", "providerAuthorityPath");

    private ProviderRequirementsProvider() {}

    public static SemanticExecutionGraphScheduler.Provider createProviderRequirementsProvider(Map<String, Object> host) {
        Map<String, Object> resolved = host == null ? Map.of() : host;
        return (input, context) -> {
            Path sdaRoot = sdaRoot(resolved);
            if (!(resolved.get("declaredReads") instanceof DeclaredReadPort.DeclaredReads reads) || sdaRoot == null) {
                throw new IllegalStateException("PROVIDER_REQUIREMENTS_NOT_BOUND");
            }
            Map<String, Object> request = DeliveryScope.admitBySchema(sdaRoot,
                DeliveryScope.PROVIDER_REQUIREMENTS_REQUEST_SCHEMA, input, "PROVIDER_REQUIREMENTS_REQUEST_INVALID");
            return new SemanticExecutionGraphScheduler.ProviderOutcome(providerRequirements(request, resolved, reads, sdaRoot));
        };
    }

    /** The capability's provider requirements (provider-requirements.v1). */
    static Map<String, Object> providerRequirements(
        Map<String, Object> request, Map<String, Object> host, DeclaredReadPort.DeclaredReads reads, Path sdaRoot
    ) throws Exception {
        String capabilityId = String.valueOf(request.get("capabilityId"));
        Object authorityPath = host.get("providerAuthorityPath");
        Map<String, Object> delivery = DeliveryRead.readExecutionDelivery(reads);
        String target = delivery.get("defaultTarget") instanceof String declared ? declared : null;
        Map<String, Object> selection = new LinkedHashMap<>();
        selection.put("capabilityId", capabilityId);
        if (target != null) selection.put("target", target);
        if (request.get("namespaceId") != null) selection.put("namespaceId", request.get("namespaceId"));
        AuthorityRead.Bundle bundle = AuthorityRead.readAuthority(reads, selection, false, "closure", false, null, null);
        if (bundle.graphSource() == null) throw new IllegalStateException("DECLARED_GRAPH_SOURCE_MISSING:" + capabilityId);
        Map<String, Object> graphSource = cast(DeclarationCache.copyJson(bundle.graphSource()));
        graphSource.put("input", null);
        DeclaredOperationCarrier.CarrierContext carrier = new DeclaredOperationCarrier.CarrierContext(sdaRoot, reads);
        carrier.deliveryTarget = target;
        for (String member : CARRIED_HOST_MEMBERS) {
            if (host.get(member) != null) carrier.host.put(member, host.get(member));
        }
        carrier.mechanics = bundle.mechanics();
        // The compile-only stop: the carrier returns once the running state
        // carries the compiled plan, so no later operation runs.
        carrier.stopWhen = state -> state instanceof Map<?, ?> map && map.get(STOP_MEMBER) instanceof Map<?, ?>;
        carrier.invocationChain = List.of(capabilityId);
        carrier.providerAuthorityPath = authorityPath;
        Object compiled = DeclaredOperationCarrier.executeDeclaredCapability(
            DeclaredOperationCarrier.DECLARED_GRAPH_RUNNER, graphSource, carrier);
        Map<?, ?> plan = compiled instanceof Map<?, ?> map ? map : Map.of();
        if (!(plan.get(STOP_MEMBER) instanceof Map<?, ?> graph)
            || !(plan.get("canonicalGraphDigest") instanceof String digest) || digest.isEmpty()) {
            throw new IllegalStateException("CAPABILITY_PLAN_NOT_COMPILED");
        }
        Map<String, Object> configuration =
            DeclaredOperationCarrier.readExecutionConfiguration(DeclaredOperationCarrier.DECLARED_GRAPH_RUNNER, carrier);
        if (configuration == null) configuration = Map.of();
        Map<String, Object> registry = MechanicRegistry.read(sdaRoot, authorityPath);
        Map<String, Object> overlay;
        if (plan.get("realizationOverlay") instanceof Map<?, ?> declaredOverlay) {
            overlay = cast(declaredOverlay);
        } else {
            Map<String, Object> rules = new LinkedHashMap<>();
            if (registry.get("overlayBindings") instanceof List<?> declaredRules) rules.put("declaredOverlayBindings", declaredRules);
            overlay = SemanticExecutionGraphExecutionProvider.realizeOverlay(cast(graph), digest, configuration, rules);
        }
        if (overlay == null) throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_OVERLAY_MISSING");
        List<Map<String, Object>> bindings = new ArrayList<>();
        Set<String> bound = new TreeSet<>();
        for (Object item : list(overlay.get("providerBindings"))) {
            Map<String, Object> binding = cast(item);
            Map<String, Object> answered = new LinkedHashMap<>();
            for (String member : List.of("slotId", "cellId", "mechanicId", "providerProfileId")) answered.put(member, binding.get(member));
            bindings.add(answered);
            bound.add(String.valueOf(binding.get("providerProfileId")));
        }
        List<Object> declared = new ArrayList<>(list(configuration.get("providers")));
        declared.addAll(list(registry.get("declaredProviders")));
        Set<Object> kernelProvided = new java.util.HashSet<>();
        for (Object entry : list(registry.get("schedulerProviders"))) {
            if (entry instanceof Map<?, ?> provider) kernelProvided.add(provider.get("providerProfileId"));
        }
        List<Map<String, Object>> providers = new ArrayList<>();
        for (String providerProfileId : bound) {
            Set<String> languages = new TreeSet<>();
            for (Object entry : declared) {
                if (entry instanceof Map<?, ?> provider && providerProfileId.equals(provider.get("providerProfileId"))
                    && provider.get("language") instanceof String language && !language.isEmpty()) {
                    languages.add(language);
                }
            }
            Map<String, Object> answered = new LinkedHashMap<>();
            answered.put("providerProfileId", providerProfileId);
            answered.put("languages", new ArrayList<>(languages));
            answered.put("kernelProvided", kernelProvided.contains(providerProfileId));
            providers.add(answered);
        }
        Map<String, Object> answer = new LinkedHashMap<>();
        answer.put("capabilityId", capabilityId);
        answer.put("canonicalGraphDigest", digest);
        answer.put("bindings", bindings);
        answer.put("providers", providers);
        return answer;
    }

    private static Path sdaRoot(Map<String, Object> host) {
        Object root = host.get("sdaRoot");
        if (root instanceof Path path) return path;
        return root instanceof String text && !text.isEmpty() ? Path.of(text) : null;
    }

    private static List<?> list(Object value) {
        return value instanceof List<?> items ? items : List.of();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }
}
