package scenario.kernel.conformance;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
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
                run("zero-code consumer delivery", ConformanceSuite::zeroCodeConsumerDelivery);
                run("semantic execution graph v1", ConformanceSuite::semanticExecutionGraphV1);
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
