package scenario.kernel.conformance;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Queue;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.function.Function;
import scenario.kernel.adapters.AtomicFilesystemArtifactStore;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.adapters.SemanticTransformationEngine;
import scenario.kernel.execution.ContractAdmissionException;
import scenario.kernel.execution.ContractValidator;
import scenario.kernel.execution.ExecuteOptions;
import scenario.kernel.execution.ExecutionAuthority;
import scenario.kernel.execution.ExecutionAuthorityResolver;
import scenario.kernel.execution.ExecutionObservationStatus;
import scenario.kernel.execution.ExecutionObserver;
import scenario.kernel.execution.ExecutionStepObservation;
import scenario.kernel.execution.SemanticExecutor;
import scenario.kernel.generated.ContractReference;
import scenario.kernel.generated.Disposition;
import scenario.kernel.generated.Scenario;
import scenario.kernel.generated.ScenarioEvent;
import scenario.kernel.generated.ScenarioExecution;
import scenario.kernel.generated.ScenarioInput;
import scenario.kernel.generated.ScenarioOutcome;
import scenario.kernel.generatedexecution.ScenarioKernelExecution;
import scenario.kernel.kernel.DispositionResolver;
import scenario.kernel.kernel.ScenarioKernel;
import scenario.kernel.platform.AdmittedConsumerPlatform;
import scenario.kernel.platform.GraphNormalizer;
import scenario.kernel.platform.LoadMemoryScenario;
import scenario.kernel.platform.SemanticExecutionGraphArtifactStoreProvider;
import scenario.kernel.platform.SemanticExecutionGraphCompilationProvider;
import scenario.kernel.platform.SemanticExecutionGraphCompiler;
import scenario.kernel.platform.SemanticExecutionGraphDeclaredReadProvider;
import scenario.kernel.platform.SemanticExecutionGraphEffectProvider;
import scenario.kernel.platform.SemanticExecutionGraphExecutionProvider;
import scenario.kernel.platform.SemanticExecutionGraphMechanicProvider;
import scenario.kernel.platform.SemanticExecutionGraphOverlayProvider;
import scenario.kernel.platform.SemanticExecutionGraphScheduler;

/** Dependency-free runner used by the repository-wide behavioral harness. */
public final class ConformanceSuite {
    private static final List<String> CANONICAL_STEPS = List.of(
        "admit-input",
        "resolve-event-authority",
        "execute-event-authority",
        "admit-outcome",
        "resolve-disposition"
    );
    private static int tests;
    private static int passed;

    private static final String MEMORY_BASE = "embodiments/cap/scenarios/demo/java";
    private static final String MEMORY_BODY = MEMORY_BASE + "/body";
    private static final String MEMORY_COMPOSITION =
        "import java.util.LinkedHashMap;\n"
        + "import java.util.Map;\n"
        + "\n"
        + "public final class Composition {\n"
        + "    public static Object createScenario(Object context) {\n"
        + "        Map<String, Object> value = new LinkedHashMap<>();\n"
        + "        value.put(\"scenario\", Helper.SCENARIO);\n"
        + "        value.put(\"context\", context);\n"
        + "        return value;\n"
        + "    }\n"
        + "}\n";
    private static final String MEMORY_HELPER =
        "public final class Helper {\n"
        + "    public static final String SCENARIO = \"demo\";\n"
        + "}\n";
    private static final String MEMORY_POM =
        "<project xmlns=\"http://maven.apache.org/POM/4.0.0\">\n"
        + "  <dependencies>\n"
        + "    <dependency>\n"
        + "      <groupId>org.example</groupId>\n"
        + "      <artifactId>demo</artifactId>\n"
        + "      <version>1.0.0</version>\n"
        + "    </dependency>\n"
        + "  </dependencies>\n"
        + "</project>\n";

    private ConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        tests = 0;
        passed = 0;
        String suite = args.length == 0 ? "kernel" : args[0];
        String summary;
        switch (suite) {
            case "kernel" -> {
                sharedExecutionFixtures(false);
                run("cancellation propagation", ConformanceSuite::cancellationPropagation);
                run("authority remains canonical data", ConformanceSuite::authorityRemainsCanonicalData);
                run("fatal JVM errors propagate", ConformanceSuite::fatalErrorsPropagate);
                summary = "JAVA CONFORMANCE";
            }
            case "generated" -> {
                sharedExecutionFixtures(true);
                summary = "JAVA GENERATED EXECUTION CONFORMANCE";
            }
            case "consumer" -> {
                run("consumer physical mechanics", ConformanceSuite::consumerPhysicalMechanics);
                run("authority transformation", ConformanceSuite::authorityTransformation);
                run("durable artifact materialization", ConformanceSuite::durableArtifactMaterialization);
                run("filesystem artifact store graph provider", ConformanceSuite::filesystemArtifactStoreGraphProvider);
                run("zero-code consumer delivery", ConformanceSuite::zeroCodeConsumerDelivery);
                run("semantic execution graph v1", ConformanceSuite::semanticExecutionGraphV1);
                run("for-each graph parity", ConformanceSuite::forEachGraphParity);
                run("decomposed recurrence rejoin graph", ConformanceSuite::decomposedRecurrenceRejoinGraph);
                run("graph compilation parity", ConformanceSuite::graphCompilationParity);
                run("semantic execution graph overlay provider", ConformanceSuite::semanticExecutionGraphOverlayProvider);
                run("semantic execution graph mechanic provider", ConformanceSuite::semanticExecutionGraphMechanicProvider);
                run("semantic execution graph declared read provider", ConformanceSuite::semanticExecutionGraphDeclaredReadProvider);
                run("semantic execution graph effect provider", ConformanceSuite::semanticExecutionGraphEffectProvider);
                run("semantic execution graph compilation provider", ConformanceSuite::semanticExecutionGraphCompilationProvider);
                run("semantic execution graph execution provider", ConformanceSuite::semanticExecutionGraphExecutionProvider);
                run("load memory scenario graph loader", ConformanceSuite::loadMemoryScenarioGraphLoader);
                summary = "JAVA CONSUMER CONFORMANCE";
            }
            case "kernel-mechanics" -> {
                run("cancellation propagation", ConformanceSuite::cancellationPropagation);
                run("authority remains canonical data", ConformanceSuite::authorityRemainsCanonicalData);
                run("fatal JVM errors propagate", ConformanceSuite::fatalErrorsPropagate);
                summary = "JAVA KERNEL MECHANICS CONFORMANCE";
            }
            default -> throw new IllegalArgumentException("unknown Java conformance suite: " + suite);
        }
        System.out.printf("%s: tests %d, pass %d, fail %d%n", summary, tests, passed, tests - passed);
        if (passed != tests) System.exit(1);
    }

    private static void semanticExecutionGraphV1() throws Exception {
        Map<String, Object> fixture = object(JsonDocuments.read(Path.of(
            "conformance", "execution-graph", "fixtures", "cross-target-selection.plan.v3.json")));
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = Map.of(
            "portable:cell:choose", (input, context) -> {
                Map<String, Object> value = object(input);
                return new SemanticExecutionGraphScheduler.ProviderOutcome(value, string(value.get("route")), "completed");
            },
            "portable:cell:left", (input, context) -> {
                Map<String, Object> value = object(input);
                return new SemanticExecutionGraphScheduler.ProviderOutcome(Map.of("selected", "LEFT", "requestId", value.get("requestId")));
            },
            "portable:cell:right", (input, context) -> {
                Map<String, Object> value = object(input);
                return new SemanticExecutionGraphScheduler.ProviderOutcome(Map.of("selected", "RIGHT", "requestId", value.get("requestId")));
            }
        );
        Map<String, Object> result = new SemanticExecutionGraphScheduler(object(fixture.get("plan")), providers)
            .execute(fixture.get("input"), string(fixture.get("rootExecutionId")));
        Map<String, Object> expected = object(fixture.get("expected"));
        equal(expected.get("outcome"), result.get("outcome"), "graph-v1 outcome");
        equal(expected.get("observedPathDigest"), result.get("observedPathDigest"), "graph-v1 observed path digest");
    }

    private static void forEachGraphParity() throws Exception {
        Map<String, Object> fixture = object(JsonDocuments.read(Path.of(
            "conformance", "execution-graph", "fixtures", "for-each-parity.plan.v3.json")));
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = Map.of(
            "provider:parity.fold:body", (input, context) -> {
                Map<String, Object> element = object(input);
                Map<String, Object> value = new LinkedHashMap<>();
                value.put("caseId", element.get("caseId"));
                value.put("actual", element.get("actual"));
                value.put("expected", element.get("expected"));
                return new SemanticExecutionGraphScheduler.ProviderOutcome(value);
            },
            "provider:parity.compare", (input, context) -> {
                List<?> results = (List<?>) input;
                boolean passed = true;
                List<Object> cases = new ArrayList<>();
                for (Object item : results) {
                    Map<String, Object> result = object(item);
                    if (!java.util.Objects.equals(result.get("actual"), result.get("expected"))) passed = false;
                    cases.add(result.get("caseId"));
                }
                Map<String, Object> value = new LinkedHashMap<>();
                value.put("passed", passed);
                value.put("cases", cases);
                return new SemanticExecutionGraphScheduler.ProviderOutcome(value);
            }
        );
        Map<String, Object> result = new SemanticExecutionGraphScheduler(object(fixture.get("plan")), providers)
            .execute(fixture.get("input"), string(fixture.get("rootExecutionId")));
        Map<String, Object> expected = object(fixture.get("expected"));
        equal(expected.get("disposition"), result.get("disposition"), "for-each disposition");
        equal(expected.get("outcome"), result.get("outcome"), "for-each outcome");
        equal(expected.get("observedPathDigest"), result.get("observedPathDigest"), "for-each observed path digest");
        equal(expected.get("selectedCellIds"), objects(result.get("cellTestimony")).stream().map(item -> item.get("cellId")).toList(),
            "for-each selected cells");
        equal(expected.get("selectedEdgeIds"), objects(result.get("edgeTestimony")).stream().map(item -> item.get("edgeId")).toList(),
            "for-each selected edges");
    }

    private static void decomposedRecurrenceRejoinGraph() throws Exception {
        Map<String, Object> fixture = object(JsonDocuments.read(Path.of(
            "conformance", "execution-graph", "fixtures", "decomposed-recurrence-rejoin.plan.v3.json")));
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = Map.of(
            "portable:cell:scope-root", (input, context) -> new SemanticExecutionGraphScheduler.ProviderOutcome(input),
            "portable:cell:scope-loop", (input, context) -> {
                Map<String, Object> value = object(input);
                long pass = value.get("pass") instanceof Number number ? number.longValue() : 0L;
                return new SemanticExecutionGraphScheduler.ProviderOutcome(
                    Map.of("pass", pass + 1), pass == 0 ? "CONTINUE" : "STOP", "completed");
            },
            "portable:cell:scope-done", (input, context) -> new SemanticExecutionGraphScheduler.ProviderOutcome(Map.of("findings", List.of())),
            "portable:cell:scope-review", (input, context) -> new SemanticExecutionGraphScheduler.ProviderOutcome(Map.of("review", "AGREE")),
            "portable:cell:scope-joined", (input, context) -> new SemanticExecutionGraphScheduler.ProviderOutcome(input)
        );
        Map<String, Object> result = new SemanticExecutionGraphScheduler(object(fixture.get("plan")), providers)
            .execute(fixture.get("input"), null);
        Map<String, Object> expected = object(fixture.get("expected"));
        equal(expected.get("outcome"), result.get("outcome"), "decomposed recurrence outcome");
        for (String edgeId : List.of("edge:scope-join:findings", "edge:scope-join:review")) {
            for (Map<String, Object> item : objects(result.get("edgeTestimony"))) {
                if (edgeId.equals(item.get("edgeId"))) equal(null, item.get("iterationId"), "decomposed join iteration " + edgeId);
            }
        }
    }

    private static void graphCompilationParity() throws Exception {
        Map<String, Object> fixture = object(JsonDocuments.read(Path.of(
            "conformance", "execution-graph", "fixtures", "graph-compilation.sources.json")));
        Map<String, Object> compiled = new SemanticExecutionGraphCompiler().compile(object(fixture.get("sources")));
        Map<String, Object> graph = object(compiled.get("graph"));
        equal(string(fixture.get("expectedGraphDigest")), GraphNormalizer.canonicalGraphDigest(graph),
            "graph compilation digest");
        equal(((Number) fixture.get("expectedCellCount")).intValue(), objects(graph.get("cells")).size(),
            "graph compilation cell count");
        equal(((Number) fixture.get("expectedEdgeCount")).intValue(), objects(graph.get("edges")).size(),
            "graph compilation edge count");
    }

    private static void semanticExecutionGraphOverlayProvider() throws Exception {
        Map<String, Object> fixture = object(JsonDocuments.read(Path.of(
            "conformance", "execution-graph", "fixtures", "for-each-parity.plan.v3.json")));
        Map<String, Object> plan = object(fixture.get("plan"));
        Map<String, Object> graph = object(plan.get("canonicalGraph"));
        Map<String, Object> configuration = Map.of("targetId", "java", "bindings", parityOverlayRule());
        Map<String, Object> carrier = new LinkedHashMap<>();
        carrier.put("canonicalGraph", graph);
        carrier.put("canonicalGraphDigest", plan.get("canonicalGraphDigest"));
        Map<String, Object> overlay = SemanticExecutionGraphOverlayProvider.buildSemanticExecutionGraphOverlay(configuration, carrier);
        equal(plan.get("canonicalGraphDigest"), overlay.get("canonicalGraphDigest"), "overlay canonical graph digest");
        List<Map<String, Object>> slots = objects(graph.get("requiredProviderSlots"));
        List<Map<String, Object>> bindings = objects(overlay.get("providerBindings"));
        equal(slots.size(), bindings.size(), "overlay binding count");
        for (int index = 0; index < slots.size(); index++) {
            equal(slots.get(index).get("slotId"), bindings.get(index).get("slotId"), "overlay slot id");
            equal(slots.get(index).get("cellId"), bindings.get(index).get("cellId"), "overlay cell id");
            equal(slots.get(index).get("mechanicId"), bindings.get(index).get("mechanicId"), "overlay mechanic id");
        }
        equal(List.of("provider:parity.compare", "provider:parity.fold:body"),
            bindings.stream().map(binding -> string(binding.get("providerProfileId"))).sorted().toList(),
            "overlay provider profiles");
    }

    private static void semanticExecutionGraphMechanicProvider() throws Exception {
        SemanticExecutionGraphScheduler.Provider provider = SemanticExecutionGraphMechanicProvider.createMechanicProvider();
        Map<String, Object> objectExpression = Map.of(
            "op", "object",
            "fields", Map.of("doubled", Map.of("op", "path", "from", "input", "path", "value")));
        Map<String, Object> objectInput = Map.of("value", 2);
        SemanticExecutionGraphScheduler.ProviderOutcome built = provider.execute(objectInput,
            new SemanticExecutionGraphScheduler.ExecutionContext(
                "g", "cell:object", "e", "re", null, objectExpression, null, objectInput, null));
        equal(Map.of("doubled", 2), built.outcomeValue(), "mechanic object evaluation");

        Map<String, Object> identityInput = Map.of("kept", true);
        SemanticExecutionGraphScheduler.ProviderOutcome identity = provider.execute(identityInput,
            new SemanticExecutionGraphScheduler.ExecutionContext(
                "g", "cell:identity", "e", "re", null, null, null, identityInput, null));
        equal(Map.of("kept", true), identity.outcomeValue(), "mechanic identity fallback");

        Map<String, Object> missingExpression = Map.of("op", "path", "from", "input", "path", "absent");
        Map<String, Object> missingInput = Map.of("value", 1);
        SemanticExecutionGraphScheduler.ProviderOutcome missing = provider.execute(missingInput,
            new SemanticExecutionGraphScheduler.ExecutionContext(
                "g", "cell:missing", "e", "re", null, missingExpression, null, missingInput, null));
        equal(false, missing.outcomeValue(), "mechanic absent path is false");
        equal("FALSE", missing.outcomeVariant(), "mechanic absent path variant");

        Map<String, Object> mapExpression = Map.of(
            "op", "map",
            "from", Map.of("op", "path", "from", "input", "path", "cases"),
            "as", "item",
            "value", Map.of("op", "literal", "value", 1));
        Map<String, Object> collectionInput = Map.of("cases", List.of(
            Map.of("caseId", "a"), Map.of("caseId", "b"), Map.of("caseId", "c")));
        SemanticExecutionGraphScheduler.ExecutionContext collectionContext = new SemanticExecutionGraphScheduler.ExecutionContext(
            "g", "cell:map", "e", "re", null, mapExpression, null, collectionInput, null);
        equal("CONTINUE", provider.execute(collectionInput, collectionContext).outcomeVariant(), "collection occurrence 1");
        equal("CONTINUE", provider.execute(collectionInput, collectionContext).outcomeVariant(), "collection occurrence 2");
        equal("CONTINUE", provider.execute(collectionInput, collectionContext).outcomeVariant(), "collection occurrence 3");
        equal("STOP", provider.execute(collectionInput, collectionContext).outcomeVariant(), "collection occurrence 4");
    }

    private static void semanticExecutionGraphDeclaredReadProvider() throws Exception {
        Map<String, Object> host = new LinkedHashMap<>();
        host.put("readQuery", (SemanticExecutionGraphDeclaredReadProvider.ReadQuery) (statement, options) ->
            Map.of("truncated", false, "recordsets", List.of(List.of(Map.of("graph_source", "{\"answer\":42}")))));
        SemanticExecutionGraphScheduler.Provider provider =
            SemanticExecutionGraphDeclaredReadProvider.createDeclaredReadProvider(host);
        Map<String, Object> bindingConfiguration = Map.of("statement", "SELECT graph_source", "resultColumn", "graph_source");
        Map<String, Object> configuration = Map.of(
            "kind", "invoke-port", "portId", "p", "binding", Map.of("configuration", bindingConfiguration));
        Map<String, Object> readInput = Map.of("payload", Map.of("name", "alpha"));
        SemanticExecutionGraphScheduler.ProviderOutcome outcome = provider.execute(readInput,
            new SemanticExecutionGraphScheduler.ExecutionContext(
                "g", "cell:read", "e", "re", null, configuration, null, readInput, null));
        equal(Map.of("answer", 42L), outcome.outcomeValue(), "declared read parsed JSON column");
        try {
            provider.execute(Map.of(), new SemanticExecutionGraphScheduler.ExecutionContext(
                "g", "cell:empty", "e", "re", null, Map.of(), null, Map.of(), null));
            throw new AssertionError("a declared read without a statement must not execute");
        } catch (IllegalStateException expected) {
            check(expected.getMessage().contains("DECLARED_READ_STATEMENT_MISSING"), "declared read statement code");
        }
    }

    private static void semanticExecutionGraphEffectProvider() throws Exception {
        Map<String, Object> host = new LinkedHashMap<>();
        host.put("effects", Map.of("sda-governed-http-exchange-port.v1",
            (SemanticExecutionGraphEffectProvider.EffectPort) (configuration, input, options, effectContext) ->
                Map.of("observed", input)));
        SemanticExecutionGraphScheduler.Provider provider =
            SemanticExecutionGraphEffectProvider.createPlatformEffectProvider(host);
        Map<String, Object> configuration = Map.of(
            "kind", "invoke-port", "portId", "p",
            "binding", Map.of("platformCapabilityId", "sda-governed-http-exchange-port.v1", "configuration", Map.of()));
        Map<String, Object> effectInput = Map.of("request", 1);
        SemanticExecutionGraphScheduler.ProviderOutcome outcome = provider.execute(effectInput,
            new SemanticExecutionGraphScheduler.ExecutionContext(
                "g", "cell:effect", "e", "re", null, configuration, null, effectInput, null));
        equal(Map.of("observed", Map.of("request", 1)), outcome.outcomeValue(), "platform effect dispatch");
        Map<String, Object> unknownConfiguration = Map.of(
            "kind", "invoke-port", "portId", "p",
            "binding", Map.of("platformCapabilityId", "sda-unknown.v1", "configuration", Map.of()));
        try {
            provider.execute(Map.of(), new SemanticExecutionGraphScheduler.ExecutionContext(
                "g", "cell:unknown", "e", "re", null, unknownConfiguration, null, null, null));
            throw new AssertionError("an unknown platform capability must not dispatch");
        } catch (IllegalStateException expected) {
            check(expected.getMessage().contains("MISSING_SDA_PLATFORM_CAPABILITY"), "missing platform capability code");
        }
    }

    private static void semanticExecutionGraphCompilationProvider() throws Exception {
        Map<String, Object> fixture = object(JsonDocuments.read(Path.of(
            "conformance", "execution-graph", "fixtures", "graph-compilation.sources.json")));
        Map<String, Object> compiled = SemanticExecutionGraphCompilationProvider.compileSemanticExecutionGraph(
            Map.of(), object(fixture.get("sources")));
        Map<String, Object> graph = object(compiled.get("graph"));
        equal(string(fixture.get("expectedGraphDigest")), GraphNormalizer.canonicalGraphDigest(graph),
            "compilation provider canonical graph digest");
        equal(string(fixture.get("expectedGraphDigest")), compiled.get("canonicalGraphDigest"),
            "compilation provider returned digest");
        equal(graph, compiled.get("canonicalGraph"), "compilation provider canonical graph");
    }

    private static void semanticExecutionGraphExecutionProvider() throws Exception {
        Map<String, Object> fixture = object(JsonDocuments.read(Path.of(
            "conformance", "execution-graph", "fixtures", "for-each-parity.plan.v3.json")));
        Map<String, Object> plan = new LinkedHashMap<>(object(fixture.get("plan")));
        plan.remove("realizationOverlay");
        Map<String, Object> configuration = new LinkedHashMap<>();
        configuration.put("rootExecutionId", fixture.get("rootExecutionId"));
        configuration.put("overlayBindings", parityOverlayRule());
        Map<String, Object> context = new LinkedHashMap<>();
        context.put("providers", parityProviders());
        Map<String, Object> carrier = new LinkedHashMap<>();
        carrier.put("plan", plan);
        carrier.put("input", fixture.get("input"));
        Map<String, Object> result = SemanticExecutionGraphExecutionProvider.executeSemanticExecutionGraph(
            configuration, carrier, context);
        equal("completed", result.get("disposition"), "execution provider disposition");
        Map<String, Object> expectedOutcome = new LinkedHashMap<>();
        expectedOutcome.put("passed", true);
        expectedOutcome.put("cases", List.of("alpha", "beta", "gamma"));
        equal(expectedOutcome, result.get("outcome"), "execution provider outcome");
        equal("sha256:ce3a29784a10bc8414694afd727555a099c43247a9bbd8e8f9d414eb5a58fa8c",
            result.get("observedPathDigest"), "execution provider observed path digest");
    }

    @SuppressWarnings("unchecked")
    private static void loadMemoryScenarioGraphLoader() throws Exception {
        LoadMemoryScenario.MemoryScenario loaded = LoadMemoryScenario.load(memoryPlan());
        Map<String, Object> outcome = object(loaded.createScenario(Map.of("observer", "none")));
        equal("demo", outcome.get("scenario"), "in-memory scenario output");
        equal(Map.of("observer", "none"), outcome.get("context"), "in-memory scenario context");
        List<String> moduleIds = loaded.modules().stream().map(module -> string(module.get("id"))).toList();
        equal(List.of(
            LoadMemoryScenario.ORIGIN + MEMORY_BODY + "/Composition.java",
            LoadMemoryScenario.ORIGIN + MEMORY_BODY + "/Helper.java"), moduleIds, "in-memory scenario module ids");
        equal(moduleIds, loaded.accesses().stream()
            .filter(access -> "resource".equals(access.get("kind")))
            .map(access -> string(access.get("id"))).toList(), "in-memory scenario resource accesses");
        check(loaded.externalDependencies().isEmpty(), "in-memory scenario has no external dependencies");

        Map<String, Object> digestMismatch = memoryPlan();
        List<Object> mismatchFiles = (List<Object>) digestMismatch.get("files");
        Map<String, Object> second = new LinkedHashMap<>(object(mismatchFiles.get(1)));
        second.put("digest", "sha256:" + "0".repeat(64));
        mismatchFiles.set(1, second);
        expectMemoryFailure("MEMORY_RESOURCE_DIGEST_MISMATCH", digestMismatch);

        Map<String, Object> duplicate = memoryPlan();
        List<Object> duplicateFiles = (List<Object>) duplicate.get("files");
        duplicateFiles.add(new LinkedHashMap<>(object(duplicateFiles.get(0))));
        expectMemoryFailure("MEMORY_RESOURCE_COLLISION", duplicate);

        Map<String, Object> missing = memoryPlan();
        missing.put("selectedScenarioId", "absent");
        expectMemoryFailure("MEMORY_SELECTED_SCENARIO_MISSING", missing);

        Map<String, Object> unadmitted = memoryPlan();
        ((List<Object>) unadmitted.get("files")).add(memoryFile(MEMORY_BODY + "/pom.xml", MEMORY_POM));
        expectMemoryFailure("MEMORY_EXTERNAL_DEPENDENCY_NOT_ADMITTED:org.example:demo", unadmitted);

        Map<String, Object> unresolvable = memoryPlan();
        ((List<Object>) unresolvable.get("files")).add(memoryFile(MEMORY_BODY + "/pom.xml", MEMORY_POM));
        unresolvable.put("admittedExternalDependencies", List.of(Map.of("name", "org.example:demo")));
        expectMemoryFailure("MEMORY_EXTERNAL_DEPENDENCY_VERSION_MISMATCH:org.example:demo", unresolvable);
    }

    private static void expectMemoryFailure(String code, Map<String, Object> plan) {
        try {
            LoadMemoryScenario.load(plan);
        } catch (IllegalStateException expected) {
            check(expected.getMessage() != null && expected.getMessage().contains(code),
                "expected " + code + " but observed " + expected.getMessage());
            return;
        }
        throw new AssertionError("expected in-memory scenario failure " + code);
    }

    private static Map<String, Object> memoryPlan() {
        List<Object> files = new ArrayList<>();
        files.add(memoryFile(MEMORY_BODY + "/Composition.java", MEMORY_COMPOSITION));
        files.add(memoryFile(MEMORY_BODY + "/Helper.java", MEMORY_HELPER));
        Map<String, Object> receiptPlan = new LinkedHashMap<>();
        receiptPlan.put("scenarioId", "demo");
        Map<String, Object> receipt = new LinkedHashMap<>();
        receipt.put("base", MEMORY_BASE);
        receipt.put("plan", receiptPlan);
        Map<String, Object> plan = new LinkedHashMap<>();
        plan.put("files", files);
        plan.put("receipts", List.of(receipt));
        plan.put("selectedScenarioId", "demo");
        return plan;
    }

    private static Map<String, Object> memoryFile(String relativePath, String content) {
        Map<String, Object> file = new LinkedHashMap<>();
        file.put("relativePath", relativePath);
        file.put("content", content);
        file.put("digest", memoryDigest(content));
        return file;
    }

    private static String memoryDigest(String content) {
        try {
            byte[] hashed = MessageDigest.getInstance("SHA-256").digest(content.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(hashed.length * 2);
            for (byte value : hashed) {
                hex.append(Character.forDigit((value >> 4) & 0xf, 16));
                hex.append(Character.forDigit(value & 0xf, 16));
            }
            return "sha256:" + hex;
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    private static List<Map<String, Object>> parityOverlayRule() {
        return List.of(
            overlayBindingRule("sda-memory-scenario-loader.v1", "provider:parity.fold:body"),
            overlayBindingRule("parity-compare", "provider:parity.compare"));
    }

    private static Map<String, Object> overlayBindingRule(String mechanicId, String providerProfileId) {
        Map<String, Object> rule = new LinkedHashMap<>();
        rule.put("mechanicId", mechanicId);
        rule.put("providerProfileId", providerProfileId);
        rule.put("providerProfileDigest", "sha256:" + "0".repeat(64));
        rule.put("implementationRef", "fixture");
        return rule;
    }

    private static Map<String, SemanticExecutionGraphScheduler.Provider> parityProviders() {
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
        providers.put("provider:parity.fold:body", (input, context) -> {
            Map<String, Object> element = object(input);
            Map<String, Object> value = new LinkedHashMap<>();
            value.put("caseId", element.get("caseId"));
            value.put("actual", element.get("actual"));
            value.put("expected", element.get("expected"));
            return new SemanticExecutionGraphScheduler.ProviderOutcome(value);
        });
        providers.put("provider:parity.compare", (input, context) -> {
            List<?> results = (List<?>) input;
            boolean passed = true;
            List<Object> cases = new ArrayList<>();
            for (Object item : results) {
                Map<String, Object> result = object(item);
                if (!java.util.Objects.equals(result.get("actual"), result.get("expected"))) passed = false;
                cases.add(result.get("caseId"));
            }
            Map<String, Object> value = new LinkedHashMap<>();
            value.put("passed", passed);
            value.put("cases", cases);
            return new SemanticExecutionGraphScheduler.ProviderOutcome(value);
        });
        return providers;
    }

    private static void run(String name, CheckedRunnable test) throws Exception {
        tests++;
        try {
            test.run();
            passed++;
            System.out.println("PASS " + name);
        } catch (Throwable failure) {
            System.err.println("FAIL " + name + ": " + failure);
            failure.printStackTrace(System.err);
        }
    }

    private static void sharedExecutionFixtures(boolean generated) throws Exception {
        Path corpus = Path.of("conformance", "corpus", "execution");
        Map<String, String> expectations = loadExpectations();
        List<Path> fixtures;
        try (var paths = Files.list(corpus)) {
            fixtures = paths.filter(path -> path.toString().endsWith(".json")).sorted().toList();
        }
        equal(5, fixtures.size(), "the Java runner must consume all five shared fixtures");
        for (Path fixturePath : fixtures) {
            run("shared fixture " + fixturePath.getFileName(), () -> executeFixture(fixturePath, expectations, generated));
        }
    }

    private static void executeFixture(
        Path fixturePath,
        Map<String, String> expectations,
        boolean generated
    ) throws Exception {
        Map<String, Object> fixture = object(JsonDocuments.read(fixturePath));
        String fixtureId = string(fixture.get("fixtureId"));
        Scenario scenario = scenario(object(fixture.get("scenario")));
        Queue<Map<String, Object>> admissions = new ArrayDeque<>();
        admissions.add(object(fixture.get("admitInput")));
        if (fixture.get("admitOutcome") != null) admissions.add(object(fixture.get("admitOutcome")));
        List<ExecutionStepObservation> observations = new ArrayList<>();
        ContractValidator validator = fixtureValidator(admissions);
        ExecutionAuthorityResolver authority = event -> CompletableFuture.completedFuture(
            new ExecutionAuthority(event.executionAuthorityId(), event.executionAuthorityId()));
        SemanticExecutor executor = fixtureExecutor(fixture.get("executeEventAuthority"));
        String executionId = fixtureId + ".execution";
        ScenarioExecution result = generated
            ? new ScenarioKernelExecution(validator, authority, executor, new DispositionResolver(), observations::add)
                .execute(scenario, new ExecuteOptions(executionId, executionId, fixture.get("input"))).join()
            : new ScenarioKernel(validator, authority, executor, new DispositionResolver(), observations::add)
                .execute(scenario, new ExecuteOptions(executionId, executionId, fixture.get("input"))).join();
        equal(expectations.get(fixtureId), result.disposition().wireValue(), fixtureId + " disposition");
        verifyClosure(scenario, executionId, observations);
    }

    private static void cancellationPropagation() {
        CompletableFuture<Object> activeAdmission = new CompletableFuture<>();
        Scenario scenario = scenario(
            "cancellation.scenario",
            "input.v1",
            "cancellation.authority.v1",
            "outcome.v1",
            false
        );
        ScenarioKernel kernel = new ScenarioKernel(
            (contract, value) -> activeAdmission,
            event -> CompletableFuture.completedFuture(new ExecutionAuthority(event.executionAuthorityId(), valueIdentity())),
            (authority, input) -> CompletableFuture.completedFuture(input),
            new DispositionResolver(),
            observation -> {}
        );
        CompletableFuture<ScenarioExecution> execution = kernel.execute(
            scenario,
            new ExecuteOptions("cancel.execution", "cancel.execution", Map.of())
        );
        check(execution.cancel(true), "execution should be cancellable");
        check(activeAdmission.isCancelled(), "cancellation must propagate to the active Java stage");

        List<ExecutionStepObservation> observations = new ArrayList<>();
        ScenarioKernel cancelledPortKernel = new ScenarioKernel(
            (contract, value) -> CompletableFuture.completedFuture(value),
            event -> CompletableFuture.completedFuture(new ExecutionAuthority(event.executionAuthorityId(), valueIdentity())),
            (authority, input) -> CompletableFuture.failedFuture(new CancellationException("cancelled")),
            new DispositionResolver(),
            observations::add
        );
        try {
            cancelledPortKernel.execute(scenario, new ExecuteOptions("port.cancel", "port.cancel", Map.of())).join();
            throw new AssertionError("port cancellation must escape the kernel");
        } catch (CancellationException expected) {
            equal(List.of("admit-input", "resolve-event-authority"),
                observations.stream().map(ExecutionStepObservation::stepId).toList(),
                "cancellation is not a semantic vector outcome");
        }
    }

    private static void authorityRemainsCanonicalData() {
        List<String> contracts = new ArrayList<>();
        List<String> authorities = new ArrayList<>();
        ContractValidator validator = (contract, value) -> {
            contracts.add(contract.contractId());
            return CompletableFuture.completedFuture(value);
        };
        ExecutionAuthorityResolver resolver = event -> {
            authorities.add(event.executionAuthorityId());
            return CompletableFuture.completedFuture(new ExecutionAuthority(event.executionAuthorityId(), valueIdentity()));
        };
        Scenario scenario = scenario("authority.scenario", "input.contract.unique", "authority.unique", "outcome.contract.unique", true);
        ScenarioExecution result = new ScenarioKernel(
            validator,
            resolver,
            (authority, input) -> CompletableFuture.completedFuture(input),
            new DispositionResolver(),
            observation -> {}
        ).execute(scenario, new ExecuteOptions("authority.execution", "authority.execution", Map.of())).join();
        equal(List.of("input.contract.unique", "outcome.contract.unique"), contracts,
            "contract selection must come from scenario input/outcome authority");
        equal(List.of("authority.unique"), authorities,
            "execution authority selection must come from scenario event authority");
        equal(Disposition.TERMINATED, result.disposition(),
            "terminal disposition must come from scenario outcome authority");
    }

    private static void fatalErrorsPropagate() {
        Scenario scenario = scenario("fatal.scenario", "input.v1", "fatal.authority.v1", "outcome.v1", false);
        ScenarioKernel kernel = new ScenarioKernel(
            (contract, value) -> CompletableFuture.completedFuture(value),
            event -> CompletableFuture.completedFuture(new ExecutionAuthority(event.executionAuthorityId(), valueIdentity())),
            (authority, input) -> CompletableFuture.failedFuture(new AssertionError("fatal")),
            new DispositionResolver(),
            observation -> {}
        );
        try {
            kernel.execute(scenario, new ExecuteOptions("fatal.execution", "fatal.execution", Map.of())).join();
            throw new AssertionError("fatal JVM errors must propagate beyond the scenario outcome model");
        } catch (java.util.concurrent.CompletionException error) {
            check(error.getCause() instanceof AssertionError, "fatal JVM error must remain the completion cause");
        }
    }

    private static void consumerPhysicalMechanics() throws Exception {
        AdmittedConsumerPlatform platform = new AdmittedConsumerPlatform(Map.of(), Map.of());
        Map<String, Object> document = object(platform.readDocument(
            Path.of("conformance", "corpus", "execution", "happy-path.json")));
        equal("scenario-execution.happy-path.v1", document.get("fixtureId"), "contract document reading");
        equal("{\"a\":{\"y\":2},\"z\":1}", platform.canonicalize(Map.of("z", 1L, "a", Map.of("y", 2L))),
            "canonicalization");
        Map<String, Object> schema = schema("value");
        Object value = Map.of("value", "accepted");
        check(platform.admitSchema(schema, value) == value, "schema admission should retain the admitted value");
        equal(Map.of("next", 1L), platform.projectTransition(Map.of("output", Map.of("next", 1L)), value),
            "transition projection");
        equal(Map.of("runtime", "authority"), platform.projectRuntime(Map.of("runtime", "authority")),
            "runtime projection");
        equal("{\"result\":2}", platform.deliverInterface("{\"value\":1}", input -> Map.of(
            "result", ((Number) object(input).get("value")).longValue() + 1)), "interface delivery");
        StringBuilder artifact = new StringBuilder();
        platform.deliverArtifact(Map.of("result", 2L), artifact);
        equal("{\"result\":2}\n", artifact.toString(), "artifact delivery");
        try {
            platform.admitSchema(Map.of("$ref", "other.v1"), Map.of());
            throw new AssertionError("unsupported schema mechanics must not be guessed");
        } catch (IllegalStateException expected) {
            check(expected.getMessage().contains("MISSING_SDA_PLATFORM_CAPABILITY"), "missing mechanic error code");
        }
    }

    private static void zeroCodeConsumerDelivery() {
        Scenario scenario = scenario("delivery.scenario", "delivery.input.v1", "delivery.authority.v1", "delivery.outcome.v1", false);
        Map<String, Map<String, Object>> schemas = Map.of(
            "delivery.input.v1", schema("value"),
            "delivery.outcome.v1", schema("result")
        );
        Function<Object, Object> handler = input -> Map.of("result", object(input).get("value"));
        AdmittedConsumerPlatform platform = new AdmittedConsumerPlatform(
            schemas,
            Map.of("delivery.authority.v1", new ExecutionAuthority("delivery.authority.v1", handler))
        );
        String delivered = platform.deliverScenarioInterface(
            "{\"value\":\"accepted\"}",
            scenario,
            "delivery.execution"
        ).toCompletableFuture().join();
        equal("{\"disposition\":\"completed\",\"outcome\":{\"result\":\"accepted\"}}", delivered,
            "the admitted Java platform must deliver the scenario circuit end to end");
        equal(CANONICAL_STEPS, platform.observations().stream().map(ExecutionStepObservation::stepId).toList(),
            "zero-code delivery must preserve kernel telemetry closure");
    }

    private static void authorityTransformation() {
        SemanticTransformationEngine engine = new SemanticTransformationEngine();
        Map<String, Object> expression = Map.of(
            "op", "map",
            "from", Map.of("op", "path", "from", "input", "path", "items"),
            "as", "item",
            "value", Map.of("op", "path", "from", "item", "path", "value")
        );
        equal(List.of("a", "b"), engine.transform(expression, Map.of(
            "items", List.of(Map.of("value", "a"), Map.of("value", "b")))),
            "transformation must derive its outcome from input authority");
        equal(List.of("different"), engine.transform(expression, Map.of(
            "items", List.of(Map.of("value", "different")))),
            "transformation must not return a predeclared outcome");
        equal(true, engine.transform(Map.of(
            "op", "includes",
            "in", Map.of("op", "literal", "value", "if (value)"),
            "value", Map.of("op", "literal", "value", "if (")
        ), Map.of()), "transformation includes must support canonical string containers");
        equal(true, engine.transform(Map.of(
            "op", "includes",
            "in", Map.of("op", "literal", "value", List.of("branch", "throw")),
            "value", Map.of("op", "literal", "value", "throw")
        ), Map.of()), "transformation includes must preserve canonical array behavior");
        try {
            engine.transform(Map.of("op", "unknown"), Map.of());
            throw new AssertionError("unknown transformation mechanics must not be guessed");
        } catch (IllegalStateException expected) {
            check(expected.getMessage().contains("MISSING_SDA_PLATFORM_CAPABILITY"), "missing mechanic error code");
        }
    }

    private static void durableArtifactMaterialization() throws Exception {
        Path root = Files.createTempDirectory("sda-java-artifact-");
        try {
            AtomicFilesystemArtifactStore.ArtifactReference reference =
                new AtomicFilesystemArtifactStore().store("artifact-content", root, "artifacts", "result.txt");
            equal("artifact-content", Files.readString(reference.path()), "durable artifact content");
            equal("e7ba55ec4b1cbb1e2a7f7c8a959e545f4db0230bf1e0a84396990601a1cd63ed",
                reference.sha256(), "durable artifact digest");
        } finally {
            try (var paths = Files.walk(root)) {
                for (Path path : paths.sorted(java.util.Comparator.reverseOrder()).toList()) Files.deleteIfExists(path);
            }
        }
    }

    private static void filesystemArtifactStoreGraphProvider() throws Exception {
        Path root = Files.createTempDirectory("sda-java-artifact-store-");
        try {
            Map<String, Object> configuration = new LinkedHashMap<>();
            configuration.put("contentPath", "payload.content");
            configuration.put("targetPath", "reference");
            configuration.put("directory", "artifacts");
            configuration.put("logicalName", "artifact.txt");
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("content", "artifact-content");
            Map<String, Object> input = new LinkedHashMap<>();
            input.put("payload", payload);
            input.put("reference", new LinkedHashMap<>());
            Map<String, Object> context = new LinkedHashMap<>();
            context.put("rootExecutionId", "java-artifact-proof");
            Map<String, Object> result = object(SemanticExecutionGraphArtifactStoreProvider.storeArtifact(
                configuration, input, context, root.resolve("application-binding.node.json").toUri(), null));
            Map<String, Object> reference = object(result.get("reference"));
            Path destination = root.resolve("artifacts").resolve("artifact.txt");
            equal(destination.toString(), reference.get("path"), "artifact store reference path");
            equal("artifact-content", Files.readString(Path.of(string(reference.get("path")))),
                "artifact store file content");
            equal(16L, reference.get("byteLength"), "artifact store byte length");
            equal("e7ba55ec4b1cbb1e2a7f7c8a959e545f4db0230bf1e0a84396990601a1cd63ed",
                reference.get("sha256"), "artifact store content digest");
            equal("sha256:e7ba55ec4b1cbb1e2a7f7c8a959e545f4db0230bf1e0a84396990601a1cd63ed",
                reference.get("byteSha256"), "artifact store byte digest");
            equal("java-artifact-proof", reference.get("rootExecutionId"), "artifact store root execution id");
        } finally {
            try (var paths = Files.walk(root)) {
                for (Path path : paths.sorted(java.util.Comparator.reverseOrder()).toList()) Files.deleteIfExists(path);
            }
        }
    }

    private static ContractValidator fixtureValidator(Queue<Map<String, Object>> behaviors) {
        return (contract, value) -> {
            Map<String, Object> behavior = behaviors.remove();
            return "reject".equals(behavior.get("outcome"))
                ? CompletableFuture.failedFuture(new ContractAdmissionException("fixture rejection"))
                : CompletableFuture.completedFuture(behavior.get("admittedValue"));
        };
    }

    private static SemanticExecutor fixtureExecutor(Object encodedBehavior) {
        return (authority, input) -> {
            if (encodedBehavior == null) return CompletableFuture.completedFuture(input);
            Map<String, Object> behavior = object(encodedBehavior);
            return "throw".equals(behavior.get("outcome"))
                ? CompletableFuture.failedFuture(new IllegalStateException("fixture execution failure"))
                : CompletableFuture.completedFuture(behavior.get("candidateOutcome"));
        };
    }

    private static void verifyClosure(
        Scenario scenario,
        String executionId,
        List<ExecutionStepObservation> observations
    ) {
        check(!observations.isEmpty(), "execution must produce testimony");
        List<String> observedSteps = observations.stream().map(ExecutionStepObservation::stepId).toList();
        equal(CANONICAL_STEPS.subList(0, observedSteps.size()), observedSteps, "canonical step prefix");
        for (int index = 0; index < observations.size(); index++) {
            ExecutionStepObservation observation = observations.get(index);
            equal(executionId, observation.executionId(), "execution lineage");
            equal(executionId, observation.rootExecutionId(), "root lineage");
            equal(scenario.scenarioId(), observation.scenarioId(), "scenario lineage");
            equal(index, observation.sequence(), "canonical sequence");
            boolean stoppedEarly = index == observations.size() - 1 && observations.size() < CANONICAL_STEPS.size();
            if (stoppedEarly) check(observation.status() != ExecutionObservationStatus.OBSERVED,
                "an early stop must testify to its terminal status");
            else equal(ExecutionObservationStatus.OBSERVED, observation.status(), "completed step status");
        }
    }

    private static Map<String, String> loadExpectations() throws Exception {
        Map<String, String> expectations = new HashMap<>();
        try (var paths = Files.list(Path.of("conformance", "expectations", "execution"))) {
            for (Path path : paths.filter(item -> item.toString().endsWith(".json")).toList()) {
                Map<String, Object> document = object(JsonDocuments.read(path));
                expectations.put(string(document.get("fixtureId")), string(object(document.get("expected")).get("disposition")));
            }
        }
        return expectations;
    }

    private static Scenario scenario(Map<String, Object> encoded) {
        Map<String, Object> input = object(encoded.get("input"));
        Map<String, Object> event = object(encoded.get("event"));
        Map<String, Object> outcome = object(encoded.get("outcome"));
        return new Scenario(
            string(encoded.get("scenarioId")),
            new ScenarioInput(string(input.get("inputId")), contract(object(input.get("contract"))), (String) input.get("semanticType")),
            new ScenarioEvent(
                string(event.get("eventId")),
                string(event.get("executionAuthorityId")),
                (String) event.get("executionAuthorityVersion"),
                (String) event.get("executionAuthorityDigest")
            ),
            new ScenarioOutcome(
                string(outcome.get("outcomeId")),
                contract(object(outcome.get("contract"))),
                null,
                (String) outcome.get("semanticType"),
                Boolean.TRUE.equals(outcome.get("terminal"))
            ),
            (String) encoded.get("name"),
            (String) encoded.get("description"),
            null
        );
    }

    private static Scenario scenario(
        String scenarioId,
        String inputContract,
        String authorityId,
        String outcomeContract,
        boolean terminal
    ) {
        return new Scenario(
            scenarioId,
            new ScenarioInput("input", new ContractReference(inputContract, null, null, null), null),
            new ScenarioEvent("event", authorityId, null, null),
            new ScenarioOutcome("outcome", new ContractReference(outcomeContract, null, null, null), null, null, terminal),
            null,
            null,
            null
        );
    }

    private static ContractReference contract(Map<String, Object> encoded) {
        return new ContractReference(
            string(encoded.get("contractId")),
            (String) encoded.get("schemaId"),
            (String) encoded.get("version"),
            (String) encoded.get("digest")
        );
    }

    private static Map<String, Object> schema(String property) {
        return Map.of(
            "type", "object",
            "required", List.of(property),
            "additionalProperties", false,
            "properties", Map.of(property, Map.of("type", "string", "minLength", 1L))
        );
    }

    private static Function<Object, Object> valueIdentity() {
        return Function.identity();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> object(Object value) {
        return (Map<String, Object>) value;
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> objects(Object value) {
        return (List<Map<String, Object>>) value;
    }

    private static String string(Object value) {
        return (String) value;
    }

    private static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }

    private static void equal(Object expected, Object actual, String message) {
        if (!java.util.Objects.equals(expected, actual)) {
            throw new AssertionError(message + ": expected=" + expected + " actual=" + actual);
        }
    }

    @FunctionalInterface
    private interface CheckedRunnable {
        void run() throws Exception;
    }
}
