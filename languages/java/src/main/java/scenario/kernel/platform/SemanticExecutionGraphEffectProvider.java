package scenario.kernel.platform;

import java.util.LinkedHashMap;
import java.util.Map;

public final class SemanticExecutionGraphEffectProvider {
    @FunctionalInterface
    public interface EffectPort {
        Object invoke(Map<String, Object> configuration, Object input, Object options, Object effectContext) throws Exception;
    }

    @FunctionalInterface
    public interface PlatformEffectDispatcher {
        Object invoke(String operationKind, Map<String, Object> options) throws Exception;
    }

    private SemanticExecutionGraphEffectProvider() {}

    public static SemanticExecutionGraphScheduler.Provider createPlatformEffectProvider(Map<String, Object> host) {
        Map<String, Object> resolvedHost = host == null ? Map.of() : host;
        Object effectsValue = resolvedHost.get("effects");
        Object dispatcherValue = resolvedHost.get("invokePlatformEffect");
        GovernedEffectContext governedEffectContext =
            resolvedHost.get("effectContext") instanceof GovernedEffectContext declared
                ? declared : GovernedEffectContext.create();
        return (input, context) -> {
            Map<String, Object> cellConfiguration = context.configuration();
            Map<String, Object> binding = cellConfiguration != null && cellConfiguration.get("binding") instanceof Map<?, ?> rawBinding
                ? cast(rawBinding) : null;
            Map<String, Object> configuration;
            if (binding != null && binding.get("configuration") instanceof Map<?, ?> rawConfiguration) {
                configuration = cast(rawConfiguration);
            } else if (cellConfiguration != null) {
                configuration = cellConfiguration;
            } else {
                configuration = Map.of();
            }
            String mechanicId = binding != null && binding.get("platformCapabilityId") != null
                ? String.valueOf(binding.get("platformCapabilityId")) : null;
            Object port = effectsValue instanceof Map<?, ?> effects && mechanicId != null ? effects.get(mechanicId) : null;
            if (port instanceof EffectPort effectPort) {
                Object outcome = effectPort.invoke(configuration, input, resolvedHost.get("options"), resolvedHost.get("effectContext"));
                return new SemanticExecutionGraphScheduler.ProviderOutcome(outcome, null, null);
            }
            GovernedEffectPorts.GovernedEffectPort governed = GovernedEffectPorts.port(mechanicId);
            if (governed != null) {
                Object outcome = governed.invoke(configuration, input, context, governedEffectContext);
                return new SemanticExecutionGraphScheduler.ProviderOutcome(outcome, null, null);
            }
            if (dispatcherValue instanceof PlatformEffectDispatcher dispatcher) {
                Object operationKind = configuration.get("operationKind") != null ? configuration.get("operationKind") : mechanicId;
                Map<String, Object> options = new LinkedHashMap<>();
                options.put("input", input);
                options.put("configuration", configuration);
                options.put("options", resolvedHost);
                Object outcome = dispatcher.invoke(operationKind == null ? null : String.valueOf(operationKind), options);
                return new SemanticExecutionGraphScheduler.ProviderOutcome(outcome, null, null);
            }
            throw new IllegalStateException("MISSING_SDA_PLATFORM_CAPABILITY: '" + mechanicId + "'");
        };
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }
}
