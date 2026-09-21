package scenario.kernel.platform;

import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.adapters.SemanticTransformationProgram;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The pinned graph-dispatch policy host for the Java target. Every dispatch
 * decision comes from the shared SEJ authority (admit-dispatch, plan-dispatch,
 * reduce-completion, admit-join) under the consumer authority directory. This
 * adapter only supplies host facts (the admitted execution features, the
 * declared host capacity ceilings, the graph declarations) and returns the
 * resolver's ruling. Refusals propagate as the shared refusal codes on the
 * raised {@link scenario.kernel.adapters.SemanticTransformationRefusalException}.
 */
public final class GraphDispatchPolicy {
    private static final String AUTHORITY_ROOT = "kernel/semantic-authority/consumer/";
    private static final String BUNDLE_FILENAME = "graph-dispatch-policy.sej.bundle.v1.json";

    // The Java host's single declared capacity fact. A host with different
    // physical capacity changes these constants, not the SEJ policy.
    public static final int HOST_MAXIMUM_ACTIVE_BRANCHES = 8;
    public static final int HOST_MAXIMUM_IN_FLIGHT_EFFECTS = 8;

    // The execution features this host admits. A declaration outside this list
    // never reaches a provider.
    public static final List<String> ADMITTED_EXECUTION_FEATURES = List.of("declared-concurrent-dispatch.v1");

    private static volatile SemanticTransformationProgram program;

    private GraphDispatchPolicy() {}

    private static SemanticTransformationProgram dispatchProgram() {
        SemanticTransformationProgram current = program;
        if (current == null) {
            synchronized (GraphDispatchPolicy.class) {
                current = program;
                if (current == null) {
                    try {
                        Map<String, Object> bundle = object(JsonDocuments.read(Path.of(AUTHORITY_ROOT + BUNDLE_FILENAME)));
                        byte[] authority = Files.readAllBytes(Path.of(AUTHORITY_ROOT + bundle.get("authorityRef")));
                        byte[] profile = Files.readAllBytes(Path.of(AUTHORITY_ROOT + bundle.get("profileRef")));
                        current = SemanticTransformationProgram.load(authority, profile, bundle);
                    } catch (RuntimeException error) {
                        throw error;
                    } catch (Exception error) {
                        throw new IllegalStateException("GRAPH_DISPATCH_POLICY_LOAD_FAILED", error);
                    }
                    program = current;
                }
            }
        }
        return current;
    }

    public static boolean admitsExecutionFeature(String feature) {
        return ADMITTED_EXECUTION_FEATURES.contains(feature);
    }

    // The shared admit-dispatch entry: graph-v2 dispatch declarations are
    // admitted against the host's declared features and ceilings before any
    // provider runs.
    public static Map<String, Object> admit(
        List<Map<String, Object>> dispatchAuthorities,
        List<String> requiredExecutionFeatures
    ) {
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("requiredExecutionFeatures", new ArrayList<>(requiredExecutionFeatures));
        input.put("featureSupport", new ArrayList<>(ADMITTED_EXECUTION_FEATURES));
        input.put("hostCeilings", Map.of(
            "maximumActiveBranches", HOST_MAXIMUM_ACTIVE_BRANCHES,
            "maximumInFlightEffects", HOST_MAXIMUM_IN_FLIGHT_EFFECTS));
        List<Object> authorities = new ArrayList<>();
        for (Map<String, Object> authority : dispatchAuthorities) authorities.add(new LinkedHashMap<>(authority));
        input.put("dispatchAuthorities", authorities);
        return object(dispatchProgram().execute("admit-dispatch", input));
    }

    // The shared plan-dispatch entry: one authority, its ready descriptors, the
    // active/branch/effect permit facts, and the cancellation/deadline facts in,
    // the exact start decision out.
    public static Map<String, Object> plan(
        Map<String, Object> dispatchAuthority,
        List<Map<String, Object>> ready,
        int activeCount,
        int availableBranchPermits,
        int availableEffectPermits,
        boolean cancelled,
        boolean deadlineExpired
    ) {
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("dispatchAuthority", new LinkedHashMap<>(dispatchAuthority));
        List<Object> descriptors = new ArrayList<>();
        for (Map<String, Object> entry : ready) descriptors.add(new LinkedHashMap<>(entry));
        input.put("ready", descriptors);
        input.put("activeCount", activeCount);
        input.put("availableBranchPermits", availableBranchPermits);
        input.put("availableEffectPermits", availableEffectPermits);
        input.put("cancelled", cancelled);
        input.put("deadlineExpired", deadlineExpired);
        return object(dispatchProgram().execute("plan-dispatch", input));
    }

    // The shared reduce-completion entry: one terminal settlement and the
    // current slot state in, the updated state and join ruling out.
    public static Map<String, Object> reduce(
        Map<String, Object> dispatchAuthority,
        Map<String, Object> joinAuthority,
        Map<String, Object> completion,
        Map<String, Object> state
    ) {
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("dispatchAuthority", new LinkedHashMap<>(dispatchAuthority));
        input.put("joinAuthority", new LinkedHashMap<>(joinAuthority));
        input.put("completion", new LinkedHashMap<>(completion));
        input.put("state", new LinkedHashMap<>(state));
        return object(dispatchProgram().execute("reduce-completion", input));
    }

    // The shared admit-join entry: named slot settlements in, the
    // wait/admitted ruling out.
    public static Map<String, Object> admitJoin(Map<String, Object> joinAuthority, Map<String, Object> slots) {
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("joinAuthority", new LinkedHashMap<>(joinAuthority));
        input.put("slots", new LinkedHashMap<>(slots));
        return object(dispatchProgram().execute("admit-join", input));
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> object(Object value) {
        return (Map<String, Object>) value;
    }
}
