package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.expectThrows;
import static scenario.kernel.conformance.Conformance.json;
import static scenario.kernel.conformance.Conformance.object;
import static scenario.kernel.conformance.Conformance.root;
import static scenario.kernel.conformance.Conformance.string;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.adapters.DeclaredProviderOperation;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.adapters.ProviderModules;
import scenario.kernel.platform.SemanticExecutionGraphExecutionProvider;
import scenario.kernel.platform.SemanticExecutionGraphScheduler;

/**
 * The generic declared-provider resolver and its operation programs
 * (python tests/conformance/test_declared_provider_operation.py, csharp
 * DeclaredProviderResolutionTests.cs) over the shared fixtures
 * conformance/execution-graph/fixtures/for-each-parity.plan.v3.json and
 * configuration-source.plan.v3.json. The host provider is the Java twin of
 * declared_provider_fixture.py, declared by its {@code .java} module path.
 */
public final class DeclaredProviderOperationConformanceSuite {
    private static final String FIXTURE_MODULE =
        "languages/java/src/test/java/scenario/kernel/conformance/fixtures/DeclaredProviderFixture.java";

    private DeclaredProviderOperationConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("DECLARED PROVIDER OPERATION");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        Map<String, Object> forEach = object(json("conformance/execution-graph/fixtures/for-each-parity.plan.v3.json"));
        Map<String, Object> configurationSource =
            object(json("conformance/execution-graph/fixtures/configuration-source.plan.v3.json"));

        suite.run("json-text carries number spellings through a declared parameter", () -> {
            String source = "[1e-05,1E+002,-0,0,-0.00,1.500,9223372036854775808]";
            var numbers = (List<?>) JsonDocuments.parse(source);
            var op = operation(List.of(Map.of("name", "text", "source", "input", "path", "", "encoding", "json-text")),
                List.of(instruction("value", "text.toString", List.of())));
            var provider = DeclaredProviderOperation.resolveDeclaredProvider(entry("number-text", op), Map.of(), context(null));
            assertEquals(source, provider.execute(numbers, null).outcomeValue(), "source tokens");
            assertEquals("[0.00001,1E+2,0,0,0.00,1.500,9223372036854775808]",
                JsonDocuments.canonicalize(numbers), "canonical values");
            assertEquals(0L, numbers.get(2), "integer arithmetic and equality");
            assertEquals("0", JsonDocuments.compact(0L), "independent zero");
            expectThrows(IllegalArgumentException.class, () -> JsonDocuments.parse("1e+-2"), "invalid exponent");
            expectThrows(IllegalArgumentException.class, () -> JsonDocuments.parse("1\u0662"), "invalid JSON digit");
        });

        suite.run("a carrier-shaped declared provider merges and runs a constructor operation", () -> {
            Map<String, Object> result = SemanticExecutionGraphExecutionProvider.executeSemanticExecutionGraph(
                configuration(forEach, "constructor-profile"), carrier(forEach, "constructor-profile"),
                context(Map.of("registry-provider", (input, context) -> new SemanticExecutionGraphScheduler.ProviderOutcome(null))));
            assertEquals("completed", result.get("disposition"), "disposition");
            assertJson(Map.of("passed", true, "cases", List.of("alpha", "beta", "gamma")), result.get("outcome"), "outcome");
        });

        suite.run("a declared provider may not duplicate a registry provider", () -> {
            IllegalStateException refused = expectThrows(IllegalStateException.class, () ->
                SemanticExecutionGraphExecutionProvider.executeSemanticExecutionGraph(
                    configuration(forEach, "constructor-profile"), carrier(forEach, "constructor-profile"),
                    context(Map.of("constructor-profile", (input, context) -> new SemanticExecutionGraphScheduler.ProviderOutcome(null)))),
                "duplicate");
            assertEquals("PROVIDER_AUTHORITY_DUPLICATE:constructor-profile", refused.getMessage(), "refusal");
        });

        suite.run("a credential the input does not carry is resolved by the context's resolver", () -> {
            Map<String, Object> parameter = Map.of("name", "token", "source", "credential");
            Map<String, Object> entry = entry("credential-resolver-profile", operation(List.of(parameter), List.of(
                instruction("client", "connect", List.of(Map.of("op", "path", "from", "scope", "path", "token"))),
                instruction("value", "client.read_prefix", List.of()))));
            Map<String, Object> withResolver = new LinkedHashMap<>(context(null));
            withResolver.put("resolveProviderCredential", (DeclaredProviderOperation.CredentialResolver) (declared, input) -> "resolved-token");
            Object outcome = DeclaredProviderOperation.resolveDeclaredProvider(entry, Map.of(), withResolver)
                .execute(Map.of(), null).outcomeValue();
            assertEquals("resolved-token", outcome, "resolved");
        });

        suite.run("a static invocation names a class and a static method of it, or is refused by name", () -> {
            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("providerProfileId", "jdk-static");
            entry.put("language", "java");
            entry.put("type", "java.lang.Integer");
            for (Map.Entry<String, String> declared : Map.of(
                "static java.lang.Missing.valueOf", "DECLARED_PROVIDER_CLASS_MISSING:java.lang.Missing",
                "static java.lang.String.length", "DECLARED_PROVIDER_METHOD_MISSING:length",
                "static java.lang.String", "DECLARED_PROVIDER_CLASS_MISSING:java.lang",
                "static Base64", "DECLARED_PROVIDER_INVOCATION_INVALID:static Base64",
                "static java.lang.String.", "DECLARED_PROVIDER_INVOCATION_INVALID:static java.lang.String.").entrySet()) {
                entry.put("operations", List.of(operation(List.of(), List.of(instruction("value", declared.getKey(), List.of())))));
                IllegalStateException refused = expectThrows(IllegalStateException.class, () ->
                    DeclaredProviderOperation.resolveDeclaredProvider(entry, Map.of(), Map.of()).execute(Map.of(), null),
                    declared.getKey());
                assertEquals(declared.getValue(), refused.getMessage(), declared.getKey());
            }
            entry.put("operations", List.of(operation(List.of(), List.of(
                instruction("value", "static java.lang.String.valueOf", List.of(Map.of("op", "literal", "value", true)))))));
            Object outcome = DeclaredProviderOperation.resolveDeclaredProvider(entry, Map.of(), Map.of())
                .execute(Map.of(), null).outcomeValue();
            assertEquals("true", outcome, "a static method of another class");
        });

        suite.run("a declared provider for another language is a host configuration failure", () -> {
            IllegalStateException refused = expectThrows(IllegalStateException.class, () ->
                SemanticExecutionGraphExecutionProvider.executeSemanticExecutionGraph(
                    configuration(forEach, "csharp-live-entry"), carrier(forEach, "csharp-live-entry"), context(null)),
                "language");
            assertEquals("PROVIDER_LANGUAGE_UNAVAILABLE: 'csharp-live-entry' is declared for 'csharp', not 'java'.",
                refused.getMessage(), "refusal");
            check(!refused.getMessage().contains("PROVIDER_BINDING_DIVERGENCE"), "not a binding divergence");
        });

        suite.run("a missing provider entry still reports binding divergence", () -> {
            Exception refused = expectThrows(Exception.class, () ->
                SemanticExecutionGraphExecutionProvider.executeSemanticExecutionGraph(
                    configuration(forEach, "missing-profile"), carrier(forEach, "missing-profile"), context(null)),
                "missing");
            check(String.valueOf(refused.getMessage()).contains("PROVIDER_BINDING_DIVERGENCE"),
                "expected PROVIDER_BINDING_DIVERGENCE, got " + refused.getMessage());
        });

        Map<String, Object> trail = operation(
            List.of(Map.of("name", "trail", "source", "input", "path", ""), Map.of("name", "statement", "source", "configuration")),
            List.of(
                instruction("client", "connect", List.of(Map.of("op", "join", "value", Map.of("op", "array", "items", List.of(
                    Map.of("op", "path", "from", "scope", "path", "trail"),
                    Map.of("op", "literal", "value", "/"),
                    Map.of("op", "path", "from", "scope", "path", "statement")))))),
                instruction("value", "client.read_prefix", List.of())));
        Map<String, Object> encoded = new LinkedHashMap<>(operation(
            List.of(Map.of("name", "statement", "source", "configuration", "encoding", "json-text")),
            List.of(
                instruction("client", "connect", List.of(Map.of("op", "path", "from", "scope", "path", "statement"))),
                instruction("value", "client.read_prefix", List.of()))));
        encoded.put("result", Map.of("from", "value", "encoding", "json-text"));
        Map<String, Object> cases = object(configurationSource.get("cases"));
        for (Map.Entry<String, Map<String, Object>> declared : List.of(
            Map.entry("per-binding-value", trail), Map.entry("missing-value", trail), Map.entry("object-value", encoded))) {
            suite.run("configuration source: " + declared.getKey(), () -> {
                Map<String, Object> expected = object(object(cases.get(declared.getKey())).get("expected"));
                Map<String, Object> result = runConfigurationSource(configurationSource, declared.getKey(), declared.getValue());
                assertEquals(expected.get("disposition"), result.get("disposition"), "disposition");
                assertJson(expected.get("outcome"), result.get("outcome"), "outcome");
            });
        }
        suite.run("configuration source: a for-each body carries no binding configuration and raises the refusal", () -> {
            String expected = string(object(object(cases.get("fold-body")).get("expected")).get("raised"));
            Exception raised = expectThrows(Exception.class,
                () -> runConfigurationSource(configurationSource, "fold-body", trail), "fold body");
            assertEquals(expected, raised.getMessage(), "raised");
        });

        suite.run("a host assembly provider resolves by binary class name, as a factory and as a static export", () -> {
            Path classes = HostModules.compile("host.fixture.AssemblyProvider",
                "package host.fixture;\n"
                + "import java.util.Map;\n"
                + "import scenario.kernel.platform.SemanticExecutionGraphScheduler;\n"
                + "public final class AssemblyProvider {\n"
                + "  public static SemanticExecutionGraphScheduler.Provider create(Map<String, Object> context) {\n"
                + "    return (input, graphContext) -> new SemanticExecutionGraphScheduler.ProviderOutcome(Map.of(\"factory\", input));\n"
                + "  }\n"
                + "  public static Object echo(Object input) { return Map.of(\"static\", input); }\n"
                + "}\n");
            Map<String, Object> factory = new LinkedHashMap<>();
            factory.put("providerProfileId", "assembly-factory");
            factory.put("language", "java");
            factory.put("providerModule", "host.fixture.AssemblyProvider");
            factory.put("providerAssembly", classes.toString());
            factory.put("providerExport", "create");
            factory.put("factory", true);
            Map<String, Object> staticExport = new LinkedHashMap<>(factory);
            staticExport.put("providerProfileId", "assembly-static");
            staticExport.put("providerExport", "echo");
            staticExport.remove("factory");
            Map<String, SemanticExecutionGraphScheduler.Provider> providers = DeclaredProviderOperation.resolveDeclaredProviders(
                Map.of("providers", List.of(factory, staticExport)), Map.of(), Map.of(), null);
            assertJson(Map.of("factory", 1L), providers.get("assembly-factory").execute(1L, null).outcomeValue(), "factory");
            assertJson(Map.of("static", 2L), providers.get("assembly-static").execute(2L, null).outcomeValue(), "static");
            check(ProviderModules.assembly(classes.toString(), null) == ProviderModules.assembly(classes.toString(), null),
                "one class loader per resolved assembly path for the process");
        });

        suite.run("entries for other languages and other module shapes are not resolved by the java kernel", () -> {
            List<Object> providers = new ArrayList<>();
            providers.add(Map.of("providerProfileId", "python-entry", "module", "pkg/provider.py", "export", "create"));
            providers.add(Map.of("providerProfileId", "node-entry", "module", "provider.mjs", "export", "create"));
            providers.add(Map.of("providerProfileId", "csharp-entry", "language", "csharp", "type", "A.B", "method", ".ctor"));
            Map<String, SemanticExecutionGraphScheduler.Provider> resolved =
                DeclaredProviderOperation.resolveDeclaredProviders(Map.of("providers", providers), Map.of(), Map.of(), java.util.Set.of());
            check(resolved.isEmpty(), "no foreign entry resolves, and an unbound foreign profile is not refused: " + resolved.keySet());
        });
    }

    private static Map<String, Object> runConfigurationSource(
        Map<String, Object> fixture, String caseId, Map<String, Object> operation
    ) throws Exception {
        Map<String, Object> declared = object(object(fixture.get("cases")).get(caseId));
        Map<String, Object> source = declared.get("planFixture") instanceof String planFixture
            ? object(json("conformance/execution-graph/fixtures/" + planFixture))
            : Map.of("plan", declared.get("plan"), "input", fixture.get("input"));
        String profileId = string(fixture.get("providerProfileId"));
        Map<String, Object> plan = object(copy(source.get("plan")));
        for (Object binding : array(object(plan.get("realizationOverlay")).get("providerBindings"))) {
            object(binding).put("providerProfileId", profileId);
        }
        Map<String, Object> provider = entry(profileId, operation);
        Map<String, Object> configuration = new LinkedHashMap<>();
        configuration.put("rootExecutionId", fixture.get("rootExecutionId"));
        configuration.put("providers", List.of(provider));
        Map<String, Object> carrier = new LinkedHashMap<>();
        carrier.put("plan", plan);
        carrier.put("input", copy(source.get("input")));
        return SemanticExecutionGraphExecutionProvider.executeSemanticExecutionGraph(configuration, carrier, context(null));
    }

    /** The for-each fixture's configuration: the fixture provider and a csharp entry this kernel cannot run. */
    private static Map<String, Object> configuration(Map<String, Object> fixture, String profileId) {
        Map<String, Object> constructor = entry("constructor-profile", operation(
            List.of(Map.of("name", "input", "source", "input", "path", "")),
            List.of(
                withRelease(instruction("client", "connect", List.of(Map.of("op", "literal", "value", "fixture:"))), "client.close"),
                instruction("value", "client.invoke", List.of(Map.of("op", "path", "from", "scope", "path", "input"))))));
        Map<String, Object> csharp = new LinkedHashMap<>();
        csharp.put("providerProfileId", "csharp-live-entry");
        csharp.put("language", "csharp");
        csharp.put("type", "Microsoft.Data.SqlClient.SqlConnection");
        csharp.put("method", ".ctor");
        csharp.put("assembly", "Microsoft.Data.SqlClient");
        csharp.put("factory", true);
        Map<String, Object> configuration = new LinkedHashMap<>();
        configuration.put("rootExecutionId", fixture.get("rootExecutionId"));
        configuration.put("providers", List.of(constructor, csharp));
        return configuration;
    }

    private static Map<String, Object> carrier(Map<String, Object> fixture, String profileId) {
        Map<String, Object> plan = object(copy(fixture.get("plan")));
        for (Object binding : array(object(plan.get("realizationOverlay")).get("providerBindings"))) {
            object(binding).put("providerProfileId", profileId);
        }
        Map<String, Object> carrier = new LinkedHashMap<>();
        carrier.put("plan", plan);
        carrier.put("input", copy(fixture.get("input")));
        return carrier;
    }

    private static Map<String, Object> context(Map<String, SemanticExecutionGraphScheduler.Provider> providers) {
        Map<String, Object> context = new LinkedHashMap<>();
        context.put("sdaRoot", root().toString());
        if (providers != null) context.put("providers", providers);
        return context;
    }

    private static Map<String, Object> entry(String profileId, Map<String, Object> operation) {
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("providerProfileId", profileId);
        entry.put("language", "java");
        entry.put("module", FIXTURE_MODULE);
        entry.put("export", "connect");
        entry.put("factory", true);
        entry.put("operations", List.of(operation));
        return entry;
    }

    private static Map<String, Object> operation(List<Map<String, Object>> parameters, List<Map<String, Object>> program) {
        Map<String, Object> operation = new LinkedHashMap<>();
        operation.put("operationId", "read");
        operation.put("parameters", parameters);
        operation.put("program", program);
        operation.put("result", Map.of("from", "value"));
        return operation;
    }

    private static Map<String, Object> instruction(String bind, String invocation, List<Object> arguments) {
        Map<String, Object> instruction = new LinkedHashMap<>();
        instruction.put("bind", bind);
        instruction.put("invocation", invocation);
        instruction.put("arguments", arguments);
        return instruction;
    }

    private static Map<String, Object> withRelease(Map<String, Object> instruction, String release) {
        instruction.put("release", Map.of("invocation", release));
        return instruction;
    }
}
