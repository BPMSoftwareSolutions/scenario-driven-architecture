package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.expectThrows;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.kernel.bootstrap.MechanicRegistry;
import scenario.kernel.platform.SemanticExecutionGraphMechanicProvider;
import scenario.kernel.platform.SemanticExecutionGraphScheduler;

/**
 * The declared value and projection mechanics, resolved the generic way: the
 * java registry binds each platform capability to a DeclarativeMechanics export
 * and the kernel invokes it with {@code (configuration, input, context)}. The
 * behaviour mirrors python {@code platform/consumer.py} ({@code _port_handlers},
 * {@code _project_transition}) and node's composed {@code declarative-value} /
 * {@code declarative-output} entries.
 */
public final class DeclarativeMechanicsConformanceSuite {
    private DeclarativeMechanicsConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("DECLARATIVE MECHANICS");
        register(suite);
        suite.finish();
    }

    private static Object invoke(String capabilityId, Map<String, Object> configuration, Object input, Object rootInput)
        throws Exception {
        MechanicRegistry.Binding binding = MechanicRegistry.resolvePlatformBinding(
            Map.of("platformCapabilityId", capabilityId),
            MechanicRegistry.read(Conformance.root(), null), "configuration", Conformance.root());
        check(binding != null, capabilityId + " resolves through the java registry");
        Map<String, Object> context = new LinkedHashMap<>();
        context.put("rootInput", rootInput);
        return binding.invoke(configuration, input, context);
    }

    /** One value-graph cell bound to an expression, as a realized graph binds sda-authority-transformation-port.v1. */
    private static SemanticExecutionGraphScheduler.ProviderOutcome valueCell(Map<String, Object> expression, Object input)
        throws Exception {
        Map<String, Object> configuration = Map.of("binding", Map.of("configuration", Map.of("expression", expression)));
        return SemanticExecutionGraphMechanicProvider.createMechanicProvider().execute(input,
            new SemanticExecutionGraphScheduler.ExecutionContext("graph:fixture", "cell:fixture", "cell-execution:fixture",
                "execution:fixture", "sda-semantic-value-graph-provider.v1", configuration, null, null, null));
    }

    /** One mechanic cell of a port's expression: configured with the expression itself, its input the decomposition carrier. */
    private static SemanticExecutionGraphScheduler.ProviderOutcome mechanicCell(Map<String, Object> expression, Object input)
        throws Exception {
        return SemanticExecutionGraphMechanicProvider.createMechanicProvider().execute(input,
            new SemanticExecutionGraphScheduler.ExecutionContext("graph:fixture", "cell:fixture", "cell-execution:fixture",
                "execution:fixture", "sda-semantic-value-graph-provider.v1", expression, null, null, null, "mechanic",
                "mechanic", input, null, null));
    }

    /** The fixture case's cell: a mechanic cell when the case says so, otherwise the port's cell. */
    private static SemanticExecutionGraphScheduler.ProviderOutcome caseCell(Map<String, Object> declared,
        Map<String, Object> expression) throws Exception {
        return "mechanic".equals(declared.get("cell"))
            ? mechanicCell(expression, declared.get("input"))
            : valueCell(expression, declared.get("input"));
    }

    public static void register(Conformance suite) throws Exception {
        // conformance/execution-graph/value-graph-cell-outcomes.v1.json, replayed by every kernel.
        for (Object raw : Conformance.array(Conformance.object(Conformance.json(
            "conformance/execution-graph/value-graph-cell-outcomes.v1.json")).get("cases"))) {
            Map<String, Object> declared = Conformance.object(raw);
            Map<String, Object> outcome = Conformance.object(declared.get("outcome"));
            suite.run("value-graph cell: " + declared.get("label"), () -> {
                Map<String, Object> expression = Conformance.object(Conformance.copy(declared.get("expression")));
                if (outcome.get("notAdmitted") instanceof String code) {
                    assertEquals(code, expectThrows(IllegalStateException.class,
                        () -> caseCell(declared, expression), "refused").getMessage(), "refusal");
                    return;
                }
                assertJson(outcome.get("value"), caseCell(declared, expression).outcomeValue(), "value");
            });
        }

        suite.run("value-graph mechanic: a null outcome is a declared value, as in csharp and node", () -> {
            Map<String, Object> nullLiteral = new LinkedHashMap<>();
            nullLiteral.put("op", "literal");
            nullLiteral.put("value", null);
            SemanticExecutionGraphScheduler.ProviderOutcome literal = valueCell(nullLiteral, Map.of());
            check(literal.outcomeValue() == null, "a null literal answers null");
            assertEquals("VALUE", literal.outcomeVariant(), "a null literal's variant");
            SemanticExecutionGraphScheduler.ProviderOutcome absent =
                valueCell(Map.of("op", "path", "from", "input", "path", "missing"), Map.of("present", 1));
            check(absent.outcomeValue() == null, "an absent path answers null");
            assertEquals("VALUE", absent.outcomeVariant(), "an absent path's variant");
        });

        suite.run("value-graph mechanic: a literal with no operand is the lexical-binding refusal", () ->
            assertEquals("LEXICAL_BINDING_NOT_AVAILABLE_AT_CELL_ALTITUDE",
                expectThrows(IllegalStateException.class, () -> valueCell(Map.of("op", "literal"), Map.of()),
                    "no operand").getMessage(), "refusal"));

        suite.run("declarative value port: the binding's declared outcome, whatever the input", () -> {
            Map<String, Object> configuration = Map.of("outcome", Map.of("status", "ADMITTED", "items", List.of(1, 2)));
            assertJson(Map.of("status", "ADMITTED", "items", List.of(1, 2)),
                invoke("sda-declarative-value-port.v1", configuration, Map.of("ignored", true), null), "outcome");
            assertJson(Map.of("status", "ADMITTED", "items", List.of(1, 2)),
                invoke("sda-declarative-value-port.v1", configuration, null, null), "outcome without input");
        });

        suite.run("declarative value port: the outcome is a copy the caller may change", () -> {
            Map<String, Object> declared = new LinkedHashMap<>(Map.of("value", 1));
            Map<String, Object> configuration = Map.of("outcome", declared);
            @SuppressWarnings("unchecked")
            Map<String, Object> first = (Map<String, Object>) invoke("sda-declarative-value-port.v1", configuration, null, null);
            first.put("value", 99);
            assertJson(Map.of("value", 1), declared, "the declaration is unchanged");
            assertJson(Map.of("value", 1), invoke("sda-declarative-value-port.v1", configuration, null, null), "second outcome");
        });

        suite.run("declarative value port: no declared outcome answers null", () ->
            check(invoke("sda-declarative-value-port.v1", Map.of(), "x", null) == null, "null outcome"));

        suite.run("declarative state projection: the binding's declared output, whatever the outcome", () ->
            assertJson(List.of("a", "b"),
                invoke("sda-declarative-state-projection.v1", Map.of("output", List.of("a", "b")), Map.of("x", 1), null),
                "output"));

        suite.run("authority state projection: the declared expression over the outcome, with the root input", () -> {
            Map<String, Object> expression = Map.of("op", "object", "fields", Map.of(
                "name", Map.of("op", "path", "from", "input", "path", "person.name"),
                "requested", Map.of("op", "path", "from", "root", "path", "request")));
            Object projected = invoke("sda-authority-state-projection.v1", Map.of("expression", expression),
                Map.of("person", Map.of("name", "Ada")), Map.of("request", "r-1"));
            assertJson(Map.of("name", "Ada", "requested", "r-1"), projected, "projection");
        });

        suite.run("authority transformation port: the declared expression over the port input", () -> {
            Map<String, Object> expression = Map.of("op", "add",
                "left", Map.of("op", "path", "from", "input", "path", "a"),
                "right", Map.of("op", "literal", "value", 2));
            assertEquals(5L, ((Number) invoke("sda-authority-transformation-port.v1", Map.of("expression", expression),
                Map.of("a", 3), null)).longValue(), "sum");
        });

        suite.run("authority transformation: a binding without an expression object is refused", () -> {
            IllegalStateException refused = expectThrows(IllegalStateException.class,
                () -> invoke("sda-authority-state-projection.v1", Map.of("expression", "not-an-object"), Map.of(), null),
                "invalid expression");
            assertEquals("Transformation expression is invalid", refused.getMessage(), "refusal");
        });
    }
}
