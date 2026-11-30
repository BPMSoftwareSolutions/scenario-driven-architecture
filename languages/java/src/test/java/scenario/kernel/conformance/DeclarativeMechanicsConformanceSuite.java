package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.expectThrows;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.kernel.bootstrap.MechanicRegistry;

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

    public static void register(Conformance suite) {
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
