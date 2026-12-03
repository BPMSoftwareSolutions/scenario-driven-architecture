package scenario.kernel.platform;

import java.nio.file.Path;
import java.util.Map;
import scenario.kernel.kernel.bootstrap.HostSession;

/**
 * Generic declared-change graph mechanic (profile {@code sda-declared-change-graph-provider.v1}):
 * the cell's binding configuration and its input go to the host's change
 * provider through the generic dispatch, and the provider's result envelope is
 * the outcome, unchanged. The kernel interprets no change kind, grant or
 * receipt (KV-001; host-session port S4). With no change provider bound the
 * host session refuses {@code HOST_SESSION_PORT_NOT_BOUND:change}.
 */
public final class SemanticExecutionGraphDeclaredChangeProvider {
    private SemanticExecutionGraphDeclaredChangeProvider() {}

    public static SemanticExecutionGraphScheduler.Provider createDeclaredChangeProvider(Map<String, Object> host) {
        Map<String, Object> resolvedHost = host == null ? Map.of() : host;
        return (input, context) -> {
            Object root = resolvedHost.get("sdaRoot");
            Path sdaRoot = root instanceof Path path ? path : root instanceof String text && !text.isEmpty() ? Path.of(text) : null;
            HostSession session = HostSession.resolve(sdaRoot, resolvedHost.get("providerAuthorityPath"));
            Map<String, Object> configuration = context.configuration() != null
                && context.configuration().get("binding") instanceof Map<?, ?> binding
                && binding.get("configuration") instanceof Map<?, ?> declared ? cast(declared) : context.configuration();
            Map<String, Object> result = HostSession.dispatchDeclaredChange(
                (providerConfiguration, envelope) -> {
                    try {
                        return session.change(null, envelope, providerConfiguration);
                    } catch (RuntimeException error) {
                        throw error;
                    } catch (Exception error) {
                        throw new IllegalStateException(error.getMessage(), error);
                    }
                },
                configuration, context.providerProfileId(), input);
            return new SemanticExecutionGraphScheduler.ProviderOutcome(result);
        };
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }
}
