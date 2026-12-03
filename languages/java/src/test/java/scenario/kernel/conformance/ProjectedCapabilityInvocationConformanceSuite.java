package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.object;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.DeclaredReadPort;
import scenario.kernel.kernel.bootstrap.InvocationBoot;
import scenario.kernel.platform.ProjectedCapabilityInvocationProvider;

/**
 * The boot resolver's read of a declared application document. The reference
 * form's semantics (resolution, equivalence with the inline form, resolved
 * once, cycle, unresolved, digest mismatch, port references) are the vectors of
 * conformance/suites/projected-capability-invocation.v1.json.
 */
public final class ProjectedCapabilityInvocationConformanceSuite {
    private static final String AUTHORITY_DIGEST = "sha256:" + "a".repeat(64);

    private ProjectedCapabilityInvocationConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("PROJECTED CAPABILITY INVOCATION");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        suite.run("the boot resolver reads the declared application document", () -> {
            Map<String, Object> child = declaredApplication(echoPlan("child"), null);
            String digest = ProjectedCapabilityInvocationProvider.canonicalApplicationDigest(child);
            byte[] payload = JsonDocuments.compact(child).getBytes(StandardCharsets.UTF_8);
            List<Map<String, Object>> requests = new ArrayList<>();
            DeclaredReadPort.Provider estate = (request, context) -> {
                requests.add(request);
                return Map.of("recordsets", List.of(List.of(Map.of("content_bytes",
                    Map.of("base64", Base64.getEncoder().encodeToString(payload))))));
            };
            Map<String, Object> resolved = InvocationBoot.declaredApplicationResolver(new DeclaredReadPort.DeclaredReads(estate, null))
                .resolve("fixture:child", digest);
            assertJson(child, resolved, "the resolved document");
            assertEquals(InvocationBoot.PROJECTED_APPLICATION_DOCUMENT_READ_ID, requests.get(0).get("readId"), "readId");
            assertJson(Map.of("ref", "fixture:child", "digest", digest), requests.get(0).get("input"), "input");
        });
    }

    // ---------------------------------------------------------- fixtures

    private static Map<String, Object> contractBinding() {
        return json("""
            {"bindingId": "contract-admission", "mechanicType": "contract-admission",
             "providerCapabilityId": "sda-schema-contract-admission.v1",
             "configuration": {"contractAuthorities": {"contracts": {"test.v1": {"schema": {
               "$schema": "https://json-schema.org/draft/2020-12/schema",
               "$id": "https://schemas.scenario-driven.dev/test.v1.schema.json"}}}}}}
            """);
    }

    private static Map<String, Object> plan(String capabilityId, List<Map<String, Object>> bindings) {
        Map<String, Object> plan = json("""
            {"executionEmbodimentPlanType": "consumer-execution-embodiment-plan.v2", "target": "node",
             "source": {"capabilityAuthorityDigest": "%s"}, "rootNodeId": "root",
             "nodes": [{"nodeId": "root", "scenario": {"scenarioId": "root",
               "input": {"inputId": "in", "contract": {"contractId": "test.v1"}},
               "event": {"eventId": "event", "executionAuthorityId": "root.v1"},
               "outcome": {"outcomeId": "out", "contract": {"contractId": "test.v1"}, "terminal": true}},
               "operations": [], "transition": null}]}
            """.formatted(AUTHORITY_DIGEST));
        plan.put("capabilityId", capabilityId);
        List<Object> operations = array(object(array(plan.get("nodes")).get(0)).get("operations"));
        List<Object> mechanicBindings = new ArrayList<>();
        mechanicBindings.add(contractBinding());
        for (Map<String, Object> binding : bindings) {
            Map<String, Object> operation = new LinkedHashMap<>();
            operation.put("operationId", "root." + binding.get("bindingId"));
            operation.put("kind", "invoke-port");
            operation.put("mechanicBindingId", binding.get("bindingId"));
            operations.add(operation);
            mechanicBindings.add(binding);
        }
        plan.put("mechanicBindings", mechanicBindings);
        return plan;
    }

    private static Map<String, Object> echoPlan(String capabilityId) {
        return plan(capabilityId, List.of(json("""
            {"bindingId": "port:echo", "mechanicType": "event-port",
             "providerCapabilityId": "sda-authority-transformation-port.v1",
             "configuration": {"expression": {"op": "path", "from": "input", "path": ""}}}
            """)));
    }

    private static Map<String, Object> declaredApplication(Map<String, Object> plan, Map<String, Object> nested) {
        String planText = JsonDocuments.compact(plan);
        Map<String, Object> binding = new LinkedHashMap<>();
        binding.put("bindingType", "projected-consumer-application-binding.v2");
        binding.put("executionPlan", "execution-plans/consumer-execution-plan.node.json");
        binding.put("executionPlanDigest", "sha256:" + Conformance.sha256Hex(planText));
        binding.put("fixtures", "fixtures/fixtures.json");
        binding.put("mechanicalSterility", "projection-conformance.json");
        Map<String, Object> declared = new LinkedHashMap<>();
        declared.put("bindingDocument", JsonDocuments.compact(binding));
        declared.put("executionPlanDocument", planText);
        declared.put("fixturesDocument", "{}");
        declared.put("mechanicalSterilityDocument", "{}");
        if (nested != null) declared.put("nestedApplications", copy(nested));
        return declared;
    }

    private static Map<String, Object> json(String text) {
        return object(JsonDocuments.parse(text));
    }
}
