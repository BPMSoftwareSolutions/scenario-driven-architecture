package scenario.kernel.kernel.bootstrap;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Predicate;
import scenario.kernel.platform.SemanticExecutionGraphScheduler;

/**
 * The kernel carrier's declared-operation resolver (python
 * {@code kernel/bootstrap/declared_operation_carrier.py}, csharp
 * {@code bootstrap/DeclaredOperationCarrier.cs}).
 *
 * <p>Executes a capability's declared execution authority as a sequence of
 * declared operations: a platform mechanic, resolved through the registry by the
 * generic resolver, transforms the running state, and a composed scenario runs
 * its own declared operations with that state. State is threaded exactly as the
 * declared authority orders it. A port binding that names an estate provider
 * module is refused: the estate is not a resolver.
 *
 * <p>Every read goes through the delivery's {@link DeclaredReadPort.DeclaredReads}
 * (ADR-0020, D17); the carrier hands a port no session, data access or query.
 */
public final class DeclaredOperationCarrier {
    /**
     * The capability that compiles and runs a delivered capability's graph
     * source: every delivery runs through it.
     */
    public static final String DECLARED_GRAPH_RUNNER = "run-declared-graph";

    private DeclaredOperationCarrier() {}

    /** Observes the running state after each port: the state, the operation and its binding. */
    @FunctionalInterface
    public interface StateObserver {
        void observe(Object state, Map<String, Object> operation, Map<String, Object> binding);
    }

    /** The invocation context the carrier threads through declared operations. */
    public static final class CarrierContext {
        public final Path sdaRoot;
        public final DeclaredReadPort.DeclaredReads reads;
        public String deliveryTarget;
        public StateObserver onState;
        public Consumer<Map<String, Object>> onTestimony;
        /** The parent invocation's raw observation sink, forwarded to request-named nested invocations. */
        public Consumer<Map<String, Object>> onObservation;
        /** The invocation identity this carrier's graph execution uses instead of the scheduler default. */
        public String rootExecutionId;
        /** The boot's host members every scheduler provider factory receives. */
        public Map<String, Object> host = new LinkedHashMap<>();
        public Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
        public Object providerAuthorityPath;
        public Map<String, Object> mechanics;
        public final Map<String, AuthorityRead.Bundle> declarations = new LinkedHashMap<>();
        /** The capabilities already invoked through the request-named seam in this ancestry. */
        public List<String> invocationChain = List.of();
        /** A declared stopping point: after an operation whose state satisfies it, no later operation runs. */
        public Predicate<Object> stopWhen;
        /** The verified trusted invocation context this invocation ran under, if any. */
        public Map<String, Object> trustedContext;
        /** The bounded allow decision the trusted context produced, if any. */
        public Map<String, Object> trustedDecision;

        public CarrierContext(Path sdaRoot, DeclaredReadPort.DeclaredReads reads) {
            this.sdaRoot = sdaRoot;
            this.reads = reads;
        }
    }

    public static Map<String, Object> readRootAuthority(AuthorityRead.Bundle bundle, String scenarioId) {
        for (Object authority : list(bundle.graphSource().get("executionAuthorities"))) {
            if (authority instanceof Map<?, ?> map && scenarioId.equals(map.get("owningScenarioId"))) {
                return AuthorityRead.cast(map);
            }
        }
        return null;
    }

    public static Map<String, Object> readEstatePortBinding(AuthorityRead.Bundle bundle, String portId) {
        if (!(bundle.graphSource().get("interfaceAuthority") instanceof Map<?, ?> interfaceAuthority)) return null;
        for (Object binding : list(interfaceAuthority.get("portBindings"))) {
            if (binding instanceof Map<?, ?> map && portId.equals(map.get("portId"))) return AuthorityRead.cast(map);
        }
        return null;
    }

    public static String ownerOfScenario(AuthorityRead.Bundle bundle, String scenarioId) {
        List<?> recordsets = list(bundle.closure().get("recordsets"));
        if (recordsets.isEmpty()) return null;
        for (Object record : list(recordsets.get(0))) {
            if (record instanceof Map<?, ?> map && scenarioId.equals(map.get("downstream_scenario_id"))) {
                return map.get("owning_capability_id") instanceof String owner ? owner : null;
            }
        }
        return null;
    }

    private static AuthorityRead.Bundle selectedAuthority(CarrierContext context, Map<String, Object> selection)
        throws Exception {
        String key = DeclarationCache.stableDeclarationKey(selection);
        AuthorityRead.Bundle bundle = context.declarations.get(key);
        if (bundle == null) {
            bundle = AuthorityRead.readAuthority(context.reads, selection, false, "closure", false, context.mechanics, null);
            context.mechanics = bundle.mechanics();
            context.declarations.put(key, bundle);
        }
        return bundle;
    }

    /**
     * A capability whose authority the caller carries as data (declared-read port
     * rule D13: a configured capability's runner): assembled from its graph source
     * under the selection a read of it would use, and never read. Its root is the
     * source's rootScenarioId; it carries no closure, so it composes no other
     * scenario.
     */
    public static void carryAuthority(CarrierContext context, String capabilityId, Map<String, Object> graphSource) {
        Map<String, Object> selection = new LinkedHashMap<>();
        selection.put("capabilityId", capabilityId);
        if (context.deliveryTarget != null) selection.put("target", context.deliveryTarget);
        Map<String, Object> root = new LinkedHashMap<>();
        root.put("capability_id", capabilityId);
        root.put("scenario_id", graphSource.get("rootScenarioId"));
        context.declarations.put(DeclarationCache.stableDeclarationKey(selection), new AuthorityRead.Bundle(selection,
            Map.of("recordsets", List.of(List.of(root))), Map.of("recordsets", List.of(List.of())), null, null, graphSource));
    }

    public static Object executeDeclaredCapability(String capabilityId, Object state, CarrierContext context)
        throws Exception {
        return executeDeclaredCapability(capabilityId, state, context, null, null, List.of());
    }

    /**
     * A graph runner's execution configuration, read and never invoked: the
     * configuration of the first port binding its root authority's operations
     * invoke that declares overlayBindings, as a delivery captures it (provider
     * requirements Q1). Null when no binding declares one.
     */
    public static Map<String, Object> readExecutionConfiguration(String capabilityId, CarrierContext context)
        throws Exception {
        Map<String, Object> selection = new LinkedHashMap<>();
        selection.put("capabilityId", capabilityId);
        if (context.deliveryTarget != null) selection.put("target", context.deliveryTarget);
        AuthorityRead.Bundle bundle = selectedAuthority(context, selection);
        Map<String, Object> authority = readRootAuthority(bundle, String.valueOf(firstRow(bundle.authority()).get("scenario_id")));
        if (authority == null) throw new IllegalStateException("ESTATE_AUTHORITY_NOT_RESOLVED:" + capabilityId);
        for (Object raw : list(authority.get("operations"))) {
            if (!(raw instanceof Map<?, ?> operation) || !"invoke-port".equals(operation.get("kind"))) continue;
            Map<String, Object> binding = readEstatePortBinding(bundle, String.valueOf(operation.get("portId")));
            if (binding != null && binding.get("configuration") instanceof Map<?, ?> configuration
                && configuration.get("overlayBindings") instanceof List<?>) {
                return AuthorityRead.cast(configuration);
            }
        }
        return null;
    }

    public static Object executeDeclaredCapability(
        String capabilityId, Object state, CarrierContext context, String namespaceId, String scenarioId, List<String> ancestry
    ) throws Exception {
        Map<String, Object> selection = new LinkedHashMap<>();
        selection.put("capabilityId", capabilityId);
        if (context.deliveryTarget != null) selection.put("target", context.deliveryTarget);
        if (namespaceId != null) selection.put("namespaceId", namespaceId);
        if (scenarioId != null) selection.put("scenarioId", scenarioId);
        AuthorityRead.Bundle bundle = selectedAuthority(context, selection);
        Object selected = firstRow(bundle.authority()).get("scenario_id");
        Map<String, Object> authority = readRootAuthority(bundle, String.valueOf(selected));
        if (authority == null) throw new IllegalStateException("ESTATE_AUTHORITY_NOT_RESOLVED:" + capabilityId);
        Map<String, Object> registry = MechanicRegistry.read(context.sdaRoot, context.providerAuthorityPath);
        if (context.providers.isEmpty()) {
            Map<String, Object> schedulerHost = new LinkedHashMap<>();
            schedulerHost.put("sdaRoot", String.valueOf(context.sdaRoot));
            schedulerHost.putAll(context.host);
            schedulerHost.put("invocationChain", context.invocationChain);
            schedulerHost.put("declaredReads", context.reads);
            Object lifetime = lifetime(context);
            if (lifetime != null) schedulerHost.put(DeliveryLifetime.CONTEXT_MEMBER, lifetime);
            if (context.onObservation != null) schedulerHost.put("onObservation", context.onObservation);
            if (context.onTestimony != null) schedulerHost.put("onTestimony", context.onTestimony);
            if (context.trustedContext != null) schedulerHost.put("trustedContext", context.trustedContext);
            if (context.trustedDecision != null) schedulerHost.put("trustedDecision", context.trustedDecision);
            context.providers = MechanicRegistry.resolveSchedulerProviders(registry, schedulerHost, context.sdaRoot);
        }
        Object current = state;
        for (Object raw : list(authority.get("operations"))) {
            if (!(raw instanceof Map<?, ?> rawOperation)) continue;
            Map<String, Object> operation = AuthorityRead.cast(rawOperation);
            Object kind = operation.get("kind");
            if ("invoke-port".equals(kind)) {
                String portId = String.valueOf(operation.get("portId"));
                Map<String, Object> binding = readEstatePortBinding(bundle, portId);
                if (binding == null) throw new IllegalStateException("ESTATE_PORT_BINDING_NOT_RESOLVED:" + portId);
                Object configuration = binding.get("configuration");
                if (configuration instanceof Map<?, ?> declared && declared.get("estateProvider") instanceof Map<?, ?> estate
                    && estate.get("module") instanceof String && estate.get("export") instanceof String) {
                    throw new IllegalStateException("ESTATE_PROVIDER_NOT_PERMITTED:" + capabilityId + ":" + portId);
                }
                MechanicRegistry.Binding mechanic =
                    MechanicRegistry.resolvePlatformBinding(binding, registry, "configuration", context.sdaRoot);
                if (mechanic == null) {
                    throw new IllegalStateException("PLATFORM_MECHANIC_NOT_DECLARED:" + capabilityId + ":" + portId);
                }
                current = mechanic.invoke(configuration, current, portContext(context, registry));
                if (context.onState != null) {
                    try {
                        context.onState.observe(current, operation, binding);
                    } catch (RuntimeException ignored) {
                        // State observation is not execution authority.
                    }
                }
                if (context.stopWhen != null && context.stopWhen.test(current)) return current;
            } else if ("invoke-scenario".equals(kind)) {
                String nestedId = String.valueOf(operation.get("scenarioId"));
                String owner = ownerOfScenario(bundle, nestedId);
                if (owner == null) throw new IllegalStateException("ESTATE_TARGET_CAPABILITY_NOT_RESOLVED:" + nestedId);
                String key = owner + ":" + nestedId;
                if (ancestry.contains(key)) throw new IllegalStateException("ESTATE_COMPOSITION_CYCLE:" + key);
                List<String> nested = new ArrayList<>(ancestry);
                nested.add(key);
                current = executeDeclaredCapability(owner, current, context, null, nestedId, nested);
            } else {
                throw new IllegalStateException("ESTATE_OPERATION_NOT_SUPPORTED:" + kind);
            }
        }
        return current;
    }

    /**
     * The context every port receives: the registry's overlay rules and declared
     * providers, the built-in registry's and the host's provider authority's
     * (declared-read port rule D15), the scheduler providers, the delivery's
     * reads and the boot's host members a port may consume.
     */
    private static Map<String, Object> portContext(CarrierContext context, Map<String, Object> registry) {
        Map<String, Object> portContext = new LinkedHashMap<>();
        if (registry.get("overlayBindings") instanceof List<?> rules) {
            portContext.put("declaredOverlayBindings", DeclarationCache.copyJson(rules));
        }
        if (registry.get("declaredProviders") instanceof List<?> declaredProviders) {
            portContext.put("declaredProviders", DeclarationCache.copyJson(declaredProviders));
        }
        portContext.put("sdaRoot", String.valueOf(context.sdaRoot));
        portContext.put("providers", context.providers);
        portContext.put("invocationChain", context.invocationChain);
        portContext.put("declaredReads", context.reads);
        if (context.host.get("effectContext") != null) portContext.put("effectContext", context.host.get("effectContext"));
        Object lifetime = lifetime(context);
        if (lifetime != null) portContext.put(DeliveryLifetime.CONTEXT_MEMBER, lifetime);
        if (context.rootExecutionId != null) portContext.put("rootExecutionId", context.rootExecutionId);
        if (context.onTestimony != null) {
            Consumer<Map<String, Object>> sink = context.onTestimony;
            portContext.put("onTestimony", (SemanticExecutionGraphScheduler.TestimonySink) sink::accept);
        }
        // The boot's declared-application resolver travels to the mechanic
        // generically; a port that declares a reference form consumes it,
        // others ignore it. The carrier names no read and no port identity.
        Object resolver = context.host.get("resolveDeclaredApplication");
        if (resolver != null) portContext.put("resolveDeclaredApplication", resolver);
        // The boot a request-named nested child re-enters travels the same way.
        Object delivery = context.host.get(InvocationBoot.DELIVERY_INVOCATION);
        if (delivery != null) portContext.put(InvocationBoot.DELIVERY_INVOCATION, delivery);
        // The verified trusted context and its decision travel to a mechanic so
        // a nested invocation inherits a narrowed wrapper; a request that
        // carried no context carries none.
        if (context.trustedContext != null && context.trustedDecision != null) {
            portContext.put("trustedContext", context.trustedContext);
            portContext.put("trustedDecision", context.trustedDecision);
        }
        return portContext;
    }

    /**
     * The delivery's lifetime the providers of a configured capability's graphs
     * receive (D18): the one the carrier's host declares, set by the configured
     * form from its port context. Other carriers declare none.
     */
    private static Object lifetime(CarrierContext context) {
        return context.host.get(DeliveryLifetime.CONTEXT_MEMBER);
    }

    private static Map<String, Object> firstRow(Map<String, Object> authority) {
        List<?> recordsets = list(authority.get("recordsets"));
        if (!recordsets.isEmpty() && recordsets.get(0) instanceof List<?> rows && !rows.isEmpty()
            && rows.get(0) instanceof Map<?, ?> row) {
            return AuthorityRead.cast(row);
        }
        throw new IllegalStateException("CAPABILITY_NOT_FOUND");
    }

    private static List<?> list(Object value) {
        return value instanceof List<?> items ? items : List.of();
    }
}
