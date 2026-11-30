package scenario.kernel.platform;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Generic "apply a declared change" graph mechanic: the write counterpart of the
 * declared-read factory (profile {@code sda-declared-change-graph-provider.v1}).
 *
 * <p>The Java twin of python {@code adapters/semantic_execution_graph_declared_change_provider.py}
 * and csharp {@code Graph/SemanticExecutionGraphDeclaredChangeProvider.cs}. The
 * change kind is declared data carried in the cell's port binding; the payload
 * is declared inline or read from the running carrier at a declared path, so an
 * upstream transformation constructs the change from the target state. The
 * executor is the host's governed declared-change runner, supplied in the host
 * map as {@code executeDeclaredChange} (ADR-0016; the runner owns the
 * transaction, KV-001). The provider returns the runner's mutation receipt. No
 * writer, capability, scenario, contract or table is named here.
 */
public final class SemanticExecutionGraphDeclaredChangeProvider {
    private SemanticExecutionGraphDeclaredChangeProvider() {}

    /** The host's declared-change runner: one {@code declared-change.v1} envelope in, its receipt out. */
    @FunctionalInterface
    public interface DeclaredChangeExecutor {
        Object execute(Map<String, Object> change) throws Exception;
    }

    public static SemanticExecutionGraphScheduler.Provider createDeclaredChangeProvider(Map<String, Object> host) {
        Map<String, Object> resolvedHost = host == null ? Map.of() : host;
        return (input, context) -> {
            Map<String, Object> configuration = Map.of();
            Map<String, Object> cellConfiguration = context.configuration();
            if (cellConfiguration != null) {
                if (cellConfiguration.get("binding") instanceof Map<?, ?> binding
                    && binding.get("configuration") instanceof Map<?, ?> bindingConfiguration) {
                    configuration = cast(bindingConfiguration);
                } else {
                    configuration = cellConfiguration;
                }
            }
            Object changeKind = configuration.get("changeKind");
            if (!nonEmptyText(changeKind)) {
                Object path = configuration.get("changeKindPath");
                Object resolved = nonEmptyText(path) ? ExecutionPatternResolvers.valueAt(input, (String) path) : null;
                changeKind = nonEmptyText(resolved) ? resolved : null;
            }
            if (changeKind == null) throw new IllegalStateException("DECLARED_CHANGE_KIND_MISSING");
            Object payload;
            if (configuration.containsKey("payload")) {
                payload = copy(configuration.get("payload"));
            } else if (nonEmptyText(configuration.get("payloadPath"))) {
                payload = copy(ExecutionPatternResolvers.valueAt(input, (String) configuration.get("payloadPath")));
            } else {
                payload = copy(input);
            }
            if (!(payload instanceof Map<?, ?>)) throw new IllegalStateException("DECLARED_CHANGE_PAYLOAD_MISSING");
            boolean grantDeclared = configuration.containsKey("grantExecuteOn");
            Object grantTargets = grantDeclared ? configuration.get("grantExecuteOn") : null;
            if (!grantDeclared && nonEmptyText(configuration.get("grantExecuteOnPath"))) {
                grantDeclared = true;
                grantTargets = ExecutionPatternResolvers.valueAt(input, (String) configuration.get("grantExecuteOnPath"));
            }
            if (grantDeclared) {
                if (!(grantTargets instanceof List<?> targets) || targets.isEmpty()
                    || !targets.stream().allMatch(target -> target instanceof String)) {
                    throw new IllegalStateException("DECLARED_CHANGE_GRANT_TARGET_INVALID");
                }
                grantTargets = copy(targets);
            }
            if (!(resolvedHost.get("executeDeclaredChange") instanceof DeclaredChangeExecutor execute)) {
                throw new IllegalStateException("DECLARED_CHANGE_EXECUTOR_MISSING");
            }
            Map<String, Object> envelope = new LinkedHashMap<>();
            envelope.put("contractId", "declared-change.v1");
            envelope.put("changeKind", changeKind);
            envelope.put("payload", payload);
            if (grantDeclared) envelope.put("grantExecuteOn", grantTargets);
            Object receipt = execute.execute(envelope);
            if (!(receipt instanceof Map<?, ?>)) throw new IllegalStateException("DECLARED_CHANGE_RECEIPT_MISSING");
            return new SemanticExecutionGraphScheduler.ProviderOutcome(receipt, null, null);
        };
    }

    private static boolean nonEmptyText(Object value) {
        return value instanceof String text && !text.isEmpty();
    }

    private static Object copy(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> result = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) result.put(String.valueOf(entry.getKey()), copy(entry.getValue()));
            return result;
        }
        if (value instanceof List<?> list) {
            List<Object> result = new ArrayList<>(list.size());
            for (Object item : list) result.add(copy(item));
            return result;
        }
        return value;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }
}
