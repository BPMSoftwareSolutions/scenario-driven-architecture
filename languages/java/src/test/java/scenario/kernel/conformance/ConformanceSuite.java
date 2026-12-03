package scenario.kernel.conformance;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import scenario.kernel.adapters.AtomicFilesystemArtifactStore;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.execution.ExecutionAuthority;
import scenario.kernel.execution.ExecutionStepObservation;
import scenario.kernel.generated.ContractReference;
import scenario.kernel.generated.Scenario;
import scenario.kernel.generated.ScenarioEvent;
import scenario.kernel.generated.ScenarioInput;
import scenario.kernel.generated.ScenarioOutcome;
import scenario.kernel.platform.AdmittedConsumerPlatform;
import scenario.kernel.platform.GovernedEffectContext;
import scenario.kernel.platform.GovernedEffectPorts;
import scenario.kernel.platform.SemanticExecutionGraphArtifactStoreProvider;
import scenario.kernel.platform.SemanticExecutionGraphDeclaredReadProvider;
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

    public static void main(String[] args) throws Exception {
        tests = 0;
        passed = 0;
        String suite = args.length == 0 ? "consumer" : args[0];
        String summary;
        switch (suite) {
            case "consumer" -> {
                run("consumer physical mechanics", ConformanceSuite::consumerPhysicalMechanics);
                run("durable artifact materialization", ConformanceSuite::durableArtifactMaterialization);
                run("filesystem artifact store graph provider", ConformanceSuite::filesystemArtifactStoreGraphProvider);
                run("zero-code consumer delivery", ConformanceSuite::zeroCodeConsumerDelivery);
                run("semantic execution graph declared read provider", ConformanceSuite::semanticExecutionGraphDeclaredReadProvider);
                run("governed credential reference binding", ConformanceSuite::governedCredentialBinding);
                run("governed http exchange endpoint admission", ConformanceSuite::governedExchangeEndpointAdmission);
                run("governed loopback http exchange", ConformanceSuite::governedLoopbackExchange);
                summary = "JAVA CONSUMER CONFORMANCE";
            }
            default -> throw new IllegalArgumentException("unknown Java conformance suite: " + suite);
        }
        System.out.printf("%s: tests %d, pass %d, fail %d%n", summary, tests, passed, tests - passed);
        if (passed != tests) System.exit(1);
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

    private static Map<String, Object> map(Object... entries) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (int index = 0; index < entries.length; index += 2) {
            result.put((String) entries[index], entries[index + 1]);
        }
        return result;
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

    private static Map<String, Object> schema(String property) {
        return Map.of(
            "type", "object",
            "required", List.of(property),
            "additionalProperties", false,
            "properties", Map.of(property, Map.of("type", "string", "minLength", 1L))
        );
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
