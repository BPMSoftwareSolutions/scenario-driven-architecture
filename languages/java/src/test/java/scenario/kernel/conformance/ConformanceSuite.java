package scenario.kernel.conformance;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Queue;
import java.util.concurrent.CancellationException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import scenario.kernel.adapters.AtomicFilesystemArtifactStore;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.adapters.SemanticTransformationEngine;
import scenario.kernel.adapters.SemanticTransformationRefusalException;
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
import scenario.kernel.platform.GraphDispatchPolicy;
import scenario.kernel.platform.GraphNormalizer;
import scenario.kernel.platform.GovernedEffectContext;
import scenario.kernel.platform.GovernedEffectPorts;
import scenario.kernel.platform.LoadMemoryScenario;
import scenario.kernel.platform.SemanticContractCatalogAdmission;
import scenario.kernel.platform.SemanticExecutionGraphArtifactStoreProvider;
import scenario.kernel.platform.SemanticExecutionGraphCompilationProvider;
import scenario.kernel.platform.SemanticExecutionGraphCompiler;
import scenario.kernel.platform.SemanticExecutionGraphConsumerHost;
import scenario.kernel.platform.SemanticExecutionGraphDeclaredReadProvider;
import scenario.kernel.platform.SemanticExecutionGraphEffectProvider;
import scenario.kernel.platform.SemanticExecutionGraphExecutionProvider;
import scenario.kernel.platform.SemanticExecutionGraphMechanicProvider;
import scenario.kernel.platform.SemanticExecutionGraphOverlayProvider;
import scenario.kernel.platform.SemanticExecutionGraphScheduler;
import scenario.kernel.platform.SemanticExecutionGraphValidator;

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
                run("bounded recurrence repeats only through its recurrence edge", ConformanceSuite::boundedRecurrence);
                run("recurrence consumes a declared input budget", ConformanceSuite::budgetedRecurrence);
                run("route-cancelled recurrence follows its cancellation edge", ConformanceSuite::routeCancelledRecurrence);
                run("failure and cancellation use declared exceptional routes", ConformanceSuite::exceptionalRoutes);
                run("selection executes one declared branch", ConformanceSuite::selectionBranch);
                run("first-admitted join continues once and cancels later legs", ConformanceSuite::firstAdmittedJoin);
                run("broadcast and all-required join wait for three legs", ConformanceSuite::broadcastAllRequiredJoin);
                run("nested decomposition returns through its parent outcome", ConformanceSuite::nestedDecomposition);
                run("decomposed transformation retains its entering carrier", ConformanceSuite::decomposedTransformationCarrier);
                run("physical effects require a physical cell and provider testimony", ConformanceSuite::physicalEffectAdmission);
                run("observational physical descent", ConformanceSuite::observationalPhysicalDescent);
                run("graph compilation parity", ConformanceSuite::graphCompilationParity);
                run("graph classification parity", ConformanceSuite::graphClassificationParity);
                run("graph effect descent parity", ConformanceSuite::graphEffectDescentParity);
                run("nested scenario root scope", ConformanceSuite::graphRootScopeParity);
                run("a step entered on null computes from null", ConformanceSuite::nullEnteringInputGraph);
                run("declared outcome variant classification", ConformanceSuite::declaredVariantClassification);
                run("semantic execution graph overlay provider", ConformanceSuite::semanticExecutionGraphOverlayProvider);
                run("semantic execution graph mechanic provider", ConformanceSuite::semanticExecutionGraphMechanicProvider);
                run("semantic execution graph declared read provider", ConformanceSuite::semanticExecutionGraphDeclaredReadProvider);
                run("semantic execution graph effect provider", ConformanceSuite::semanticExecutionGraphEffectProvider);
                run("semantic execution graph compilation provider", ConformanceSuite::semanticExecutionGraphCompilationProvider);
                run("semantic execution graph execution provider", ConformanceSuite::semanticExecutionGraphExecutionProvider);
                concurrentDispatchConformance();
                run("native contract admission carrier entry", ConformanceSuite::nativeContractAdmissionCarrierEntry);
                run("load memory scenario graph loader", ConformanceSuite::loadMemoryScenarioGraphLoader);
                run("projected consumer graph host", ConformanceSuite::projectedConsumerGraphHost);
                run("governed credential reference binding", ConformanceSuite::governedCredentialBinding);
                run("governed http exchange endpoint admission", ConformanceSuite::governedExchangeEndpointAdmission);
                run("governed loopback http exchange", ConformanceSuite::governedLoopbackExchange);
                run("declared governed effect port resolves through the host", ConformanceSuite::governedEffectHostDispatch);
                run("semantic contract catalog admission", ConformanceSuite::contractCatalogAdmissionSuppliesSemanticValue);
                run("semantic contract catalog alias reference", ConformanceSuite::contractCatalogAdmissionResolvesSchemaReferences);
                run("semantic contract catalog unknown contract", ConformanceSuite::contractCatalogAdmissionRejectsUnknownContract);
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

    private static void graphClassificationParity() throws Exception {
        Map<String, Object> fixture = object(JsonDocuments.read(Path.of(
            "conformance", "execution-graph", "fixtures", "graph-compilation-classification.sources.json")));
        Map<String, Object> compiled = new SemanticExecutionGraphCompiler().compile(object(fixture.get("sources")));
        Map<String, Object> graph = object(compiled.get("graph"));
        equal(string(fixture.get("expectedGraphDigest")), GraphNormalizer.canonicalGraphDigest(graph),
            "graph classification digest");
        equal(((Number) fixture.get("expectedCellCount")).intValue(), objects(graph.get("cells")).size(),
            "graph classification cell count");
        equal(((Number) fixture.get("expectedEdgeCount")).intValue(), objects(graph.get("edges")).size(),
            "graph classification edge count");
        Map<String, Map<String, Object>> classified = new LinkedHashMap<>();
        for (Map<String, Object> cell : objects(graph.get("cells"))) {
            Object classifications = object(cell.get("outcome")).get("variantClassifications");
            if (classifications != null) classified.put(string(cell.get("cellId")), object(classifications));
        }
        equal(2, classified.size(), "graph classification classified cell count");
        equal(map("SUCCESS", "success", "FAILURE", "failure"),
            classified.get("cell:scenario:root"), "scenario outcome classifications");
        equal(map("SUCCESS", "success", "FAILURE", "failure", "CANCELLED", "failure"),
            classified.get("cell:mechanic:root.fold"), "operation outcome classifications");
    }

    private static void graphEffectDescentParity() throws Exception {
        Map<String, Object> fixture = object(JsonDocuments.read(Path.of(
            "conformance", "execution-graph", "fixtures", "graph-compilation-effect-descent.sources.json")));
        Map<String, Object> compiled = new SemanticExecutionGraphCompiler().compile(object(fixture.get("sources")));
        Map<String, Object> graph = object(compiled.get("graph"));
        equal(string(fixture.get("expectedGraphDigest")), GraphNormalizer.canonicalGraphDigest(graph),
            "effect descent graph digest");
        equal(((Number) fixture.get("expectedCellCount")).intValue(), objects(graph.get("cells")).size(),
            "effect descent cell count");
        equal(((Number) fixture.get("expectedEdgeCount")).intValue(), objects(graph.get("edges")).size(),
            "effect descent edge count");
        Map<String, Object> provider = null;
        Map<String, Object> physical = null;
        for (Map<String, Object> cell : objects(graph.get("cells"))) {
            if ("cell:provider:exchange".equals(cell.get("cellId"))) provider = cell;
            if ("cell:physical:exchange".equals(cell.get("cellId"))) physical = cell;
        }
        check(provider != null && physical != null, "the effect descent materializes provider and physical cells");
        equal("provider", provider.get("altitude"), "descent provider altitude");
        equal("physical", physical.get("altitude"), "descent physical altitude");
        equal(provider.get("cellId"), physical.get("parentCellId"), "the physical cell descends from the provider cell");
        equal(true, object(physical.get("execution")).get("observational"),
            "a descent without a declared primitive profile is observational");
        equal("sda-governed-http-exchange-port.v1", object(physical.get("execution")).get("primitiveProfileId"),
            "the primitive profile falls back to the effect mechanic");
    }

    private static void graphRootScopeParity() throws Exception {
        Map<String, Object> fixture = object(JsonDocuments.read(Path.of(
            "conformance", "execution-graph", "fixtures", "graph-compilation-root-scope.sources.json")));
        Map<String, Object> compiled = new SemanticExecutionGraphCompiler().compile(object(fixture.get("sources")));
        Map<String, Object> graph = object(compiled.get("graph"));
        equal(string(fixture.get("expectedGraphDigest")), GraphNormalizer.canonicalGraphDigest(graph),
            "root scope graph digest");
        equal(((Number) fixture.get("expectedCellCount")).intValue(), objects(graph.get("cells")).size(),
            "root scope cell count");
        equal(((Number) fixture.get("expectedEdgeCount")).intValue(), objects(graph.get("edges")).size(),
            "root scope edge count");
        List<Map<String, Object>> bindings = new ArrayList<>();
        java.util.LinkedHashSet<String> mechanicIds = new java.util.LinkedHashSet<>();
        for (Map<String, Object> slot : objects(graph.get("requiredProviderSlots"))) mechanicIds.add(string(slot.get("mechanicId")));
        for (String mechanicId : mechanicIds) {
            bindings.add(map("mechanicId", mechanicId, "providerProfileId", "provider:root-scope",
                "providerProfileDigest", "sha256:" + "0".repeat(64), "implementationRef", "fixture-provider"));
        }
        Map<String, Object> carrier = new LinkedHashMap<>();
        carrier.put("canonicalGraph", graph);
        carrier.put("canonicalGraphDigest", GraphNormalizer.canonicalGraphDigest(graph));
        Map<String, Object> overlay = SemanticExecutionGraphOverlayProvider.buildSemanticExecutionGraphOverlay(
            map("targetId", "java", "bindings", bindings), carrier);
        Map<String, Object> plan = new LinkedHashMap<>();
        plan.put("executionEmbodimentPlanType", "consumer-execution-embodiment-plan.v3");
        plan.put("target", "java");
        plan.put("canonicalGraph", graph);
        plan.put("canonicalGraphDigest", GraphNormalizer.canonicalGraphDigest(graph));
        plan.put("realizationOverlay", overlay);
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = Map.of(
            "provider:root-scope", SemanticExecutionGraphMechanicProvider.createMechanicProvider());
        Map<String, Object> execution = object(fixture.get("execution"));
        Map<String, Object> result = new SemanticExecutionGraphScheduler(plan, providers)
            .execute(execution.get("input"), string(execution.get("rootExecutionId")));
        equal("completed", result.get("disposition"), "root scope disposition");
        equal(execution.get("expectedOutcome"), result.get("outcome"), "root scope outcome");
        equal(string(execution.get("expectedObservedPathDigest")), result.get("observedPathDigest"),
            "root scope observed path digest");
    }

    // A decomposed transformation port is re-entered on the input it entered with, a recorded
    // null included, on the serial loop and the graph-v2 coordinator
    // (conformance/execution-graph/fixtures/graph-execution-null-entering-input.sources.json).
    private static void nullEnteringInputGraph() throws Exception {
        Map<String, Object> fixture = object(JsonDocuments.read(Path.of(
            "conformance", "execution-graph", "fixtures", "graph-execution-null-entering-input.sources.json")));
        List<String> failures = new ArrayList<>();
        for (Map<String, Object> declared : objects(fixture.get("graphs"))) {
            Map<String, Object> sources = new LinkedHashMap<>(object(fixture.get("sources")));
            sources.putAll(object(declared.get("declaration")));
            Map<String, Object> graph = object(new SemanticExecutionGraphCompiler().compile(sources).get("graph"));
            String graphType = string(declared.get("graphType"));
            equal(graphType, graph.get("graphType"), "null entering input graph type");
            equal(string(declared.get("expectedGraphDigest")), GraphNormalizer.canonicalGraphDigest(graph),
                graphType + " null entering input graph digest");
            equal(((Number) declared.get("expectedCellCount")).intValue(), objects(graph.get("cells")).size(),
                graphType + " null entering input cell count");
            equal(((Number) declared.get("expectedEdgeCount")).intValue(), objects(graph.get("edges")).size(),
                graphType + " null entering input edge count");
            java.util.TreeSet<String> mechanicIds = new java.util.TreeSet<>();
            for (Map<String, Object> slot : objects(graph.get("requiredProviderSlots"))) mechanicIds.add(string(slot.get("mechanicId")));
            List<Map<String, Object>> overlayBindings = new ArrayList<>();
            for (String mechanicId : mechanicIds) {
                overlayBindings.add(map("mechanicId", mechanicId, "providerProfileId", "provider:null-entering-input",
                    "providerProfileDigest", "sha256:" + "0".repeat(64), "implementationRef", "fixture-provider"));
            }
            for (Map<String, Object> execution : objects(fixture.get("executions"))) {
                Map<String, Object> configuration = new LinkedHashMap<>();
                configuration.put("rootExecutionId", fixture.get("rootExecutionId"));
                configuration.put("overlayBindings", overlayBindings);
                Map<String, Object> carrier = new LinkedHashMap<>();
                carrier.put("canonicalGraph", graph);
                carrier.put("input", execution.get("input"));
                Map<String, Object> context = new LinkedHashMap<>();
                context.put("providers", Map.of("provider:null-entering-input", SemanticExecutionGraphMechanicProvider.createMechanicProvider()));
                Map<String, Object> result = SemanticExecutionGraphExecutionProvider.executeSemanticExecutionGraph(
                    configuration, carrier, context);
                if (!"completed".equals(result.get("disposition")) || !java.util.Objects.equals(execution.get("expectedOutcome"), result.get("outcome"))) {
                    failures.add(graphType + ": " + execution.get("label") + ": " + result.get("disposition") + " " + result.get("outcome"));
                }
            }
        }
        equal(List.of(), failures, "a step entered on null computes from null");
    }

    private static void declaredVariantClassification() throws Exception {
        Map<String, Object> classified = graphCell("cell:classified", map("variants", List.of("SUCCESS", "FAILURE")));
        object(classified.get("outcome")).put("variantClassifications", map("FAILURE", "failure"));
        Map<String, Object> undeclared = graphCell("cell:undeclared", map("variants", List.of("SUCCESS", "FAILURE")));
        Map<String, Object> succeeding = graphCell("cell:succeeding", map("terminal", true));
        object(succeeding.get("outcome")).put("variantClassifications", map("SUCCESS", "success"));
        Map<String, Object> classifiedEdge = graphEdge("edge:classified", "sequence", classified, undeclared, map());
        Map<String, Object> undeclaredEdge = graphEdge("edge:undeclared", "sequence", undeclared, succeeding, map());
        Map<String, Object> source = graph("variant-classification", classified,
            List.of(classified, undeclared, succeeding), List.of(classifiedEdge, undeclaredEdge), map());
        Map<String, Object> overlay = overlayFor(source, map());
        equal("ADMITTED", new SemanticExecutionGraphValidator().validate(source, overlay).get("disposition"),
            "variant classification admission");
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
        providers.put("provider:cell:classified", (input, context) ->
            new SemanticExecutionGraphScheduler.ProviderOutcome(map("stage", "classified"), "FAILURE", "completed"));
        providers.put("provider:cell:undeclared", (input, context) ->
            new SemanticExecutionGraphScheduler.ProviderOutcome(map("stage", "undeclared"), "FAILURE", "completed"));
        providers.put("provider:cell:succeeding", (input, context) -> new SemanticExecutionGraphScheduler.ProviderOutcome(input));
        Map<String, Object> result = new SemanticExecutionGraphScheduler(source, overlay,
            SemanticExecutionGraphScheduler.Options.of(providers)).execute(map("request", true));
        equal("completed", result.get("disposition"), "variant classification disposition");
        List<Map<String, Object>> cells = objects(result.get("cellTestimony"));
        equal("FAILURE", cells.get(0).get("outcomeVariant"), "declared failing variant");
        equal("completed", cells.get(0).get("disposition"), "declared failing variant disposition");
        equal("failure", cells.get(0).get("outcomeClassification"), "declared failing variant classification");
        check(!cells.get(1).containsKey("outcomeClassification"), "undeclared variant carries no classification");
        equal("success", cells.get(2).get("outcomeClassification"), "declared succeeding variant classification");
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
        // As the node reference and csharp answer it: an absent path is a declared null value.
        equal(null, missing.outcomeValue(), "mechanic absent path is null");
        equal("VALUE", missing.outcomeVariant(), "mechanic absent path variant");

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

    private static void nativeContractAdmissionCarrierEntry() throws Exception {
        Map<String, Object> configuration = map(
            "kind", "invoke-port",
            "portId", "admit",
            "binding", map(
                "platformCapabilityId", "sda-schema-contract-admission.v1",
                "configuration", map("expression", map("op", "literal", "value", map("admitted", true)))));
        Map<String, Object> admit = graphCell("cell:admit", map(
            "authorityId", "operation:sda-schema-contract-admission.v1",
            "inputContract", "input.v1",
            "outcomeContract", "semantic-value.v1",
            "terminal", true,
            "configuration", configuration));
        Map<String, Object> source = graph("native-admission", admit, List.of(admit), List.of(), map());
        source.put("requiredProviderSlots", List.of(map(
            "slotId", "slot:cell:admit",
            "cellId", "cell:admit",
            "mechanicId", "sda-schema-contract-admission.v1",
            "profileConstraints", List.of("profile-bound"))));
        Map<String, Object> schema = map(
            "type", "object",
            "required", List.of("value"),
            "additionalProperties", false,
            "properties", map("value", map("type", "string", "minLength", 1)));
        Map<String, Object> plan = map(
            "executionEmbodimentPlanType", "consumer-execution-embodiment-plan.v3",
            "target", "java",
            "canonicalGraph", source,
            "canonicalGraphDigest", GraphNormalizer.canonicalGraphDigest(source),
            "contractCatalog", map("contracts", map("input.v1", map("schema", schema))));
        Map<String, Object> carrierConfiguration = map("targetId", "java", "overlayBindings", List.of());
        Map<String, Object> accepted = SemanticExecutionGraphExecutionProvider.executeSemanticExecutionGraph(
            carrierConfiguration, map("plan", plan, "input", map("value", "ok")), map());
        equal("completed", accepted.get("disposition"), "native admission carrier disposition");
        equal(map("admitted", true), accepted.get("outcome"), "native admission carrier outcome");
        Map<String, Object> rejected = SemanticExecutionGraphExecutionProvider.executeSemanticExecutionGraph(
            carrierConfiguration, map("plan", plan, "input", map("value", 7L)), map());
        equal("rejected", rejected.get("disposition"), "native admission carrier rejected disposition");
        equal("INPUT_REJECTED", rejected.get("outcomeVariant"), "native admission carrier rejected variant");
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

    private static void projectedConsumerGraphHost() throws Exception {
        Map<String, Object> fixture = object(JsonDocuments.read(Path.of(
            "conformance", "execution-graph", "fixtures", "graph-host-effect.plan.v3.json")));
        Map<String, Object> plan = object(fixture.get("plan"));
        Map<String, Object> expected = object(fixture.get("expected"));
        String rootExecutionId = string(fixture.get("rootExecutionId"));
        List<Map<String, Object>> dispatched = new ArrayList<>();
        Map<String, SemanticExecutionGraphConsumerHost.EventPort> eventPorts = new LinkedHashMap<>();
        eventPorts.put("observeGovernedHttpExchange", (binding, input, context) -> {
            Map<String, Object> record = new LinkedHashMap<>();
            record.put("capability", binding.get("providerCapabilityId"));
            record.put("input", input);
            record.put("rootExecutionId", context.get("rootExecutionId"));
            record.put("rootInput", context.get("rootInput"));
            dispatched.add(record);
            Map<String, Object> outcome = new LinkedHashMap<>();
            outcome.put("observedExchange", input);
            return outcome;
        });
        SemanticExecutionGraphConsumerHost host = new SemanticExecutionGraphConsumerHost(eventPorts, Map.of());

        Map<String, Object> result = host.executeGraphPlan(
            Map.of("plan", plan), fixture.get("input"), Map.of("rootExecutionId", rootExecutionId));
        equal(expected.get("disposition"), result.get("disposition"), "graph host effect disposition");
        equal(expected.get("outcome"), result.get("outcome"), "graph host effect outcome");
        equal(expected.get("observedPathDigest"), object(result.get("graphExecution")).get("observedPathDigest"),
            "graph host effect observed path digest");
        equal(1, dispatched.size(), "graph host dispatches the declared effect exactly once");
        equal("sda-governed-http-exchange-port.v1", dispatched.get(0).get("capability"),
            "graph host effect capability");
        equal(fixture.get("input"), dispatched.get(0).get("input"), "graph host effect input");
        equal(rootExecutionId, dispatched.get(0).get("rootExecutionId"), "graph host effect root execution");
        equal(fixture.get("input"), dispatched.get(0).get("rootInput"), "graph host effect root input");

        List<Map<String, Object>> rejectedDispatches = new ArrayList<>();
        Map<String, SemanticExecutionGraphConsumerHost.EventPort> rejectingPorts = new LinkedHashMap<>();
        rejectingPorts.put("observeGovernedHttpExchange", (binding, input, context) -> {
            rejectedDispatches.add(Map.of("input", input));
            return Map.of();
        });
        SemanticExecutionGraphConsumerHost rejectingHost =
            new SemanticExecutionGraphConsumerHost(rejectingPorts, Map.of());
        Map<String, Object> rejected = rejectingHost.executeGraphPlan(
            Map.of("plan", plan), Map.of("value", 42L), Map.of("rootExecutionId", rootExecutionId));
        equal("rejected", rejected.get("disposition"), "graph host rejects a wrong input contract");
        equal("INPUT_REJECTED", object(rejected.get("graphExecution")).get("outcomeVariant"),
            "graph host rejected input variant");
        check(rejectedDispatches.isEmpty(), "a rejected input contract must not dispatch the effect");

        Map<String, Object> undeclaredGraph = object(JsonDocuments.parse(
            JsonDocuments.canonicalize(plan.get("canonicalGraph"))));
        for (Object rawCell : objects(undeclaredGraph.get("cells"))) {
            Map<String, Object> execution = object(object(rawCell).get("execution"));
            if (execution.get("configuration") instanceof Map<?, ?> configuration
                && configuration.get("binding") instanceof Map<?, ?> binding) {
                object(binding).put("platformCapabilityId", "sda-undeclared-effect-port.v1");
            }
        }
        String undeclaredDigest = GraphNormalizer.canonicalGraphDigest(undeclaredGraph);
        Map<String, Object> undeclaredOverlay = new LinkedHashMap<>(object(plan.get("realizationOverlay")));
        undeclaredOverlay.put("canonicalGraphDigest", undeclaredDigest);
        Map<String, Object> undeclaredPlan = new LinkedHashMap<>(plan);
        undeclaredPlan.put("canonicalGraph", undeclaredGraph);
        undeclaredPlan.put("canonicalGraphDigest", undeclaredDigest);
        undeclaredPlan.put("realizationOverlay", undeclaredOverlay);
        Map<String, Object> undeclaredResult = host.executeGraphPlan(
            Map.of("plan", undeclaredPlan), fixture.get("input"), Map.of("rootExecutionId", rootExecutionId));
        equal("failed", undeclaredResult.get("disposition"), "an undeclared port fails the graph");
        Map<String, Object> failure = object(undeclaredResult.get("outcome"));
        check(string(failure.get("message")).contains("MISSING_SDA_PLATFORM_CAPABILITY"),
            "an undeclared port reports MISSING_SDA_PLATFORM_CAPABILITY");
    }

    private static void governedCredentialBinding() {
        GovernedEffectContext effectContext = GovernedEffectContext.builder()
            .credentialReader(reference -> "secret")
            .randomId(() -> "fixed")
            .now(() -> Instant.EPOCH)
            .build();
        Map<String, Object> request = map(
            "credentialReference", "RAPID_API_KEY",
            "invocationIdentity", "equity-market-price-evidence.v1",
            "requestingCapabilityId", "resolve-equity-market-price-evidence",
            "endpointAuthorityDigest", "sha256:endpoint",
            "effectScope", "ONE_BOUNDED_HTTPS_EXCHANGE_NO_REDIRECT_NO_RETRY",
            "effectLineage", new ArrayList<>());
        Map<String, Object> evidence = object(GovernedEffectPorts.bindExternalCredentialReference(
            governedCredentialConfiguration(), request, governedExecutionContext("execution:g"), effectContext));
        equal("BOUND", evidence.get("disposition"), "governed credential binding disposition");
        equal("rapidapi-x-rapidapi-key.v1", evidence.get("credentialInjectionRuleId"), "governed credential rule id");
        String bindingId = string(evidence.get("opaqueBindingId"));
        check(bindingId.startsWith("opaque-credential-binding:"), "opaque binding id is minted");
        check(effectContext.credentialBindings().containsKey(bindingId), "one-use binding is stored on the effect context");
        equal("secret", effectContext.credentialBindings().get(bindingId).credential(), "binding retains the credential");
        check(!JsonDocuments.canonicalize(evidence).contains("secret"), "evidence discloses no credential bytes");

        Map<String, Object> mismatched = new LinkedHashMap<>(request);
        mismatched.put("requestingCapabilityId", "some-other-capability");
        Map<String, Object> rejected = object(GovernedEffectPorts.bindExternalCredentialReference(
            governedCredentialConfiguration(), mismatched, governedExecutionContext("execution:g"), effectContext));
        equal("IDENTITY_MISMATCH", rejected.get("disposition"), "unadmitted capability is an identity mismatch");

        Map<String, Object> unknown = new LinkedHashMap<>(request);
        unknown.put("credentialReference", "UNAUTHORIZED_KEY");
        Map<String, Object> unauthorized = object(GovernedEffectPorts.bindExternalCredentialReference(
            governedCredentialConfiguration(), unknown, governedExecutionContext("execution:g"), effectContext));
        equal("UNAUTHORIZED_REFERENCE", unauthorized.get("disposition"), "unknown reference is unauthorized");
    }

    private static void governedExchangeEndpointAdmission() {
        GovernedEffectContext effectContext = GovernedEffectContext.builder().now(() -> Instant.EPOCH).build();
        Map<String, Object> payload = map(
            "requestUrl", "https://example.invalid/api",
            "method", "GET",
            "endpointAuthorityDigest", "sha256:endpoint",
            "requestBodyText", "",
            "timeoutMilliseconds", 1000,
            "maxResponseBytes", 1024,
            "safeHeaders", map(),
            "allowedResponseHeaders", List.of());
        Map<String, Object> evidence = object(GovernedEffectPorts.observeGovernedHttpExchange(
            map("endpointAuthorities", List.of()), payload, governedExecutionContext("execution:g"), effectContext));
        equal("rejected-endpoint", evidence.get("disposition"), "unadmitted endpoint is rejected");
        equal("endpoint-admission", evidence.get("reachedStage"), "unadmitted endpoint stops at admission");
        equal(0, ((Number) evidence.get("exchangeCount")).intValue(), "unadmitted endpoint performs no exchange");
    }

    private static void governedLoopbackExchange() throws Exception {
        List<Map<String, Object>> observations = new ArrayList<>();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            byte[] requestBody = exchange.getRequestBody().readAllBytes();
            observations.add(map(
                "method", exchange.getRequestMethod(),
                "credential", exchange.getRequestHeaders().getFirst("x-test-api-key"),
                "body", new String(requestBody, StandardCharsets.UTF_8)));
            byte[] responseBody;
            if ("/large".equals(exchange.getRequestURI().getPath())) {
                responseBody = ("{\"value\":\"" + "x".repeat(2048) + "\"}").getBytes(StandardCharsets.UTF_8);
            } else {
                responseBody = "{\"accepted\":true,\"status\":200}".getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("set-cookie", "credential=secret");
            }
            exchange.getResponseHeaders().set("content-type", "application/json");
            exchange.getResponseHeaders().set("x-request-id", "request-" + observations.size());
            exchange.sendResponseHeaders(200, responseBody.length);
            exchange.getResponseBody().write(responseBody);
            exchange.close();
        });
        server.start();
        try {
            String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort();
            String digest = "sha256:" + "a".repeat(64);
            int[] sequence = {0};
            GovernedEffectContext effectContext = GovernedEffectContext.builder()
                .credentialReader(reference -> "secret")
                .randomId(() -> "proof-" + (++sequence[0]))
                .now(() -> Instant.EPOCH)
                .allowLoopbackHttpForConformance(true)
                .build();
            Map<String, Object> bindingConfiguration = governedHttpCredentialConfiguration(digest);
            Map<String, Object> bindingRequest = map(
                "contractId", "bind-external-credential-reference-input.v1",
                "payload", map(
                    "credentialReference", "TEST_GOVERNED_MODEL_KEY",
                    "invocationIdentity", "invocation-proof-1",
                    "requestingCapabilityId", "execute-governed-model-invocation",
                    "endpointAuthorityDigest", digest,
                    "effectScope", "governed-model-invocation"));
            Map<String, Object> binding = object(GovernedEffectPorts.bindExternalCredentialReference(
                bindingConfiguration, bindingRequest, governedExecutionContext("governed.execution"), effectContext));
            equal("BOUND", binding.get("disposition"), "loopback credential binding disposition");

            Map<String, Object> httpConfiguration = governedHttpConfiguration(baseUrl, digest);
            Map<String, Object> evidence = object(GovernedEffectPorts.observeGovernedHttpExchange(
                httpConfiguration, governedExchangeRequest(baseUrl + "/ok", digest, binding, map()),
                governedExecutionContext("governed.execution"), effectContext));
            equal("completed", evidence.get("disposition"), "loopback exchange disposition");
            equal("completed", evidence.get("transportDisposition"), "loopback transport disposition");
            equal(200, ((Number) evidence.get("httpStatus")).intValue(), "loopback http status");
            equal(1, ((Number) evidence.get("exchangeCount")).intValue(), "loopback exchange count");
            equal(1, observations.size(), "loopback server observed one exchange");
            equal("Bearer secret", observations.get(0).get("credential"), "credential header is injected");
            equal("{\"prompt\":\"proof\"}", observations.get(0).get("body"), "request body is transmitted");
            check(evidence.get("allowedResponseHeaders") instanceof Map<?, ?> retained
                && retained.containsKey("content-type") && retained.containsKey("x-request-id"),
                "allowed response headers are retained");
            check(!((Map<?, ?>) evidence.get("allowedResponseHeaders")).containsKey("set-cookie"),
                "disallowed response header is withheld");
            check(!JsonDocuments.canonicalize(evidence).contains("secret"), "exchange evidence discloses no credential bytes");

            Map<String, Object> oversizedBinding = object(GovernedEffectPorts.bindExternalCredentialReference(
                bindingConfiguration, bindingRequest, governedExecutionContext("governed.execution"), effectContext));
            Map<String, Object> oversized = object(GovernedEffectPorts.observeGovernedHttpExchange(
                httpConfiguration,
                governedExchangeRequest(baseUrl + "/large", digest, oversizedBinding, map("maxResponseBytes", 32)),
                governedExecutionContext("governed.execution"), effectContext));
            equal("oversized-response-rejected", oversized.get("disposition"), "oversized response disposition");
            equal("oversized", oversized.get("transportDisposition"), "oversized transport disposition");
            check(oversized.get("responseBodyBytes") == null, "oversized response body is withheld");
            equal(32, ((Number) oversized.get("boundedBytes")).intValue(), "oversized response is bounded");
        } finally {
            server.stop(0);
        }
    }

    private static void governedEffectHostDispatch() throws Exception {
        Map<String, Object> fixture = object(JsonDocuments.read(Path.of(
            "conformance", "execution-graph", "fixtures", "graph-host-effect.plan.v3.json")));
        Map<String, Object> plan = object(fixture.get("plan"));
        SemanticExecutionGraphConsumerHost host = new SemanticExecutionGraphConsumerHost(Map.of(), Map.of());
        Map<String, Object> result = host.executeGraphPlan(
            Map.of("plan", plan), fixture.get("input"),
            Map.of("rootExecutionId", string(fixture.get("rootExecutionId"))));
        equal("terminated", result.get("disposition"), "a declared governed effect port resolves through the host");
        Map<String, Object> outcome = object(result.get("outcome"));
        equal("governed-http-exchange-evidence.v1", outcome.get("contractId"),
            "the built-in governed exchange evidence is returned without host injection");
    }

    private static void contractCatalogAdmissionSuppliesSemanticValue() {
        Map<String, Object> catalog = map("contracts", map(
            "live-equity-price-request.v1", map("schema", map(
                "type", "object",
                "required", List.of("contractId"),
                "properties", map("contractId", map("const", "live-equity-price-request.v1"))))));
        SemanticContractCatalogAdmission admission = new SemanticContractCatalogAdmission(catalog);

        check(admission.admits("live-equity-price-request.v1", map("contractId", "live-equity-price-request.v1")),
            "a const schema admits its declared value");
        check(!admission.admits("live-equity-price-request.v1", map("contractId", "other.v1")),
            "a const schema rejects a non-matching value");
        check(admission.admits("semantic-value.v1", map("anything", 1L)),
            "the platform semantic-value contract is injected and admits any value");
    }

    private static void contractCatalogAdmissionResolvesSchemaReferences() {
        Map<String, Object> commonSchema = map(
            "$id", "https://schemas.example/sidefx-semantic-common.schema.json",
            "$defs", map("digest", map("type", "string", "pattern", "^sha256:[a-f0-9]{64}$")));
        Map<String, Object> requestSchema = map(
            "$id", "https://schemas.example/sidefx-semantic-provider-resolution.schema.json",
            "type", "object",
            "additionalProperties", false,
            "required", List.of("resolutionDigest", "authorityDigest"),
            "properties", map(
                "resolutionDigest", map("$ref", "sidefx-semantic-common.schema.json#/$defs/digest"),
                "authorityDigest", map("$ref", "https://schemas.example/sidefx-semantic-common.schema.json#/$defs/digest")));
        Map<String, Object> catalog = map("contracts", map(
            "common", map(
                "schemaRef", "sidefx-semantic-common.schema.json",
                "schemaId", "https://schemas.example/sidefx-semantic-common.schema.json",
                "schema", commonSchema),
            "request.v1", map(
                "schemaRef", "sidefx-semantic-provider-resolution.schema.json",
                "schemaId", "https://schemas.example/sidefx-semantic-provider-resolution.schema.json",
                "schema", requestSchema)));
        SemanticContractCatalogAdmission admission = new SemanticContractCatalogAdmission(catalog);

        check(admission.admits("request.v1", map(
                "resolutionDigest", "sha256:" + "a".repeat(64),
                "authorityDigest", "sha256:" + "b".repeat(64))),
            "a $ref resolves through its filename and schemaId aliases");
        check(!admission.admits("request.v1", map(
                "resolutionDigest", "sha256:" + "a".repeat(64),
                "authorityDigest", "not-a-digest")),
            "a value violating the referenced schema is rejected");
    }

    private static void contractCatalogAdmissionRejectsUnknownContract() {
        Map<String, Object> catalog = map("contracts", map(
            "known.v1", map("schema", map("type", "object"))));
        SemanticContractCatalogAdmission admission = new SemanticContractCatalogAdmission(catalog);
        try {
            admission.admits("absent.v1", map());
            throw new AssertionError("an unknown contract must be a missing platform capability");
        } catch (RuntimeException expected) {
            check(expected.getMessage() != null
                && expected.getMessage().contains("MISSING_SDA_PLATFORM_CAPABILITY"),
                "an unknown contract reports MISSING_SDA_PLATFORM_CAPABILITY");
        }
    }

    private static Map<String, Object> governedCredentialConfiguration() {
        return map("credentialAuthorities", List.of(map(
            "referenceName", "RAPID_API_KEY",
            "source", "environment",
            "requestingCapabilityIds", List.of("resolve-equity-market-price-evidence"),
            "endpointAuthorityDigests", List.of("sha256:endpoint"),
            "effectScopes", List.of("ONE_BOUNDED_HTTPS_EXCHANGE_NO_REDIRECT_NO_RETRY"),
            "injectionRule", map("id", "rapidapi-x-rapidapi-key.v1", "headerName", "X-RapidAPI-Key"))));
    }

    private static Map<String, Object> governedHttpCredentialConfiguration(String digest) {
        return map("credentialAuthorities", List.of(map(
            "referenceName", "TEST_GOVERNED_MODEL_KEY",
            "source", "environment",
            "requestingCapabilityIds", List.of("execute-governed-model-invocation"),
            "endpointAuthorityDigests", List.of(digest),
            "effectScopes", List.of("governed-model-invocation"),
            "lifetimeMilliseconds", 60000,
            "injectionRule", map("id", "test-header-key.v1", "headerName", "x-test-api-key"))));
    }

    private static Map<String, Object> governedHttpConfiguration(String baseUrl, String digest) {
        return map(
            "endpointAuthorities", List.of(map(
                "endpointAuthorityDigest", digest,
                "urlPrefixes", List.of(baseUrl + "/"),
                "methods", List.of("POST"),
                "allowedRequestHeaders", List.of("content-type"),
                "allowedResponseHeaders", List.of("content-type", "x-request-id"))),
            "credentialInjectionRules", List.of(map(
                "id", "test-header-key.v1", "headerName", "x-test-api-key", "valuePrefix", "Bearer ")));
    }

    private static Map<String, Object> governedExchangeRequest(
        String requestUrl, String digest, Map<String, Object> binding, Map<String, Object> overrides
    ) {
        Map<String, Object> payload = map(
            "exchangeKind", "success",
            "invocationIdentity", "invocation-proof-1",
            "endpointAuthorityDigest", digest,
            "requestUrl", requestUrl,
            "method", "POST",
            "safeHeaders", map("content-type", "application/json"),
            "requestBodyText", "{\"prompt\":\"proof\"}",
            "opaqueCredentialBinding", map(
                "bindingId", binding.get("opaqueBindingId"),
                "credentialInjectionRuleId", binding.get("credentialInjectionRuleId")),
            "credentialInjectionRuleId", binding.get("credentialInjectionRuleId"),
            "timeoutMilliseconds", 1000,
            "maxResponseBytes", 4096,
            "allowedResponseHeaders", List.of("content-type", "x-request-id"),
            "lineageId", "local-server-proof");
        payload.putAll(overrides);
        return map("contractId", "observe-governed-http-exchange-input.v1", "payload", payload);
    }

    private static SemanticExecutionGraphScheduler.ExecutionContext governedExecutionContext(String rootExecutionId) {
        return new SemanticExecutionGraphScheduler.ExecutionContext(
            "graph", "cell", "cell:execution", rootExecutionId, null, null, null, null, null);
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

    private static final String GRAPH_AUTHORITY_DIGEST = "sha256:" + "a".repeat(64);

    private static Map<String, Object> map(Object... entries) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (int index = 0; index < entries.length; index += 2) {
            result.put((String) entries[index], entries[index + 1]);
        }
        return result;
    }

    private static Map<String, Object> graphCell(String id) {
        return graphCell(id, map());
    }

    private static Map<String, Object> graphCell(String id, Map<String, Object> options) {
        boolean slot = !Boolean.FALSE.equals(options.get("slot"));
        String altitude = options.get("altitude") != null ? string(options.get("altitude")) : "mechanic";
        String kind = options.get("kind") != null ? string(options.get("kind")) : ("physical".equals(altitude) ? "physical" : "mechanic");
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("portId", id + ":input");
        input.put("contractId", options.get("inputContract") != null ? options.get("inputContract") : "value.v1");
        if (options.get("cardinality") != null) input.put("cardinality", options.get("cardinality"));
        Map<String, Object> execution = new LinkedHashMap<>();
        execution.put("kind", kind);
        execution.put("authorityId", options.get("authorityId") != null ? options.get("authorityId") : "authority:" + id);
        execution.put("authorityDigest", GRAPH_AUTHORITY_DIGEST);
        execution.put("protocolRef", "cell-execution-protocol.v1");
        if (slot) execution.put("providerSlotId", "slot:" + id);
        if (options.get("primitiveProfileId") != null) execution.put("primitiveProfileId", options.get("primitiveProfileId"));
        if (options.get("configuration") != null) execution.put("configuration", options.get("configuration"));
        Map<String, Object> outcome = new LinkedHashMap<>();
        outcome.put("portId", id + ":outcome");
        outcome.put("contractId", options.get("outcomeContract") != null ? options.get("outcomeContract") : "value.v1");
        outcome.put("variants", options.get("variants") != null ? options.get("variants") : List.of("SUCCESS"));
        Map<String, Object> cell = new LinkedHashMap<>();
        cell.put("cellId", id);
        cell.put("semanticAddress", "fixture/" + id);
        cell.put("altitude", altitude);
        cell.put("parentCellId", options.get("parentCellId"));
        cell.put("input", input);
        cell.put("execution", execution);
        cell.put("outcome", outcome);
        cell.put("sourcePointers", List.of("fixture.json#/" + id));
        cell.put("sourceAuthorityDigests", List.of(GRAPH_AUTHORITY_DIGEST));
        if (Boolean.TRUE.equals(options.get("terminal"))) cell.put("terminal", true);
        return cell;
    }

    private static Map<String, Object> graphEdge(
        String id, String kind, Map<String, Object> from, Map<String, Object> to, Map<String, Object> options
    ) {
        Map<String, Object> edge = new LinkedHashMap<>();
        edge.put("edgeId", id);
        edge.put("kind", kind);
        Map<String, Object> fromPort = new LinkedHashMap<>();
        fromPort.put("cellId", from.get("cellId"));
        fromPort.put("portId", object(from.get("outcome")).get("portId"));
        Map<String, Object> toPort = new LinkedHashMap<>();
        toPort.put("cellId", to.get("cellId"));
        toPort.put("portId", "return".equals(kind)
            ? object(to.get("outcome")).get("portId") : object(to.get("input")).get("portId"));
        edge.put("from", fromPort);
        edge.put("to", toPort);
        edge.put("edgeContractId", object(to.get("input")).get("contractId"));
        edge.put("authorityDigest", GRAPH_AUTHORITY_DIGEST);
        edge.put("sourcePointers", List.of("fixture.json#/edges/" + id));
        edge.putAll(options);
        return edge;
    }

    private static Map<String, Object> graph(
        String id,
        Map<String, Object> root,
        List<Map<String, Object>> cells,
        List<Map<String, Object>> edges,
        Map<String, Object> options
    ) {
        Map<String, Object> graph = new LinkedHashMap<>();
        graph.put("graphType", "sda-semantic-execution-graph.v1");
        graph.put("graphId", "graph:" + id);
        graph.put("graphVersion", "1.0.0");
        graph.put("rootCellId", root.get("cellId"));
        graph.put("authority", map("capabilityId", id, "authorityDigest", GRAPH_AUTHORITY_DIGEST, "sourceRefs", List.of("fixture.json")));
        graph.put("cells", cells);
        graph.put("edges", edges);
        graph.put("decompositions", options.getOrDefault("decompositions", List.of()));
        graph.put("edgeGroups", options.getOrDefault("edgeGroups", List.of()));
        graph.put("recurrenceAuthorities", options.getOrDefault("recurrenceAuthorities", List.of()));
        List<Map<String, Object>> slots = new ArrayList<>();
        for (Map<String, Object> cell : cells) {
            Object slotId = object(cell.get("execution")).get("providerSlotId");
            if (slotId != null) {
                slots.add(map("slotId", slotId, "cellId", cell.get("cellId"), "mechanicId", cell.get("cellId"),
                    "profileConstraints", List.of("deterministic")));
            }
        }
        graph.put("requiredProviderSlots", slots);
        return graph;
    }

    private static Map<String, Object> overlayFor(Map<String, Object> graph, Map<String, Object> providersByCell) {
        Map<String, Object> overlay = new LinkedHashMap<>();
        overlay.put("overlayType", "execution-graph-realization-overlay.v1");
        overlay.put("overlayId", "overlay:" + graph.get("graphId") + ":java");
        overlay.put("graphId", graph.get("graphId"));
        overlay.put("canonicalGraphDigest", GraphNormalizer.canonicalGraphDigest(graph));
        overlay.put("targetId", "java");
        List<Map<String, Object>> bindings = new ArrayList<>();
        for (Map<String, Object> slot : objects(graph.get("requiredProviderSlots"))) {
            String cellId = string(slot.get("cellId"));
            bindings.add(map(
                "slotId", slot.get("slotId"),
                "cellId", cellId,
                "mechanicId", slot.get("mechanicId"),
                "providerProfileId", providersByCell.getOrDefault(cellId, "provider:" + cellId),
                "providerProfileDigest", GraphNormalizer.sha256(Map.of("cellId", cellId)),
                "implementationRef", "fixture-provider"));
        }
        overlay.put("providerBindings", bindings);
        overlay.put("physicalCells", List.of());
        overlay.put("physicalEdges", List.of());
        return overlay;
    }

    private static void boundedRecurrence() throws Exception {
        Map<String, Object> loop = graphCell("cell:loop", map("variants", List.of("CONTINUE", "STOP")));
        Map<String, Object> done = graphCell("cell:done", map("terminal", true));
        Map<String, Object> recur = graphEdge("edge:recur", "recurrence", loop, loop,
            map("selectsVariant", "CONTINUE", "groupId", "group:recur", "recurrenceAuthorityId", "recurrence:loop"));
        Map<String, Object> stop = graphEdge("edge:stop", "selection", loop, done,
            map("selectsVariant", "STOP", "groupId", "group:stop"));
        Map<String, Object> source = graph("recurrence", loop, List.of(loop, done), List.of(recur, stop), map(
            "edgeGroups", List.of(
                map("groupId", "group:recur", "kind", "recurrence", "edgeIds", List.of("edge:recur"), "policy", "bounded"),
                map("groupId", "group:stop", "kind", "selection", "edgeIds", List.of("edge:stop"),
                    "policy", "exactly-one", "exhaustive", true, "exclusive", true)),
            "recurrenceAuthorities", List.of(map(
                "recurrenceAuthorityId", "recurrence:loop", "continuationVariant", "CONTINUE", "stopVariant", "STOP",
                "maximumIterations", 3, "cancellationPolicy", "immediate", "authorityDigest", GRAPH_AUTHORITY_DIGEST))));
        Map<String, Object> overlay = overlayFor(source, map());
        equal("ADMITTED", new SemanticExecutionGraphValidator().validate(source, overlay).get("disposition"), "recurrence admission");
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
        providers.put("provider:cell:loop", (input, context) -> {
            long count = ((Number) object(input).get("count")).longValue();
            return new SemanticExecutionGraphScheduler.ProviderOutcome(map("count", count + 1), count < 2 ? "CONTINUE" : "STOP", "completed");
        });
        providers.put("provider:cell:done", (input, context) -> new SemanticExecutionGraphScheduler.ProviderOutcome(input));
        Map<String, Object> result = new SemanticExecutionGraphScheduler(source, overlay,
            SemanticExecutionGraphScheduler.Options.of(providers)).execute(map("count", 0));
        equal(3L, object(result.get("outcome")).get("count"), "bounded recurrence outcome");
        equal(2L, objects(result.get("edgeTestimony")).stream().filter(item -> "edge:recur".equals(item.get("edgeId"))).count(),
            "bounded recurrence traversals");
        Map<String, SemanticExecutionGraphScheduler.Provider> runaway = new LinkedHashMap<>();
        runaway.put("provider:cell:loop", (input, context) ->
            new SemanticExecutionGraphScheduler.ProviderOutcome(map("value", 1), "CONTINUE", "completed"));
        runaway.put("provider:cell:done", (input, context) -> new SemanticExecutionGraphScheduler.ProviderOutcome(input));
        expectFailureContains("RECURRENCE_BOUND_EXCEEDED", () ->
            new SemanticExecutionGraphScheduler(source, overlay, SemanticExecutionGraphScheduler.Options.of(runaway)).execute(map("count", 0)));
    }

    private static void budgetedRecurrence() throws Exception {
        Map<String, Object> loop = graphCell("cell:budgeted-loop", map("variants", List.of("RETRY", "REGENERATE", "STOP")));
        Map<String, Object> done = graphCell("cell:budgeted-done", map("terminal", true));
        Map<String, Object> retry = graphEdge("edge:budgeted-retry", "recurrence", loop, loop,
            map("selectsVariant", "RETRY", "groupId", "group:budgeted", "recurrenceAuthorityId", "recurrence:budgeted"));
        Map<String, Object> regenerate = graphEdge("edge:budgeted-regenerate", "recurrence", loop, loop,
            map("selectsVariant", "REGENERATE", "groupId", "group:budgeted", "recurrenceAuthorityId", "recurrence:budgeted"));
        Map<String, Object> stop = graphEdge("edge:budgeted-stop", "selection", loop, done,
            map("selectsVariant", "STOP", "groupId", "group:budgeted-stop"));
        Map<String, Object> source = graph("budgeted-recurrence", loop, List.of(loop, done), List.of(retry, regenerate, stop), map(
            "edgeGroups", List.of(
                map("groupId", "group:budgeted", "kind", "recurrence", "edgeIds", List.of("edge:budgeted-retry", "edge:budgeted-regenerate"), "policy", "bounded"),
                map("groupId", "group:budgeted-stop", "kind", "selection", "edgeIds", List.of("edge:budgeted-stop"),
                    "policy", "exactly-one", "exhaustive", true, "exclusive", true)),
            "recurrenceAuthorities", List.of(map(
                "recurrenceAuthorityId", "recurrence:budgeted", "continuationVariant", "RETRY",
                "continuationVariants", List.of("RETRY", "REGENERATE"), "stopVariant", "STOP", "maximumIterations", 10,
                "budgetContractId", "request.v1", "budgetValuePath", "/attemptBudget",
                "cancellationPolicy", "immediate", "authorityDigest", GRAPH_AUTHORITY_DIGEST))));
        Map<String, Object> overlay = overlayFor(source, map());
        equal("ADMITTED", new SemanticExecutionGraphValidator().validate(source, overlay).get("disposition"), "budget admission");
        int[] counter = {0};
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
        providers.put("provider:cell:budgeted-loop", (input, context) ->
            new SemanticExecutionGraphScheduler.ProviderOutcome(input, counter[0]++ % 2 == 1 ? "REGENERATE" : "RETRY", "completed"));
        providers.put("provider:cell:budgeted-done", (input, context) -> new SemanticExecutionGraphScheduler.ProviderOutcome(input));
        expectFailureContains("RECURRENCE_BOUND_EXCEEDED", () ->
            new SemanticExecutionGraphScheduler(source, overlay, SemanticExecutionGraphScheduler.Options.of(providers))
                .execute(map("attemptBudget", 2, "count", 0)));
        regenerate.put("selectsVariant", "UNDECLARED");
        List<String> codes = objects(new SemanticExecutionGraphValidator().validate(source, null).get("findings")).stream()
            .map(item -> string(item.get("code"))).toList();
        check(codes.contains("RECURRENCE_CONTINUATION_VARIANT_MISMATCH"), "continuation variant mismatch finding");
    }

    private static void routeCancelledRecurrence() throws Exception {
        Map<String, Object> loop = graphCell("cell:cancel-loop", map("variants", List.of("CONTINUE", "STOP")));
        Map<String, Object> done = graphCell("cell:cancel-done", map("terminal", true));
        Map<String, Object> cancelled = graphCell("cell:cancelled", map("terminal", true));
        Map<String, Object> recur = graphEdge("edge:cancel-recur", "recurrence", loop, loop,
            map("selectsVariant", "CONTINUE", "groupId", "group:cancel-recur", "recurrenceAuthorityId", "recurrence:cancel"));
        Map<String, Object> stop = graphEdge("edge:cancel-stop", "selection", loop, done,
            map("selectsVariant", "STOP", "groupId", "group:cancel-stop"));
        Map<String, Object> cancel = graphEdge("edge:cancel-route", "cancellation", loop, cancelled, map("groupId", "group:cancel-route"));
        Map<String, Object> source = graph("route-cancelled", loop, List.of(loop, done, cancelled), List.of(recur, stop, cancel), map(
            "edgeGroups", List.of(
                map("groupId", "group:cancel-recur", "kind", "recurrence", "edgeIds", List.of("edge:cancel-recur"), "policy", "bounded"),
                map("groupId", "group:cancel-stop", "kind", "selection", "edgeIds", List.of("edge:cancel-stop"),
                    "policy", "exactly-one", "exhaustive", true, "exclusive", true),
                map("groupId", "group:cancel-route", "kind", "cancellation", "edgeIds", List.of("edge:cancel-route"), "policy", "first-match")),
            "recurrenceAuthorities", List.of(map(
                "recurrenceAuthorityId", "recurrence:cancel", "continuationVariant", "CONTINUE", "stopVariant", "STOP",
                "maximumIterations", 3, "cancellationPolicy", "route-cancelled", "authorityDigest", GRAPH_AUTHORITY_DIGEST))));
        Map<String, Object> overlay = overlayFor(source, map());
        equal("ADMITTED", new SemanticExecutionGraphValidator().validate(source, overlay).get("disposition"), "route cancellation admission");
        int[] checks = {0};
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
        providers.put("provider:cell:cancel-loop", (input, context) ->
            new SemanticExecutionGraphScheduler.ProviderOutcome(input, "CONTINUE", "completed"));
        providers.put("provider:cell:cancel-done", (input, context) -> new SemanticExecutionGraphScheduler.ProviderOutcome(input));
        providers.put("provider:cell:cancelled", (input, context) -> {
            Map<String, Object> value = new LinkedHashMap<>(object(input));
            value.put("routedCancellation", true);
            return new SemanticExecutionGraphScheduler.ProviderOutcome(value);
        });
        Map<String, Object> result = new SemanticExecutionGraphScheduler(source, overlay,
            SemanticExecutionGraphScheduler.Options.builder(providers).cancelled(() -> ++checks[0] > 1).build())
            .execute(map());
        equal("completed", result.get("disposition"), "route cancellation disposition");
        equal(map("routedCancellation", true), result.get("outcome"), "route cancellation outcome");
        check(objects(result.get("edgeTestimony")).stream().anyMatch(item -> "edge:cancel-route".equals(item.get("edgeId"))),
            "route cancellation traversed its declared edge");
    }

    private static void exceptionalRoutes() throws Exception {
        for (String kind : List.of("failure", "cancellation")) {
            String variant = "failure".equals(kind) ? "FAILURE" : "CANCELLED";
            String disposition = "failure".equals(kind) ? "failed" : "cancelled";
            Map<String, Object> root = graphCell("cell:" + kind, map("variants", List.of(variant)));
            Map<String, Object> terminal = graphCell("cell:" + kind + ":terminal", map("terminal", true));
            Map<String, Object> route = graphEdge("edge:" + kind, kind, root, terminal, map("groupId", "group:" + kind));
            Map<String, Object> source = graph(kind, root, List.of(root, terminal), List.of(route), map(
                "edgeGroups", List.of(map("groupId", "group:" + kind, "kind", kind, "edgeIds", List.of("edge:" + kind), "policy", "first-match"))));
            Map<String, Object> overlay = overlayFor(source, map());
            equal("ADMITTED", new SemanticExecutionGraphValidator().validate(source, overlay).get("disposition"), kind + " route admission");
            Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
            providers.put("provider:cell:" + kind, (input, context) ->
                new SemanticExecutionGraphScheduler.ProviderOutcome(map("routed", kind), variant, disposition));
            providers.put("provider:cell:" + kind + ":terminal", (input, context) ->
                new SemanticExecutionGraphScheduler.ProviderOutcome(input));
            Map<String, Object> result = new SemanticExecutionGraphScheduler(source, overlay,
                SemanticExecutionGraphScheduler.Options.of(providers)).execute(map());
            equal(List.of("edge:" + kind), objects(result.get("edgeTestimony")).stream().map(item -> item.get("edgeId")).toList(),
                kind + " exceptional route");
        }
    }

    private static void selectionBranch() throws Exception {
        Map<String, Object> root = graphCell("cell:choose", map("variants", List.of("LEFT", "RIGHT")));
        Map<String, Object> left = graphCell("cell:left", map("terminal", true));
        Map<String, Object> right = graphCell("cell:right", map("terminal", true));
        Map<String, Object> leftEdge = graphEdge("edge:left", "selection", root, left, map("selectsVariant", "LEFT", "groupId", "group:choice"));
        Map<String, Object> rightEdge = graphEdge("edge:right", "selection", root, right, map("selectsVariant", "RIGHT", "groupId", "group:choice"));
        Map<String, Object> source = graph("selection", root, List.of(root, left, right), List.of(leftEdge, rightEdge), map(
            "edgeGroups", List.of(map("groupId", "group:choice", "kind", "selection", "edgeIds", List.of("edge:left", "edge:right"),
                "policy", "exactly-one", "exhaustive", true, "exclusive", true))));
        Map<String, Object> overlay = overlayFor(source, map());
        equal("ADMITTED", new SemanticExecutionGraphValidator().validate(source, overlay).get("disposition"), "selection admission");
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
        providers.put("provider:cell:choose", (input, context) ->
            new SemanticExecutionGraphScheduler.ProviderOutcome(map("chosen", "left"), "LEFT", "completed"));
        providers.put("provider:cell:left", (input, context) -> {
            Map<String, Object> value = new LinkedHashMap<>(object(input));
            value.put("result", "left");
            return new SemanticExecutionGraphScheduler.ProviderOutcome(value);
        });
        providers.put("provider:cell:right", (input, context) -> new SemanticExecutionGraphScheduler.ProviderOutcome(map("result", "right")));
        Map<String, Object> result = new SemanticExecutionGraphScheduler(source, overlay,
            SemanticExecutionGraphScheduler.Options.of(providers)).execute(map("request", true));
        equal("left", object(result.get("outcome")).get("result"), "selection outcome");
        equal(List.of("cell:choose", "cell:left"), objects(result.get("cellTestimony")).stream().map(item -> item.get("cellId")).toList(),
            "selection cells");
        equal(List.of("edge:left"), objects(result.get("edgeTestimony")).stream().map(item -> item.get("edgeId")).toList(),
            "selection edges");
    }

    private static void firstAdmittedJoin() throws Exception {
        Map<String, Object> root = graphCell("cell:first-broadcast");
        Map<String, Object> fast = graphCell("cell:fast");
        Map<String, Object> slow = graphCell("cell:slow");
        Map<String, Object> joined = graphCell("cell:first-joined", map("terminal", true));
        List<Map<String, Object>> broadcastEdges = new ArrayList<>();
        broadcastEdges.add(graphEdge("edge:first:cell:fast", "broadcast", root, fast, map("groupId", "group:first-broadcast")));
        broadcastEdges.add(graphEdge("edge:first:cell:slow", "broadcast", root, slow, map("groupId", "group:first-broadcast")));
        List<Map<String, Object>> joinEdges = new ArrayList<>();
        joinEdges.add(graphEdge("edge:first-join:fast", "join", fast, joined, map("groupId", "group:first-join", "joinSlotId", "fast")));
        joinEdges.add(graphEdge("edge:first-join:slow", "join", slow, joined, map("groupId", "group:first-join", "joinSlotId", "slow")));
        List<Map<String, Object>> edges = new ArrayList<>(broadcastEdges);
        edges.addAll(joinEdges);
        Map<String, Object> source = graph("first-admitted", root, List.of(root, fast, slow, joined), edges, map(
            "edgeGroups", List.of(
                map("groupId", "group:first-broadcast", "kind", "broadcast",
                    "edgeIds", List.of("edge:first:cell:fast", "edge:first:cell:slow"), "policy", "all"),
                map("groupId", "group:first-join", "kind", "join",
                    "edgeIds", List.of("edge:first-join:fast", "edge:first-join:slow"),
                    "policy", "first-admitted", "joinCellId", "cell:first-joined", "requiredSlotIds", List.of()))));
        Map<String, Object> overlay = overlayFor(source, map());
        equal("ADMITTED", new SemanticExecutionGraphValidator().validate(source, overlay).get("disposition"), "first join admission");
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
        for (Map<String, Object> cell : objects(source.get("cells"))) {
            String cellId = string(cell.get("cellId"));
            providers.put("provider:" + cellId, (input, context) ->
                "cell:first-joined".equals(cellId) ? new SemanticExecutionGraphScheduler.ProviderOutcome(input)
                    : new SemanticExecutionGraphScheduler.ProviderOutcome(cellId));
        }
        Map<String, Object> result = new SemanticExecutionGraphScheduler(source, overlay,
            SemanticExecutionGraphScheduler.Options.of(providers)).execute("start");
        equal(map("fast", "cell:fast"), result.get("outcome"), "first join outcome");
        equal(1L, objects(result.get("cellTestimony")).stream().filter(item -> "cell:first-joined".equals(item.get("cellId"))).count(),
            "first join executes once");
        Map<String, Object> slowEvidence = objects(result.get("edgeTestimony")).stream()
            .filter(item -> "edge:first-join:slow".equals(item.get("edgeId"))).findFirst().orElseThrow();
        equal("cancelled", slowEvidence.get("admissionDisposition"), "later join leg cancelled");
    }

    private static void broadcastAllRequiredJoin() throws Exception {
        Map<String, Object> root = graphCell("cell:broadcast");
        Map<String, Object> a = graphCell("cell:a");
        Map<String, Object> b = graphCell("cell:b");
        Map<String, Object> c = graphCell("cell:c");
        Map<String, Object> join = graphCell("cell:join", map("terminal", true, "cardinality", "named-product"));
        List<Map<String, Object>> edges = new ArrayList<>();
        for (Map<String, Object> target : List.of(a, b, c)) {
            edges.add(graphEdge("edge:broadcast:" + target.get("cellId"), "broadcast", root, target, map("groupId", "group:broadcast")));
        }
        String[][] slots = {{"cell:a", "a"}, {"cell:b", "b"}, {"cell:c", "c"}};
        for (String[] entry : slots) {
            Map<String, Object> from = "a".equals(entry[1]) ? a : "b".equals(entry[1]) ? b : c;
            edges.add(graphEdge("edge:join:" + entry[1], "join", from, join,
                map("groupId", "group:join", "joinSlotId", entry[1], "bindingAuthorityId", "binding:join:" + entry[1])));
        }
        Map<String, Object> source = graph("fanout-join", root, List.of(root, a, b, c, join), edges, map(
            "edgeGroups", List.of(
                map("groupId", "group:broadcast", "kind", "broadcast",
                    "edgeIds", List.of("edge:broadcast:cell:a", "edge:broadcast:cell:b", "edge:broadcast:cell:c"), "policy", "all"),
                map("groupId", "group:join", "kind", "join",
                    "edgeIds", List.of("edge:join:a", "edge:join:b", "edge:join:c"),
                    "policy", "all-required", "joinCellId", "cell:join", "requiredSlotIds", List.of("a", "b", "c")))));
        Map<String, Object> overlay = overlayFor(source, map());
        equal("ADMITTED", new SemanticExecutionGraphValidator().validate(source, overlay).get("disposition"), "all-required join admission");
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
        for (Map<String, Object> cell : objects(source.get("cells"))) {
            String cellId = string(cell.get("cellId"));
            providers.put("provider:" + cellId, (input, context) ->
                "cell:join".equals(cellId) ? new SemanticExecutionGraphScheduler.ProviderOutcome(input)
                    : new SemanticExecutionGraphScheduler.ProviderOutcome(cellId));
        }
        Map<String, Object> result = new SemanticExecutionGraphScheduler(source, overlay,
            SemanticExecutionGraphScheduler.Options.builder(providers)
                .projectBinding((bindingAuthorityId, value, context) -> bindingAuthorityId + ":" + value).build())
            .execute("start");
        equal(map("a", "binding:join:a:cell:a", "b", "binding:join:b:cell:b", "c", "binding:join:c:cell:c"),
            result.get("outcome"), "all-required join outcome");
        equal(2L, objects(result.get("edgeTestimony")).stream()
            .filter(item -> "buffered".equals(item.get("admissionDisposition"))).count(), "all-required join buffers two legs");
    }

    private static void nestedDecomposition() throws Exception {
        Map<String, Object> parent = graphCell("cell:parent", map("altitude", "scenario", "kind", "scenario", "slot", false, "terminal", true));
        Map<String, Object> child = graphCell("cell:child", map("parentCellId", "cell:parent"));
        Map<String, Object> returned = graphEdge("edge:return", "return", child, parent, map());
        Map<String, Object> source = graph("nested", parent, List.of(parent, child), List.of(returned), map(
            "decompositions", List.of(map("parentCellId", "cell:parent", "entryCellIds", List.of("cell:child"),
                "exitCellIds", List.of("cell:child"), "returnBindingAuthorityId", "binding:return"))));
        Map<String, Object> overlay = overlayFor(source, map());
        equal("ADMITTED", new SemanticExecutionGraphValidator().validate(source, overlay).get("disposition"), "nested decomposition admission");
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
        providers.put("provider:cell:child", (input, context) -> {
            Map<String, Object> value = new LinkedHashMap<>(object(input));
            value.put("nested", true);
            return new SemanticExecutionGraphScheduler.ProviderOutcome(value);
        });
        Map<String, Object> result = new SemanticExecutionGraphScheduler(source, overlay,
            SemanticExecutionGraphScheduler.Options.of(providers)).execute(map("value", 1));
        equal(map("value", 1, "nested", true), result.get("outcome"), "nested decomposition outcome");
        equal(List.of("cell:child", "cell:parent"),
            objects(result.get("cellTestimony")).stream().map(item -> item.get("cellId")).toList(), "nested decomposition cells");
    }

    private static void decomposedTransformationCarrier() throws Exception {
        Map<String, Object> transformation = graphCell("cell:lexical-transformation",
            map("altitude", "scenario", "kind", "scenario", "slot", false, "terminal", true));
        Map<String, Object> preceding = graphCell("cell:lexical-preceding-leaf", map("parentCellId", "cell:lexical-transformation"));
        Map<String, Object> expression = graphCell("cell:lexical-final-expression", map("parentCellId", "cell:lexical-transformation"));
        Map<String, Object> sequence = graphEdge("edge:lexical-sequence", "sequence", preceding, expression, map());
        Map<String, Object> returned = graphEdge("edge:lexical-return", "return", expression, transformation, map());
        Map<String, Object> source = graph("decomposed-transformation-lexical-input", transformation,
            List.of(transformation, preceding, expression), List.of(sequence, returned), map(
                "decompositions", List.of(map("parentCellId", "cell:lexical-transformation",
                    "entryCellIds", List.of("cell:lexical-preceding-leaf"), "exitCellIds", List.of("cell:lexical-final-expression"),
                    "returnBindingAuthorityId", "binding:lexical-return"))));
        Map<String, Object> overlay = overlayFor(source, map());
        equal("ADMITTED", new SemanticExecutionGraphValidator().validate(source, overlay).get("disposition"), "lexical transformation admission");
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
        providers.put("provider:cell:lexical-preceding-leaf", (input, context) -> new SemanticExecutionGraphScheduler.ProviderOutcome(false));
        providers.put("provider:cell:lexical-final-expression", (input, context) ->
            new SemanticExecutionGraphScheduler.ProviderOutcome(map("enteringCarrier", context.decompositionInput(), "precedingLeafOutcome", input)));
        Map<String, Object> result = new SemanticExecutionGraphScheduler(source, overlay,
            SemanticExecutionGraphScheduler.Options.of(providers)).execute(map("scenarioId", "preserved"));
        equal(map("enteringCarrier", map("scenarioId", "preserved"), "precedingLeafOutcome", false),
            result.get("outcome"), "lexical transformation carrier");
    }

    private static void physicalEffectAdmission() throws Exception {
        Map<String, Object> physical = graphCell("cell:physical",
            map("altitude", "physical", "kind", "physical", "primitiveProfileId", "primitive:test", "terminal", true));
        Map<String, Object> source = graph("physical", physical, List.of(physical), List.of(), map());
        Map<String, Object> overlay = overlayFor(source, map());
        equal("ADMITTED", new SemanticExecutionGraphValidator().validate(source, overlay).get("disposition"), "physical admission");
        List<Map<String, Object>> effects = new ArrayList<>();
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
        providers.put("provider:cell:physical", (input, context) -> new SemanticExecutionGraphScheduler.ProviderOutcome(
            context.invokePhysicalEffect("primitive:test", input, () -> map("effected", true))));
        Map<String, Object> result = new SemanticExecutionGraphScheduler(source, overlay,
            SemanticExecutionGraphScheduler.Options.builder(providers).effectSink(effects::add).build()).execute(map());
        equal("completed", result.get("disposition"), "physical effect disposition");
        equal(1, effects.size(), "physical effect testimony");
        check(effects.get(0).get("cellExecutionId") != null && effects.get(0).get("providerProfileId") != null,
            "physical effect carries execution and provider testimony");

        Map<String, SemanticExecutionGraphScheduler.Provider> wrong = new LinkedHashMap<>();
        wrong.put("provider:cell:physical", (input, context) -> new SemanticExecutionGraphScheduler.ProviderOutcome(
            context.invokePhysicalEffect("primitive:other", input, () -> map("effected", false))));
        Map<String, Object> failed = new SemanticExecutionGraphScheduler(source, overlay,
            SemanticExecutionGraphScheduler.Options.of(wrong)).execute(map());
        equal("failed", failed.get("disposition"), "undeclared physical effect fails");
        check(string(object(failed.get("outcome")).get("message")).contains("UNDECLARED_PHYSICAL_EFFECT"),
            "undeclared physical effect code");
    }

    private static void observationalPhysicalDescent() throws Exception {
        Map<String, Object> fixture = object(JsonDocuments.read(Path.of(
            "conformance", "execution-graph", "fixtures", "graph-compilation-effect-descent.sources.json")));
        Map<String, Object> sources = object(JsonDocuments.parse(JsonDocuments.canonicalize(fixture.get("sources"))));
        Map<String, Object> operation = objects(objects(sources.get("executionAuthorities")).get(0).get("operations")).get(0);
        operation.put("outcomeVariants", List.of(
            map("variantId", "BOUND", "classification", "success"),
            map("variantId", "CREDENTIAL_NOT_AVAILABLE", "classification", "failure")));
        Map<String, Object> graph = object(new SemanticExecutionGraphCompiler().compile(sources).get("graph"));
        Map<String, Object> overlay = overlayFor(graph, map());
        equal("ADMITTED", new SemanticExecutionGraphValidator().validate(graph, overlay).get("disposition"),
            "observational descent admission");

        Map<String, Object> providerOutcome = map(
            "outcomeVariant", "BOUND",
            "reachedStage", "credential-binding",
            "exchangeCount", 0L,
            "transportDisposition", "denied",
            "redactionVerified", true,
            "httpStatus", 0L,
            "credentialMaterial", "must-not-surface");
        int[] providerCalls = {0};
        int[] physicalCalls = {0};
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
        providers.put("provider:cell:mechanic:root.exchange", (input, context) -> {
            throw new AssertionError("the descent operation must not invoke its own provider");
        });
        providers.put("provider:cell:provider:exchange", (input, context) -> {
            providerCalls[0] += 1;
            equal(map("symbol", "AVGO"), input, "the effect provider receives the operation input");
            return new SemanticExecutionGraphScheduler.ProviderOutcome(providerOutcome, "BOUND", "completed");
        });
        providers.put("provider:cell:physical:exchange", (input, context) -> {
            physicalCalls[0] += 1;
            return new SemanticExecutionGraphScheduler.ProviderOutcome(map("outcomeVariant", "CREDENTIAL_NOT_AVAILABLE"));
        });
        Map<String, Object> result = new SemanticExecutionGraphScheduler(graph, overlay,
            SemanticExecutionGraphScheduler.Options.of(providers)).execute(map("symbol", "AVGO"));
        equal(1, providerCalls[0], "the effect provider is invoked exactly once");
        equal(0, physicalCalls[0], "the observational physical cell does not invoke a provider");
        equal(providerOutcome, result.get("outcome"), "the operation outcome is the provider outcome");
        List<Map<String, Object>> testimony = objects(result.get("cellTestimony"));
        Map<String, Object> providerTestimony = testimony.get(0);
        Map<String, Object> physicalTestimony = testimony.get(1);
        Map<String, Object> operationTestimony = testimony.get(2);
        equal("cell:provider:exchange", providerTestimony.get("cellId"), "the provider cell testifies first");
        equal("cell:physical:exchange", physicalTestimony.get("cellId"), "the physical cell testifies second");
        equal("cell:mechanic:root.exchange", operationTestimony.get("cellId"), "the operation cell testifies on its return");
        equal("BOUND", physicalTestimony.get("outcomeVariant"), "the physical outcome is the provider outcome variant");
        equal(map(
                "reachedStage", "credential-binding",
                "exchangeCount", 0L,
                "transportDisposition", "denied",
                "redactionVerified", true,
                "httpStatus", 0L),
            physicalTestimony.get("providerEvidence"), "the physical testimony echoes bounded provider evidence");
        equal("success", physicalTestimony.get("outcomeClassification"), "the physical testimony carries the declared classification");
        equal(providerTestimony.get("outcomeDigest"), physicalTestimony.get("outcomeDigest"),
            "the physical outcome digest mirrors the provider");
        equal(providerTestimony.get("outcomeDigest"), operationTestimony.get("outcomeDigest"),
            "the operation outcome digest is the provider's");
        check(!JsonDocuments.canonicalize(testimony).contains("credentialMaterial"),
            "provider credentials never surface in testimony");
    }

    // ---- graph-v2 concurrent dispatch ----

    private static void concurrentDispatchConformance() throws Exception {
        run("concurrent dispatch: graph v2 admission stores the shared SEJ ruling before any provider runs",
            ConformanceSuite::concurrentDispatchAdmissionRuling);
        run("concurrent dispatch: shared dispatch refusals propagate their exact codes",
            ConformanceSuite::concurrentDispatchRefusalCodes);
        run("concurrent dispatch: the accepted graph and plan pairs are exact",
            ConformanceSuite::concurrentDispatchPlanPairs);
        run("concurrent dispatch: both branches start before either is released",
            ConformanceSuite::concurrentBroadcastStartsBothBranches);
        run("concurrent dispatch: serial authority gates decomposed legs until settlement commits",
            ConformanceSuite::concurrentSerialGatesDecomposedLegs);
        run("concurrent dispatch: concurrent authority overlaps decomposed legs with per-activation input",
            ConformanceSuite::concurrentOverlapsDecomposedLegs);
        run("concurrent dispatch: never exceeds declared bounds or declared order",
            ConformanceSuite::concurrentDispatchBounds);
        run("concurrent dispatch: a failed branch settles collect without cancelling its sibling",
            ConformanceSuite::concurrentCollectFailure);
        run("concurrent dispatch: the deadline stops new starts and drains started work",
            ConformanceSuite::concurrentDeadlineDrainsStartedWork);
        run("concurrent dispatch: compiler v2 preserves the dispatch declaration and v1 stays unchanged",
            ConformanceSuite::concurrentCompilerPassThrough);
        run("concurrent dispatch: a compiled graph v2 executes after admission",
            ConformanceSuite::concurrentCompiledGraphExecutes);
        run("concurrent dispatch: the carrier entry stamps plan v4 and preserves the dispatch declaration",
            ConformanceSuite::concurrentCarrierEntryStampsPlanV4);
        run("concurrent dispatch: graph v1 plans still execute byte-identically on the serial token loop",
            ConformanceSuite::concurrentGraphV1Regression);
    }

    private static void concurrentDispatchAdmissionRuling() throws Exception {
        Map<String, Object> vector = dispatchVector("admits-concurrent-pair");
        Map<String, Object> input = object(vector.get("input"));
        Map<String, Object> graph = dispatchGraph(List.of("a", "p"), map(
            "dispatchAuthorities", objects(input.get("dispatchAuthorities"))));
        int[] calls = {0};
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
        providers.put("provider:cell:root", (value, context) -> {
            calls[0] += 1;
            return new SemanticExecutionGraphScheduler.ProviderOutcome(null);
        });
        SemanticExecutionGraphScheduler scheduler = new SemanticExecutionGraphScheduler(dispatchPlan(graph), providers);
        equal("consumer-execution-embodiment-plan.v4", scheduler.planType(), "the v2 graph carries plan v4");
        equal(JsonDocuments.canonicalize(vector.get("expected")), JsonDocuments.canonicalize(scheduler.dispatchAdmission()),
            "the shared admit-dispatch ruling is stored before effects");
        equal(0, calls[0], "no provider runs during admission");
    }

    private static void concurrentDispatchRefusalCodes() throws Exception {
        List<Object[]> refusals = List.of(
            new Object[] {"refuses-unknown-mode", "DISPATCH_MODE_UNSUPPORTED"},
            new Object[] {"refuses-concurrent-capacity-below-two", "DISPATCH_CAPACITY_INSUFFICIENT"},
            new Object[] {"refuses-serial-capacity-not-one", "DISPATCH_BOUNDS_INVALID"},
            new Object[] {"refuses-ready-order-not-declared", "DISPATCH_READY_ORDER_UNSUPPORTED"},
            new Object[] {"refuses-branch-failure-not-collect", "DISPATCH_BRANCH_FAILURE_UNSUPPORTED"},
            new Object[] {"refuses-ownership-not-join-before-return", "DISPATCH_OWNERSHIP_UNSUPPORTED"});
        for (Object[] refusal : refusals) {
            Map<String, Object> input = object(dispatchVector((String) refusal[0]).get("input"));
            try {
                GraphDispatchPolicy.admit(
                    objects(input.get("dispatchAuthorities")), stringList(input.get("requiredExecutionFeatures")));
                throw new AssertionError("expected refusal " + refusal[1]);
            } catch (SemanticTransformationRefusalException error) {
                equal(refusal[1], error.getCode(), (String) refusal[0]);
            }
        }
        Map<String, Object> admitted = object(dispatchVector("admits-concurrent-pair").get("input"));
        try {
            GraphDispatchPolicy.admit(objects(admitted.get("dispatchAuthorities")), List.of("undeclared-feature.v1"));
            throw new AssertionError("expected feature refusal");
        } catch (SemanticTransformationRefusalException error) {
            equal("DISPATCH_FEATURE_UNSUPPORTED", error.getCode(), "undeclared execution feature");
        }
        List<Map<String, Object>> aboveCeiling = new ArrayList<>();
        for (Map<String, Object> authority : objects(admitted.get("dispatchAuthorities"))) {
            Map<String, Object> copy = new LinkedHashMap<>(authority);
            copy.put("maximumActiveBranches", 9L);
            copy.put("maximumInFlightEffects", 9L);
            aboveCeiling.add(copy);
        }
        try {
            GraphDispatchPolicy.admit(aboveCeiling, List.of("declared-concurrent-dispatch.v1"));
            throw new AssertionError("expected ceiling refusal");
        } catch (SemanticTransformationRefusalException error) {
            equal("DISPATCH_CAPACITY_INSUFFICIENT", error.getCode(), "host ceiling refusal");
        }
        // The shared entries this host exposes are the pinned authority's entries.
        Map<String, Object> planned = object(dispatchVector("plans-concurrent-up-to-capacity").get("input"));
        equal(JsonDocuments.canonicalize(dispatchVector("plans-concurrent-up-to-capacity").get("expected")),
            JsonDocuments.canonicalize(GraphDispatchPolicy.plan(
                object(planned.get("dispatchAuthority")), objects(planned.get("ready")),
                ((Number) planned.get("activeCount")).intValue(),
                ((Number) planned.get("availableBranchPermits")).intValue(),
                ((Number) planned.get("availableEffectPermits")).intValue(),
                Boolean.TRUE.equals(planned.get("cancelled")),
                Boolean.TRUE.equals(planned.get("deadlineExpired")))),
            "plan-dispatch pinned entry");
        Map<String, Object> reduced = object(dispatchVector("settles-last-required-admits").get("input"));
        equal(JsonDocuments.canonicalize(dispatchVector("settles-last-required-admits").get("expected")),
            JsonDocuments.canonicalize(GraphDispatchPolicy.reduce(
                object(reduced.get("dispatchAuthority")), object(reduced.get("joinAuthority")),
                object(reduced.get("completion")), object(reduced.get("state")))),
            "reduce-completion pinned entry");
        Map<String, Object> joined = object(dispatchVector("join-admits-when-all-present").get("input"));
        equal(JsonDocuments.canonicalize(dispatchVector("join-admits-when-all-present").get("expected")),
            JsonDocuments.canonicalize(GraphDispatchPolicy.admitJoin(
                object(joined.get("joinAuthority")), object(joined.get("slots")))),
            "admit-join pinned entry");
    }

    private static void concurrentDispatchPlanPairs() throws Exception {
        Map<String, Object> v2Plan = dispatchPlan(dispatchGraph(List.of("a", "p"), map()));
        Map<String, Object> v2UnderV3 = new LinkedHashMap<>(v2Plan);
        v2UnderV3.put("executionEmbodimentPlanType", "consumer-execution-embodiment-plan.v3");
        try {
            new SemanticExecutionGraphScheduler(v2UnderV3, Map.of());
            throw new AssertionError("a v2 graph under plan v3 must refuse");
        } catch (IllegalArgumentException error) {
            equal("GRAPH_SCHEDULER_REQUIRES_PLAN_V4", error.getMessage(), "v2 graph under plan v3");
        }
        Map<String, Object> v1Fixture = object(JsonDocuments.read(Path.of(
            "conformance", "execution-graph", "fixtures", "graph-host-effect.plan.v3.json")));
        SemanticExecutionGraphScheduler v1Scheduler = new SemanticExecutionGraphScheduler(object(v1Fixture.get("plan")), Map.of());
        equal("consumer-execution-embodiment-plan.v3", v1Scheduler.planType(), "the v1 graph carries plan v3");
        equal(null, v1Scheduler.dispatchAdmission(), "a v1 scheduler has no dispatch admission");
        Map<String, Object> v1UnderV4 = new LinkedHashMap<>(object(v1Fixture.get("plan")));
        v1UnderV4.put("executionEmbodimentPlanType", "consumer-execution-embodiment-plan.v4");
        try {
            new SemanticExecutionGraphScheduler(v1UnderV4, Map.of());
            throw new AssertionError("a v1 graph under plan v4 must refuse");
        } catch (IllegalArgumentException error) {
            equal("GRAPH_SCHEDULER_REQUIRES_PLAN_V3", error.getMessage(), "v1 graph under plan v4");
        }
        Map<String, Object> unknownPlan = new LinkedHashMap<>(object(v1Fixture.get("plan")));
        unknownPlan.put("executionEmbodimentPlanType", "consumer-execution-embodiment-plan.v9");
        try {
            new SemanticExecutionGraphScheduler(unknownPlan, Map.of());
            throw new AssertionError("an unknown plan carrier must refuse");
        } catch (IllegalArgumentException error) {
            equal("GRAPH_SCHEDULER_REQUIRES_PLAN_V3", error.getMessage(), "unknown plan carrier");
        }
    }

    private static void concurrentBroadcastStartsBothBranches() throws Exception {
        Map<String, Object> graph = dispatchGraph(List.of("a", "p"), map());
        DispatchHarness harness = new DispatchHarness(List.of("a", "p"), null);
        SemanticExecutionGraphScheduler scheduler = new SemanticExecutionGraphScheduler(dispatchPlan(graph), harness.providers);
        CompletableFuture<Map<String, Object>> execution = dispatchExecution(scheduler, map("request", 1));
        awaitLatch(harness.started.get("a"), "branch a to start");
        awaitLatch(harness.started.get("p"), "branch p to start");
        // Java providers run on an explicit worker pool, so physical entry order
        // is not a scheduling fact; the admitted pair is.
        check(harness.starts.contains("a") && harness.starts.contains("p"), "both admitted branches started");
        equal(2, harness.starts.size(), "exactly the admitted pair starts");
        check(!execution.isDone(), "the invocation must not settle while branches are held");

        harness.released.get("a").countDown();
        awaitLatch(harness.settled.get("a"), "branch a to settle");
        Thread.sleep(20);
        check(!execution.isDone(), "a settled branch must not finish the invocation");
        check(harness.completed.contains("a"), "branch a completed");
        check(!harness.completed.contains("p"), "branch p remains held");
        equal(2, harness.starts.size(), "no duplicate starts");

        harness.released.get("p").countDown();
        Map<String, Object> result = dispatchResult(execution);
        equal("completed", result.get("disposition"), "concurrent pair disposition");
        equal(List.of("a", "p"), settlementSlots(result), "declared settlement order");
        for (Object item : (List<?>) result.get("outcome")) {
            Map<String, Object> settlement = object(object(item).get("settlement"));
            equal("completed", settlement.get("disposition"), "branch settlement disposition");
            equal(true, settlement.get("terminal"), "branch settlement terminality");
        }
    }

    private static void concurrentSerialGatesDecomposedLegs() throws Exception {
        Map<String, Object> graph = decomposedDispatchGraph(List.of("a", "p"),
            map("mode", "serial", "capacity", 1L, "effectPermits", 2L));
        DispatchHarness harness = new DispatchHarness(List.of("a", "p"), null);
        SemanticExecutionGraphScheduler.Options options = SemanticExecutionGraphScheduler.Options
            .builder(harness.providers).testimonySink(harness.testimonySink()).build();
        SemanticExecutionGraphScheduler scheduler = new SemanticExecutionGraphScheduler(dispatchPlan(graph), options);
        CompletableFuture<Map<String, Object>> execution = dispatchExecution(scheduler, map("request", 1));

        awaitLatch(harness.started.get("a"), "the first decomposed serial leg to start");
        equal(List.of("a"), new ArrayList<>(harness.starts), "serial leg a starts alone");
        // Guard: a pre-fix scheduler released the leg scope when the descendant
        // provider returned, so leg P's provider would start here without leg A's
        // settlement contribution. The serial scope must still be held by A.
        Thread.sleep(150);
        equal(List.of("a"), new ArrayList<>(harness.starts), "serial scope still held by leg a");
        check(!harness.completed.contains("p"), "leg p remains unstarted");
        check(!execution.isDone(), "the serial leg must not complete the invocation early");

        harness.released.get("a").countDown();
        awaitLatch(harness.started.get("p"), "the next decomposed leg after settlement");
        equal(List.of("a", "p"), new ArrayList<>(harness.starts), "leg p starts after leg a settles");
        check(harness.settlements.contains("settle-a"), "leg a settlement committed first");
        check(!harness.settlements.contains("settle-p"), "leg p settlement still outstanding");

        harness.released.get("p").countDown();
        Map<String, Object> result = dispatchResult(execution);
        equal("completed", result.get("disposition"), "serial decomposed disposition");
        equal(List.of("a", "p"), settlementSlots(result), "serial settlement slots");
        equal(List.of("settle-a", "settle-p"), new ArrayList<>(harness.settlements), "serial settlement order");
    }

    private static void concurrentOverlapsDecomposedLegs() throws Exception {
        Map<String, Object> graph = decomposedDispatchGraph(List.of("a", "p"),
            map("mode", "concurrent", "capacity", 2L, "effectPermits", 2L));
        DispatchHarness harness = new DispatchHarness(List.of("a", "p"), null);
        SemanticExecutionGraphScheduler.Options options = SemanticExecutionGraphScheduler.Options
            .builder(harness.providers).testimonySink(harness.testimonySink()).build();
        SemanticExecutionGraphScheduler scheduler = new SemanticExecutionGraphScheduler(dispatchPlan(graph), options);
        CompletableFuture<Map<String, Object>> execution = dispatchExecution(scheduler, map("request", 1));

        awaitLatch(harness.started.get("a"), "decomposed leg a to start");
        awaitLatch(harness.started.get("p"), "decomposed leg p to start");
        check(harness.starts.contains("a") && harness.starts.contains("p"), "both decomposed legs overlap");
        equal(2, harness.starts.size(), "both decomposed legs started");

        harness.released.get("p").countDown();
        awaitLatch(harness.settleP, "leg p settlement to commit");
        check(!harness.completed.contains("a"), "leg a remains held while leg p settles");
        check(!harness.settlements.contains("settle-a"), "leg a settlement still outstanding");
        harness.released.get("a").countDown();
        Map<String, Object> result = dispatchResult(execution);
        equal("completed", result.get("disposition"), "overlapped decomposed disposition");
        equal(List.of("a", "p"), settlementSlots(result), "overlapped settlement slots");
        equal(List.of("settle-p", "settle-a"), new ArrayList<>(harness.settlements), "completion-order settlements");
    }

    private static void concurrentDispatchBounds() throws Exception {
        Map<String, Object> graph = dispatchGraph(List.of("a", "b", "c"),
            map("mode", "concurrent", "capacity", 2L, "effectPermits", 2L));
        DispatchHarness harness = new DispatchHarness(List.of("a", "b", "c"), null);
        SemanticExecutionGraphScheduler scheduler = new SemanticExecutionGraphScheduler(dispatchPlan(graph), harness.providers);
        CompletableFuture<Map<String, Object>> execution = dispatchExecution(scheduler, map("request", 1));

        awaitLatch(harness.started.get("a"), "leg a to start");
        awaitLatch(harness.started.get("b"), "leg b to start");
        // Capacity two admits exactly the declared first two legs; physical
        // entry order is not a Java scheduling fact.
        check(harness.starts.contains("a") && harness.starts.contains("b"), "the declared first two legs fill capacity");
        check(!harness.starts.contains("c"), "the third leg stays queued while capacity is full");
        equal(2, harness.starts.size(), "no extra starts beyond capacity");
        equal(2, harness.maxObserved.get(), "capacity two observed");

        harness.released.get("a").countDown();
        awaitLatch(harness.started.get("c"), "the third leg after a release");
        check(harness.starts.contains("c"), "queued leg c starts after a release");
        check(harness.maxObserved.get() <= 2, "the branch bound is never exceeded");

        harness.released.get("b").countDown();
        harness.released.get("c").countDown();
        Map<String, Object> result = dispatchResult(execution);
        equal(2, harness.maxObserved.get(), "peak overlap stays at the declared bound");
        equal(List.of("a", "b", "c"), settlementSlots(result), "all three settlements");
    }

    private static void concurrentCollectFailure() throws Exception {
        Map<String, Object> graph = dispatchGraph(List.of("a", "p"), map());
        DispatchHarness harness = new DispatchHarness(List.of("a", "p"), "a");
        SemanticExecutionGraphScheduler scheduler = new SemanticExecutionGraphScheduler(dispatchPlan(graph), harness.providers);
        CompletableFuture<Map<String, Object>> execution = dispatchExecution(scheduler, map("request", 1));

        awaitLatch(harness.started.get("a"), "failing leg a to start");
        awaitLatch(harness.started.get("p"), "sibling leg p to start");
        harness.released.get("p").countDown();
        Map<String, Object> result = dispatchResult(execution);

        equal("completed", result.get("disposition"), "collect failure disposition");
        equal(List.of("a", "p"), settlementSlots(result), "failed branch fills its declared slot");
        List<Object> outcomes = new ArrayList<>((List<?>) result.get("outcome"));
        Map<String, Object> failed = object(object(outcomes.get(0)).get("settlement"));
        equal("failed", failed.get("disposition"), "branch a settlement failed");
        equal(true, failed.get("terminal"), "branch a settlement terminal");
        equal("completed", object(object(outcomes.get(1)).get("settlement")).get("disposition"), "branch p completed");
        check(harness.completed.contains("p"), "the sibling was not cancelled");
    }

    private static void concurrentDeadlineDrainsStartedWork() throws Exception {
        Map<String, Object> graph = dispatchGraph(List.of("a", "b", "c"),
            map("mode", "concurrent", "capacity", 2L, "effectPermits", 2L, "deadlineMs", 1L));
        DispatchHarness harness = new DispatchHarness(List.of("a", "b", "c"), null);
        double[] clock = {0.0};
        SemanticExecutionGraphScheduler.Options options = SemanticExecutionGraphScheduler.Options
            .builder(harness.providers).monotonic(() -> clock[0]).build();
        SemanticExecutionGraphScheduler scheduler = new SemanticExecutionGraphScheduler(dispatchPlan(graph), options);
        CompletableFuture<Map<String, Object>> execution = dispatchExecution(scheduler, map("request", 1));

        awaitLatch(harness.started.get("a"), "leg a to start");
        awaitLatch(harness.started.get("b"), "leg b to start");
        clock[0] = 1000.0;
        harness.released.get("a").countDown();
        harness.released.get("b").countDown();
        try {
            dispatchResult(execution);
            throw new AssertionError("the expired deadline must fail the invocation");
        } catch (IllegalStateException error) {
            check(error.getMessage().contains("GRAPH_DISPATCH_DEADLINE_EXPIRED"), "deadline failure code");
        }
        equal(2, harness.starts.size(), "the declared first two legs started before the deadline");
        check(harness.starts.contains("a") && harness.starts.contains("b"), "started work is the admitted pair");
        check(!harness.starts.contains("c"), "no new start after the deadline");
        check(harness.completed.contains("a"), "started work a drained");
        check(harness.completed.contains("b"), "started work b drained");
    }

    private static void concurrentCompilerPassThrough() throws Exception {
        Map<String, Object> authorityInput = object(dispatchVector("admits-concurrent-pair").get("input"));
        List<Map<String, Object>> authorities = objects(authorityInput.get("dispatchAuthorities"));
        Map<String, Object> sources = v2CompilationSources(map("dispatchAuthorities", authorities));
        Map<String, Object> graph = object(new SemanticExecutionGraphCompiler().compile(sources).get("graph"));
        equal("sda-semantic-execution-graph.v2", graph.get("graphType"), "compiler v2 graph type");
        equal(sources.get("requiredExecutionFeatures"), graph.get("requiredExecutionFeatures"), "required features preserved");
        equal("causal-activation-order.v1", graph.get("readyArbitration"), "ready arbitration preserved");
        equal(sources.get("executionBudget"), graph.get("executionBudget"), "execution budget preserved");
        equal(sources.get("dispatchAuthorities"), graph.get("dispatchAuthorities"), "dispatch authorities preserved");

        Map<String, Object> authorityGraph = new LinkedHashMap<>(sources);
        authorityGraph.put("rootScenarioId", "root");
        Map<String, Object> forwarded = SemanticExecutionGraphCompilationProvider.compilationSources(
            map("capabilityId", "dispatch-v2", "authorityGraph", authorityGraph));
        for (String key : List.of("graphType", "dispatchAuthorities", "executionBudget", "requiredExecutionFeatures", "readyArbitration")) {
            equal(sources.get(key), forwarded.get(key), "compilation provider forwards " + key);
        }

        Map<String, Object> v1Sources = new LinkedHashMap<>(sources);
        for (String key : List.of("graphType", "requiredExecutionFeatures", "readyArbitration", "executionBudget", "dispatchAuthorities")) {
            v1Sources.remove(key);
        }
        Map<String, Object> v1Graph = object(new SemanticExecutionGraphCompiler().compile(v1Sources).get("graph"));
        equal("sda-semantic-execution-graph.v1", v1Graph.get("graphType"), "compiler v1 graph type");
        for (String key : List.of("dispatchAuthorities", "requiredExecutionFeatures", "readyArbitration", "executionBudget")) {
            check(!v1Graph.containsKey(key), "v1 output drops " + key);
        }
        Map<String, Object> fixture = object(JsonDocuments.read(Path.of(
            "conformance", "execution-graph", "fixtures", "graph-compilation.sources.json")));
        Map<String, Object> fixtureGraph = object(new SemanticExecutionGraphCompiler().compile(object(fixture.get("sources"))).get("graph"));
        equal("sda-semantic-execution-graph.v1", fixtureGraph.get("graphType"), "fixture compiler graph type");
        equal(string(fixture.get("expectedGraphDigest")), GraphNormalizer.canonicalGraphDigest(fixtureGraph),
            "fixture compilation digest unchanged");
    }

    private static void concurrentCompiledGraphExecutes() throws Exception {
        Map<String, Object> graph = object(new SemanticExecutionGraphCompiler().compile(v2CompilationSources(map())).get("graph"));
        int[] calls = {0};
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
        providers.put("provider:cell:root.op", (value, context) -> {
            calls[0] += 1;
            return new SemanticExecutionGraphScheduler.ProviderOutcome(map("echo", value), "SUCCESS", "completed");
        });
        SemanticExecutionGraphScheduler scheduler = new SemanticExecutionGraphScheduler(dispatchPlan(graph), providers);
        check(scheduler.dispatchAdmission() != null, "the compiled v2 graph admits dispatch");
        equal("ADMITTED", scheduler.dispatchAdmission().get("status"), "compiled graph admission status");
        Map<String, Object> result = scheduler.execute(map("request", 1));
        equal(1, calls[0], "the compiled operation runs once");
        equal("completed", result.get("disposition"), "compiled graph disposition");
        equal(map("echo", map("request", 1)), result.get("outcome"), "compiled graph outcome");
    }

    private static void concurrentCarrierEntryStampsPlanV4() throws Exception {
        List<Map<String, Object>> authorities = objects(
            object(dispatchVector("admits-concurrent-pair").get("input")).get("dispatchAuthorities"));
        Map<String, Object> graph = object(new SemanticExecutionGraphCompiler()
            .compile(v2CompilationSources(map("dispatchAuthorities", authorities))).get("graph"));
        List<Object> overlayBindings = new ArrayList<>();
        for (Map<String, Object> slot : objects(graph.get("requiredProviderSlots"))) {
            overlayBindings.add(map(
                "mechanicId", slot.get("mechanicId"),
                "providerProfileId", "provider:cell:root.op",
                "providerProfileDigest", "sha256:" + "0".repeat(64),
                "implementationRef", "fixture-provider"));
        }
        int[] calls = {0};
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
        providers.put("provider:cell:root.op", (value, context) -> {
            calls[0] += 1;
            return new SemanticExecutionGraphScheduler.ProviderOutcome(map("echo", value), "SUCCESS", "completed");
        });
        Map<String, Object> result = SemanticExecutionGraphExecutionProvider.executeSemanticExecutionGraph(
            map("targetId", "java", "overlayBindings", overlayBindings),
            map("canonicalGraph", graph,
                "canonicalGraphDigest", GraphNormalizer.sha256(graph),
                "input", map("request", 1)),
            map("providers", providers));
        equal(1, calls[0], "the carrier entry runs the provider once");
        equal("completed", result.get("disposition"), "carrier entry disposition");
        equal(map("echo", map("request", 1)), result.get("outcome"), "carrier entry outcome");
    }

    private static void concurrentGraphV1Regression() throws Exception {
        Map<String, Object> fixture = object(JsonDocuments.read(Path.of(
            "conformance", "execution-graph", "fixtures", "graph-host-effect.plan.v3.json")));
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = Map.of(
            "host:effect-provider", (value, context) ->
                new SemanticExecutionGraphScheduler.ProviderOutcome(value, "SUCCESS", "completed"));
        SemanticExecutionGraphScheduler scheduler = new SemanticExecutionGraphScheduler(object(fixture.get("plan")), providers);
        equal("consumer-execution-embodiment-plan.v3", scheduler.planType(), "v1 regression plan carrier");
        equal(null, scheduler.dispatchAdmission(), "v1 regression has no dispatch admission");
        Map<String, Object> result = scheduler.execute(fixture.get("input"), string(fixture.get("rootExecutionId")));
        equal("completed", result.get("disposition"), "v1 regression disposition");
        equal(fixture.get("input"), result.get("outcome"), "v1 regression outcome");
        equal(string(object(fixture.get("expected")).get("observedPathDigest")), result.get("observedPathDigest"),
            "v1 regression observed path digest");
        equal(2, objects(result.get("cellTestimony")).size(), "v1 regression testimony count");
    }

    private static Map<String, Object> dispatchVector(String id) throws Exception {
        Map<String, Object> corpus = object(JsonDocuments.read(Path.of("conformance", "corpus", "sej", "graph-dispatch.v1.json")));
        // The graph-dispatch suite's vector, as the scheduler fixtures read it.
        for (Map<String, Object> vector : objects(corpus.get("vectors"))) {
            if (!id.equals(vector.get("vectorId"))) continue;
            Map<String, Object> step = objects(vector.get("steps")).get(0);
            Map<String, Object> input = object(step.get("input"));
            Map<String, Object> expected = object(step.get("expected"));
            Map<String, Object> legacy = new java.util.LinkedHashMap<>();
            legacy.put("id", id);
            legacy.put("entry", input.get("entry"));
            legacy.put("input", input.get("input"));
            legacy.put("expected", expected.get("value"));
            legacy.put("refused", expected.get("refusal"));
            return legacy;
        }
        throw new AssertionError("missing graph-dispatch suite vector " + id);
    }

    private static Map<String, Object> dispatchGraph(List<String> legs, Map<String, Object> options) {
        String mode = options.get("mode") != null ? string(options.get("mode")) : "concurrent";
        long capacity = options.get("capacity") instanceof Number value ? value.longValue() : 2L;
        long effectPermits = options.get("effectPermits") instanceof Number value ? value.longValue() : 2L;
        Object deadlineMs = options.get("deadlineMs");
        Map<String, Object> root = graphCell("cell:root");
        Map<String, Object> join = graphCell("cell:join");
        List<Map<String, Object>> cells = new ArrayList<>();
        List<Map<String, Object>> edges = new ArrayList<>();
        List<String> broadcastEdges = new ArrayList<>();
        List<String> joinEdges = new ArrayList<>();
        cells.add(root);
        for (String leg : legs) {
            Map<String, Object> cell = graphCell("cell:" + leg);
            cells.add(cell);
            broadcastEdges.add("enter-" + leg);
            joinEdges.add("settle-" + leg);
            joinEdges.add("fail-" + leg);
            edges.add(graphEdge("enter-" + leg, "broadcast", root, cell, map("groupId", "dispatch-pair")));
            edges.add(graphEdge("settle-" + leg, "join", cell, join, map("groupId", "collect-pair", "joinSlotId", leg)));
            edges.add(graphEdge("fail-" + leg, "failure", cell, join, map("groupId", "collect-pair", "joinSlotId", leg)));
        }
        cells.add(join);
        Map<String, Object> budget = new LinkedHashMap<>();
        budget.put("maximumInFlightEffects", effectPermits);
        if (deadlineMs != null) budget.put("deadlineMs", deadlineMs);
        Object authorities = options.get("dispatchAuthorities") != null ? options.get("dispatchAuthorities")
            : List.of(map(
                "dispatchAuthorityId", "dispatch-pair.v1",
                "mode", mode,
                "legCount", (long) legs.size(),
                "maximumActiveBranches", capacity,
                "maximumInFlightEffects", effectPermits,
                "readyOrder", "declared-edge-order",
                "branchFailure", "collect",
                "ownership", "join-before-return"));
        Map<String, Object> graph = graph("concurrent-dispatch", root, cells, edges, map());
        graph.put("graphType", "sda-semantic-execution-graph.v2");
        graph.put("requiredExecutionFeatures", List.of("declared-concurrent-dispatch.v1"));
        graph.put("readyArbitration", "causal-activation-order.v1");
        graph.put("executionBudget", budget);
        graph.put("dispatchAuthorities", authorities);
        graph.put("edgeGroups", List.of(
            map("groupId", "dispatch-pair", "kind", "broadcast", "policy", "all",
                "edgeIds", broadcastEdges, "dispatchAuthorityId", "dispatch-pair.v1",
                "completionJoinGroupId", "collect-pair"),
            map("groupId", "collect-pair", "kind", "join", "policy", "all-required",
                "edgeIds", joinEdges, "joinCellId", "cell:join", "requiredSlotIds", legs)));
        return GraphNormalizer.normalizeGraph(graph);
    }

    // A graph-v2 broadcast whose legs are scenario cells: each leg decomposes
    // into a provider entry plus a descendant junction, and the leg scenario
    // routes its declared join settlement after the descendant return. The
    // provider therefore starts inside a decomposition, not on the direct
    // broadcast leg token.
    private static Map<String, Object> decomposedDispatchGraph(List<String> legs, Map<String, Object> options) {
        String mode = options.get("mode") != null ? string(options.get("mode")) : "concurrent";
        long capacity = options.get("capacity") instanceof Number value ? value.longValue() : 2L;
        long effectPermits = options.get("effectPermits") instanceof Number value ? value.longValue() : 2L;
        Map<String, Object> root = graphCell("cell:root");
        Map<String, Object> join = graphCell("cell:join");
        List<Map<String, Object>> cells = new ArrayList<>();
        List<Map<String, Object>> edges = new ArrayList<>();
        List<Map<String, Object>> decompositions = new ArrayList<>();
        List<String> broadcastEdges = new ArrayList<>();
        List<String> joinEdges = new ArrayList<>();
        cells.add(root);
        for (String leg : legs) {
            Map<String, Object> scenario = graphCell("cell:scenario:" + leg, map(
                "altitude", "scenario", "kind", "scenario",
                "authorityId", "operation:cell:scenario:" + leg, "slot", false));
            Map<String, Object> entry = graphCell("cell:" + leg, map("parentCellId", "cell:scenario:" + leg));
            Map<String, Object> tail = graphCell("cell:tail:" + leg, map(
                "parentCellId", "cell:scenario:" + leg, "kind", "junction",
                "authorityId", "junction:single-route.v1", "slot", false));
            cells.add(scenario);
            cells.add(entry);
            cells.add(tail);
            broadcastEdges.add("enter-" + leg);
            joinEdges.add("settle-" + leg);
            joinEdges.add("fail-" + leg);
            decompositions.add(map(
                "parentCellId", "cell:scenario:" + leg,
                "entryCellIds", List.of("cell:" + leg),
                "exitCellIds", List.of("cell:tail:" + leg),
                "returnBindingAuthorityId", "binding:return:cell:scenario:" + leg));
            edges.add(graphEdge("enter-" + leg, "broadcast", root, scenario, map("groupId", "dispatch-pair")));
            edges.add(graphEdge("work-" + leg, "sequence", entry, tail, map()));
            edges.add(graphEdge("return-" + leg, "return", tail, scenario, map()));
            edges.add(graphEdge("settle-" + leg, "join", scenario, join, map("groupId", "collect-pair", "joinSlotId", leg)));
            edges.add(graphEdge("fail-" + leg, "failure", entry, join, map("groupId", "collect-pair", "joinSlotId", leg)));
        }
        cells.add(join);
        Map<String, Object> budget = new LinkedHashMap<>();
        budget.put("maximumInFlightEffects", effectPermits);
        Map<String, Object> graph = graph("decomposed-dispatch", root, cells, edges, map());
        graph.put("graphType", "sda-semantic-execution-graph.v2");
        graph.put("requiredExecutionFeatures", List.of("declared-concurrent-dispatch.v1"));
        graph.put("readyArbitration", "causal-activation-order.v1");
        graph.put("executionBudget", budget);
        graph.put("decompositions", decompositions);
        graph.put("dispatchAuthorities", List.of(map(
            "dispatchAuthorityId", "dispatch-pair.v1",
            "mode", mode,
            "legCount", (long) legs.size(),
            "maximumActiveBranches", capacity,
            "maximumInFlightEffects", effectPermits,
            "readyOrder", "declared-edge-order",
            "branchFailure", "collect",
            "ownership", "join-before-return")));
        graph.put("edgeGroups", List.of(
            map("groupId", "dispatch-pair", "kind", "broadcast", "policy", "all",
                "edgeIds", broadcastEdges, "dispatchAuthorityId", "dispatch-pair.v1",
                "completionJoinGroupId", "collect-pair"),
            map("groupId", "collect-pair", "kind", "join", "policy", "all-required",
                "edgeIds", joinEdges, "joinCellId", "cell:join", "requiredSlotIds", legs)));
        return GraphNormalizer.normalizeGraph(graph);
    }

    private static Map<String, Object> dispatchPlan(Map<String, Object> graph) {
        String digest = GraphNormalizer.sha256(graph);
        Map<String, Object> overlay = overlayFor(graph, map());
        overlay.put("canonicalGraphDigest", digest);
        Map<String, Object> plan = new LinkedHashMap<>();
        plan.put("executionEmbodimentPlanType", "consumer-execution-embodiment-plan.v4");
        plan.put("target", "java");
        plan.put("canonicalGraph", graph);
        plan.put("canonicalGraphDigest", digest);
        plan.put("realizationOverlay", overlay);
        return plan;
    }

    private static Map<String, Object> v2CompilationSources(Map<String, Object> extra) {
        Map<String, Object> sources = new LinkedHashMap<>();
        sources.put("graphType", "sda-semantic-execution-graph.v2");
        sources.put("capability", map("capabilityId", "dispatch-v2", "rootScenarioId", "root"));
        sources.put("requiredExecutionFeatures", List.of("declared-concurrent-dispatch.v1"));
        sources.put("readyArbitration", "causal-activation-order.v1");
        sources.put("executionBudget", map("maximumInFlightEffects", 2L));
        sources.put("scenarios", List.of(map(
            "scenarioId", "root",
            "input", map("inputId", "in", "contract", map("contractId", "in.v1")),
            "event", map("eventId", "event", "executionAuthorityId", "root.v1"),
            "outcome", map("outcomeId", "out", "contract", map("contractId", "out.v1"), "terminal", true))));
        sources.put("transitions", List.of());
        sources.put("executionAuthorities", List.of(map(
            "id", "root.v1",
            "owningScenarioId", "root",
            "operations", List.of(map(
                "kind", "invoke-port",
                "operationId", "root.op",
                "cellId", "cell:root.op",
                "portId", "transform-port",
                "providerSlotId", "slot:root.op",
                "inputContractId", "in.v1",
                "outcomeContractId", "out.v1")))));
        sources.put("interfaceAuthority", map(
            "interfaceAuthorityType", "consumer-interface-authority.v1",
            "portBindings", List.of(map(
                "portId", "transform-port",
                "platformCapabilityId", "sda-declarative-value-port.v1",
                "configuration", map("outcome", map("carrierType", "out.v1"))))));
        sources.putAll(extra);
        return sources;
    }

    private static List<String> settlementSlots(Map<String, Object> result) {
        List<String> slots = new ArrayList<>();
        for (Object item : (List<?>) result.get("outcome")) slots.add(string(object(item).get("slotId")));
        return slots;
    }

    private static CompletableFuture<Map<String, Object>> dispatchExecution(
        SemanticExecutionGraphScheduler scheduler,
        Object input
    ) {
        return CompletableFuture.supplyAsync(() -> {
            try {
                return scheduler.execute(input);
            } catch (Exception error) {
                throw new CompletionException(error);
            }
        });
    }

    private static Map<String, Object> dispatchResult(CompletableFuture<Map<String, Object>> execution) throws Exception {
        try {
            return execution.get(30, TimeUnit.SECONDS);
        } catch (ExecutionException error) {
            Throwable cause = error.getCause();
            if (cause instanceof Exception exception) throw exception;
            if (cause instanceof Error fatal) throw fatal;
            throw error;
        }
    }

    private static void awaitLatch(CountDownLatch latch, String what) throws Exception {
        check(latch.await(10, TimeUnit.SECONDS), "timed out waiting for " + what);
    }

    private static List<String> stringList(Object value) {
        List<String> result = new ArrayList<>();
        if (value instanceof List<?> values) for (Object item : values) result.add(String.valueOf(item));
        return result;
    }

    private static final class DispatchHarness {
        private final List<String> starts = Collections.synchronizedList(new ArrayList<>());
        private final java.util.Set<String> completed = ConcurrentHashMap.newKeySet();
        private final AtomicInteger live = new AtomicInteger();
        private final AtomicInteger maxObserved = new AtomicInteger();
        private final Map<String, CountDownLatch> started = new LinkedHashMap<>();
        private final Map<String, CountDownLatch> released = new LinkedHashMap<>();
        private final Map<String, CountDownLatch> settled = new LinkedHashMap<>();
        private final Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
        private final List<String> settlements = Collections.synchronizedList(new ArrayList<>());
        private final CountDownLatch settleP = new CountDownLatch(1);

        private DispatchHarness(List<String> legs, String failing) {
            providers.put("provider:cell:root", (value, context) ->
                new SemanticExecutionGraphScheduler.ProviderOutcome(map("branch", "root"), "SUCCESS", "completed"));
            providers.put("provider:cell:join", (value, context) ->
                new SemanticExecutionGraphScheduler.ProviderOutcome(value, "SUCCESS", "completed"));
            for (String leg : legs) {
                started.put(leg, new CountDownLatch(1));
                released.put(leg, new CountDownLatch(1));
                settled.put(leg, new CountDownLatch(1));
                if (leg.equals(failing)) {
                    providers.put("provider:cell:" + leg, (value, context) -> {
                        starts.add(leg);
                        started.get(leg).countDown();
                        completed.add(leg);
                        settled.get(leg).countDown();
                        throw new IllegalStateException("declared failure from " + leg);
                    });
                } else {
                    providers.put("provider:cell:" + leg, (value, context) -> {
                        starts.add(leg);
                        maxObserved.accumulateAndGet(live.incrementAndGet(), Math::max);
                        started.get(leg).countDown();
                        try {
                            if (!released.get(leg).await(10, TimeUnit.SECONDS)) {
                                throw new IllegalStateException("release timeout for " + leg);
                            }
                        } finally {
                            live.decrementAndGet();
                            completed.add(leg);
                            settled.get(leg).countDown();
                        }
                        return new SemanticExecutionGraphScheduler.ProviderOutcome(
                            map("branch", leg), "SUCCESS", "completed");
                    });
                }
            }
        }

        private SemanticExecutionGraphScheduler.TestimonySink testimonySink() {
            return entry -> {
                if (!"edge-execution-testimony.v1".equals(entry.get("testimonyType"))) return;
                String edgeId = entry.get("edgeId") instanceof String value ? value : null;
                if (!"settle-a".equals(edgeId) && !"settle-p".equals(edgeId)) return;
                settlements.add(edgeId);
                if ("settle-p".equals(edgeId)) settleP.countDown();
            };
        }
    }

    private static void expectFailureContains(String code, CheckedRunnable action) throws Exception {
        try {
            action.run();
        } catch (Exception error) {
            String message = error.getMessage() != null ? error.getMessage() : String.valueOf(error);
            check(message.contains(code), "expected " + code + " but observed " + message);
            return;
        }
        throw new AssertionError("expected failure " + code);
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
