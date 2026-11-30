package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.object;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.CommandCarrier;
import scenario.kernel.kernel.bootstrap.CommandDelivery;
import scenario.kernel.kernel.bootstrap.DeclarationCache;
import scenario.kernel.kernel.bootstrap.DeclaredReadPort;
import scenario.kernel.platform.SemanticExecutionGraphCompilationProvider;

/**
 * The carrier suites' declared estate and host. Where the python and C# suites
 * feed rows through a stub session or query, the Java kernel takes the same rows
 * from a provider bound to the declared-read port (ADR-0020, rule D17): an
 * in-process {@link DeclaredReadPort.Provider}, or one a host provider authority
 * binds. A test mechanic a python suite monkeypatches into the carrier is bound
 * here the way a host binds any mechanic: an {@code eventPorts} entry of a host
 * provider authority, resolved by the generic resolver.
 */
final class CarrierHarness {
    static final String DELIVERY_TYPE = "sfx-command-delivery.v1";
    static final String RUN_DECLARED_GRAPH = "run-declared-graph";
    static final String COMPILATION_PORT = "sda-semantic-execution-graph-compilation-port.v1";
    static final String CONTRACT_PATH = "kernel/contracts/cli/cli-invocation-contract.v1.json";

    private CarrierHarness() {}

    static Map<String, Object> identity(String snapshotId) {
        Map<String, Object> identity = new LinkedHashMap<>();
        identity.put("snapshotId", snapshotId);
        identity.put("projectionDigest", "sha256:" + "0".repeat(64));
        identity.put("viewDefinitionDigest", "sha256:" + "1".repeat(64));
        return identity;
    }

    static Map<String, Object> pinned(String pin) {
        Map<String, Object> identity = new LinkedHashMap<>();
        identity.put("snapshotId", pin);
        identity.put("projectionDigest", pin);
        identity.put("viewDefinitionDigest", "sha256:" + "1".repeat(64));
        return identity;
    }

    /**
     * The declared estate one delivery reads: the execution delivery, each
     * capability's authority by its capability id, the retained command
     * vocabulary and CLI invocation contract, and an empty answer for every
     * other declared read. Every answer carries the identity of the capability
     * it answers for: the estate's, or the pin the host routes that capability to.
     */
    static final class DeclaredEstate implements DeclaredReadPort.Provider {
        Map<String, Object> identity = identity("snapshot:conformance");
        Map<String, Object> executionDelivery = executionDelivery(RUN_DECLARED_GRAPH);
        final Map<String, Map<String, Object>> graphSources = new LinkedHashMap<>();
        final Map<String, String> scenarioIds = new LinkedHashMap<>();
        final Map<String, Map<String, Object>> pins = new LinkedHashMap<>();
        Map<String, Object> defaultGraphSource;
        String defaultScenarioId;
        Map<String, Object> vocabulary;
        Map<String, Object> contract;
        Function<Map<String, Object>, Object> override;
        final List<Map<String, Object>> requests = new ArrayList<>();
        final List<Map<String, Object>> contexts = new ArrayList<>();

        DeclaredEstate source(String capabilityId, Map<String, Object> graphSource) {
            graphSources.put(capabilityId, graphSource);
            return this;
        }

        @Override
        public synchronized Object read(Map<String, Object> request, Map<String, Object> context) {
            requests.add(object(copy(request)));
            contexts.add(new LinkedHashMap<>(context));
            if (override != null) {
                Object answered = override.apply(request);
                if (answered != null) return answered;
            }
            String readId = String.valueOf(request.get("readId"));
            Map<?, ?> input = request.get("input") instanceof Map<?, ?> map ? map : Map.of();
            Object capabilityId = input.get("capabilityId");
            Map<String, Object> result = new LinkedHashMap<>();
            switch (readId) {
                case "execution-delivery" -> {
                    Map<String, Object> declaration = new LinkedHashMap<>();
                    declaration.put("configuration", JsonDocuments.compact(executionDelivery));
                    declaration.put("provider_id", "test-provider");
                    result.put("recordsets", List.of(List.of(declaration), List.of(Map.of("default_target", "test-target"))));
                }
                case "capability-authority" -> {
                    Map<String, Object> sources = graphSources.get(String.valueOf(capabilityId));
                    if (sources == null) sources = defaultGraphSource;
                    if (sources == null) throw new IllegalStateException("CAPABILITY_NOT_FOUND:" + capabilityId);
                    Map<String, Object> row = new LinkedHashMap<>();
                    String scenario = scenarioIds.containsKey(String.valueOf(capabilityId))
                        ? scenarioIds.get(String.valueOf(capabilityId))
                        : defaultScenarioId != null && !graphSources.containsKey(String.valueOf(capabilityId))
                            ? defaultScenarioId : rootScenarioId(sources);
                    row.put("scenario_id", scenario);
                    row.put("graph_source", JsonDocuments.compact(sources));
                    result.put("recordsets", List.of(List.of(row)));
                }
                case "provider-authority" -> {
                    Object authorityId = input.get("authorityId");
                    Map<String, Object> retained = CommandCarrier.COMMAND_OPERATIONS_AUTHORITY_ID.equals(authorityId)
                        ? vocabulary : "sda-kernel-cli-invocation-contract.v1".equals(authorityId) ? contract : null;
                    if (retained == null) throw new IllegalStateException("PROVIDER_AUTHORITY_NOT_DECLARED:" + authorityId);
                    result.put("recordsets", List.of(List.of(Map.of("content_bytes", Map.of("base64",
                        Base64.getEncoder().encodeToString(JsonDocuments.compact(retained).getBytes(StandardCharsets.UTF_8)))))));
                }
                default -> result.put("recordsets", List.of(new ArrayList<>()));
            }
            result.putAll(capabilityId != null && pins.containsKey(String.valueOf(capabilityId))
                ? pins.get(String.valueOf(capabilityId)) : identity);
            return result;
        }

        List<String> readIds() {
            List<String> ids = new ArrayList<>();
            for (Map<String, Object> request : requests) ids.add(String.valueOf(request.get("readId")));
            return ids;
        }

        List<String> authorityReads() {
            List<String> ids = new ArrayList<>();
            for (Map<String, Object> request : requests) {
                if ("capability-authority".equals(request.get("readId"))) {
                    ids.add(String.valueOf(object(request.get("input")).get("capabilityId")));
                }
            }
            return ids;
        }
    }

    static Map<String, Object> executionDelivery(String capabilityId) {
        Map<String, Object> delivery = new LinkedHashMap<>();
        delivery.put("capabilityId", capabilityId);
        delivery.put("requestExpression", "request");
        delivery.put("resultExpression", "result");
        return delivery;
    }

    static String rootScenarioId(Map<String, Object> sources) {
        if (sources.get("capability") instanceof Map<?, ?> capability && capability.get("rootScenarioId") != null) {
            return String.valueOf(capability.get("rootScenarioId"));
        }
        return sources.get("rootScenarioId") == null ? null : String.valueOf(sources.get("rootScenarioId"));
    }

    static String capabilityId(Map<String, Object> sources) {
        if (sources.get("capability") instanceof Map<?, ?> capability && capability.get("capabilityId") != null) {
            return String.valueOf(capability.get("capabilityId"));
        }
        return String.valueOf(sources.get("capabilityId"));
    }

    /** The declared graph runner whose root operation compiles through the named platform port. */
    static Map<String, Object> runDeclaredGraph(String compilePort) {
        return object(JsonDocuments.parse("""
            {"capabilityId": "run-declared-graph", "rootScenarioId": "run-declared-graph",
             "executionAuthorities": [{"owningScenarioId": "run-declared-graph",
               "operations": [{"kind": "invoke-port", "portId": "compile"}]}],
             "interfaceAuthority": {"portBindings": [
               {"portId": "compile", "platformCapabilityId": "%s", "configuration": {}}]}}
            """.formatted(compilePort)));
    }

    /** The declared compile operation; with a stop, the compile-only verb. */
    static Map<String, Object> compileOperations(boolean stop) {
        Map<String, Object> row = object(JsonDocuments.parse("""
            {"object": "capability", "verb": "compile", "subject": true, "execution": "invocation",
             "subjectField": "capabilityId", "input": "optional", "inputType": true}
            """));
        if (stop) row.put("stopWhen", Map.of("stateMember", "canonicalGraph"));
        Map<String, Object> operations = new LinkedHashMap<>();
        operations.put("compile", row);
        Map<String, Object> vocabulary = new LinkedHashMap<>();
        vocabulary.put("operations", operations);
        vocabulary.put("defaultView", "meaning");
        vocabulary.put("defaultFormat", "text");
        return vocabulary;
    }

    static Map<String, Object> contract() throws Exception {
        return object(Conformance.json(CONTRACT_PATH));
    }

    static Map<String, Object> envelope(String operation, Map<String, Object> request) {
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("deliveryType", DELIVERY_TYPE);
        envelope.put("operation", operation);
        envelope.put("request", new LinkedHashMap<>(request));
        return envelope;
    }

    static Map<String, Object> compileEnvelope(String capabilityId, Object input) {
        Map<String, Object> request = new LinkedHashMap<>();
        request.put("object", "capability");
        request.put("verb", "compile");
        request.put("subject", capabilityId);
        if (input != null) {
            request.put("input", copy(input));
            request.put("inputType", "json");
        }
        return envelope("capability compile", request);
    }

    /** One delivery through the carrier the kernel entry uses, under a host and one declaration envelope. */
    static Map<String, Object> deliver(
        CommandCarrier.Host host, DeclaredReadPort.Provider provider, DeclarationCache.Envelope declarations,
        Map<String, Object> envelope, Map<String, Object> vocabulary, Map<String, Object> contract
    ) throws Exception {
        DeclaredReadPort.DeclaredReads reads = new DeclaredReadPort.DeclaredReads(provider, declarations);
        return CommandCarrier.delivery(host).execute(envelope,
            new CommandDelivery.Request(Conformance.root(), reads, vocabulary, contract, null, null));
    }

    /** A host provider authority document written where the generic resolver reads it. */
    static Path hostAuthority(String name, Map<String, Object> authority) throws Exception {
        Path directory = Files.createTempDirectory("sda-java-carrier-host");
        Path file = directory.resolve(name + ".providers.json");
        Files.writeString(file, JsonDocuments.canonicalize(authority), StandardCharsets.UTF_8);
        return file;
    }

    /** One host {@code eventPorts} entry binding a platform capability to a public static export. */
    static Map<String, Object> eventPort(String platformCapabilityId, Class<?> module, String export) {
        Map<String, Object> port = new LinkedHashMap<>();
        port.put("platformCapabilityId", platformCapabilityId);
        port.put("kind", "direct");
        port.put("invocation", "configuration");
        port.put("providerModule", module.getName());
        port.put("providerExport", export);
        return port;
    }

    static Map<String, Object> mechanics(Map<String, Object> state) {
        return state == null ? new LinkedHashMap<>() : new LinkedHashMap<>(state);
    }

    /**
     * The test mechanics a host binds by platform capability. Each export takes
     * the generic port envelope (configuration, state, context) and records what
     * it saw in process state, as a host module would.
     */
    public static final class Mechanics {
        public static final Map<String, Object> CANONICAL_GRAPH =
            object(JsonDocuments.parse("{\"graphId\": \"graph:say-hello-world\", \"cells\": [], \"edges\": []}"));
        public static final String CANONICAL_DIGEST = "sha256:" + "a".repeat(64);

        public static Object input;
        public static boolean inputSeen;
        public static boolean later;
        public static Map<String, Object> resolved;
        public static boolean fail;
        public static Map<String, Object> compiled;
        public static final List<Map<String, Object>> contexts = new ArrayList<>();

        private Mechanics() {}

        static synchronized void reset() {
            input = null;
            inputSeen = false;
            later = false;
            resolved = null;
            fail = false;
            compiled = null;
            contexts.clear();
        }

        /** A compile port answering the fixed canonical graph and recording the input it threads. */
        public static synchronized Object compileFixed(Map<String, Object> configuration, Object state, Map<String, Object> context) {
            contexts.add(new LinkedHashMap<>(context));
            Map<String, Object> current = state instanceof Map<?, ?> map ? object(map) : null;
            input = current == null ? null : copy(current.get("input"));
            inputSeen = true;
            Map<String, Object> next = mechanics(current);
            next.put("canonicalGraph", copy(CANONICAL_GRAPH));
            next.put("canonicalGraphDigest", CANONICAL_DIGEST);
            if (resolved != null) next.putAll(object(copy(resolved)));
            if (fail) throw new IllegalStateException("DECLARED_GRAPH_EXECUTION_FAILED");
            return next;
        }

        /** A later port that records it ran. */
        public static synchronized Object executeRecorded(Map<String, Object> configuration, Object state, Map<String, Object> context) {
            later = true;
            Map<String, Object> next = mechanics(state instanceof Map<?, ?> map ? object(map) : null);
            next.put("executed", "ran");
            return next;
        }

        /** The kernel's real compilation provider, recording the compiled plan it answered. */
        public static synchronized Object compileRecorded(Map<String, Object> configuration, Object state, Map<String, Object> context) {
            Map<String, Object> result = SemanticExecutionGraphCompilationProvider.compileSemanticExecutionGraph(configuration, state);
            compiled = result;
            return result;
        }
    }
}
