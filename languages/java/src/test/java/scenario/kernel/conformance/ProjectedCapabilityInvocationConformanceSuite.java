package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.expectThrows;
import static scenario.kernel.conformance.Conformance.object;
import static scenario.kernel.conformance.Conformance.string;

import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.DeclaredReadPort;
import scenario.kernel.kernel.bootstrap.InvocationBoot;
import scenario.kernel.kernel.bootstrap.MechanicRegistry;
import scenario.kernel.platform.ProjectedCapabilityInvocationProvider;
import scenario.kernel.platform.SemanticExecutionGraphScheduler;

/**
 * The projected capability invocation port's reference form
 * (conformance/corpus/projected-capability-invocation/application-reference.v1.json;
 * python tests/conformance/test_projected_capability_invocation.py, node's and
 * csharp's provider cases): an {@code applicationRef} resolves through the host
 * seam, is verified against its declared digest and composed with the inline
 * semantics; a shared reference is composed once per invocation; an unresolved
 * reference, a divergent digest, a missing resolver and a reference chain that
 * revisits a digest all fail closed.
 *
 * <p>Python's async resolvers are synchronous host seams here
 * ({@link InvocationBoot.DeclaredApplicationResolver}). Python's provider reads
 * its resolver from the scheduler context; java's scheduler context is the typed
 * cell context, so the scheduler-shaped provider takes it from its host, and the
 * carrier-shaped export from its context, as python's does.
 */
public final class ProjectedCapabilityInvocationConformanceSuite {
    static final String CORPUS = "conformance/corpus/projected-capability-invocation/application-reference.v1.json";
    private static final String AUTHORITY_DIGEST = "sha256:" + "a".repeat(64);

    private ProjectedCapabilityInvocationConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("PROJECTED CAPABILITY INVOCATION");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        Map<String, Object> corpus = object(Conformance.json(CORPUS));
        Path providers = InvocationProviders.hostAuthority("projected-capability-invocation", Map.of());

        suite.run("a declared application composes and executes its declared plan", () -> {
            Map<String, Object> child = declaredApplication(echoPlan("child"), null);
            Map<String, Object> application = ProjectedCapabilityInvocationProvider.composeDeclaredApplication(child);
            Map<String, Object> configuration = inlineConfiguration(child);
            Object outcome = provider(providers, null).execute(request(5), context(configuration)).outcomeValue();
            assertJson(json("{\"request\": {\"value\": 5}, \"result\": {\"value\": 5}}"), outcome, "outcomeValue");
            assertEquals("projected-consumer-application-binding.v2", object(application.get("binding")).get("bindingType"), "bindingType");
        });

        suite.run("an applicationRef resolves through the host seam and matches the inline form", () -> {
            Map<String, Object> child = declaredApplication(echoPlan("child"), null);
            Map<String, Object> reference = reference("fixture:child", child);
            List<List<String>> resolved = new ArrayList<>();
            InvocationBoot.DeclaredApplicationResolver resolver = (ref, digest) -> {
                resolved.add(List.of(ref, digest));
                return child;
            };
            Map<String, Object> configuration = configuration(reference);
            configuration.put("bindingDigest", bindingDigest(child));
            Object referenced = provider(providers, resolver).execute(request(5), context(configuration)).outcomeValue();
            assertJson(json("{\"request\": {\"value\": 5}, \"result\": {\"value\": 5}}"), referenced, "referenced");
            assertJson(List.of(List.of("fixture:child", reference.get("digest"))), resolved, "resolved once");
            Object inline = provider(providers, null).execute(request(5), context(inlineConfiguration(child))).outcomeValue();
            assertJson(inline, referenced, "the inline form");
        });

        suite.run("a reference shared across two levels resolves and composes once", () -> {
            Map<String, Object> grandchild = declaredApplication(echoPlan("grandchild"), null);
            Map<String, Object> grandchildReference = reference("fixture:grandchild", grandchild);
            Map<String, Object> child = declaredApplication(echoPlan("child"),
                Map.of("grandchild.json", Map.of("applicationRef", grandchildReference)));
            Map<String, Object> childReference = reference("fixture:child", child);
            Map<String, Object> port = port(json("{\"bindingRef\": \"first.json\"}"), bindingDigest(child));
            Map<String, Object> nested = new LinkedHashMap<>();
            nested.put("first.json", Map.of("applicationRef", childReference));
            nested.put("second.json", Map.of("applicationRef", grandchildReference));
            Map<String, Object> parent = declaredApplication(plan("parent", List.of(port)), nested);
            List<String> resolved = new ArrayList<>();
            InvocationBoot.DeclaredApplicationResolver resolver = (ref, digest) -> {
                resolved.add(ref);
                return "fixture:child".equals(ref) ? child : grandchild;
            };
            Map<String, Object> application = ProjectedCapabilityInvocationProvider.composeApplicationWithReferences(parent,
                ProjectedCapabilityInvocationProvider.createDeclaredApplicationSession(Map.of("resolveDeclaredApplication", resolver)));
            assertJson(List.of("fixture:child", "fixture:grandchild"), resolved, "resolved");
            check(object(object(object(application.get("referencedApplications")).get("first.json"))
                    .get("referencedApplications")).get("grandchild.json")
                == object(application.get("referencedApplications")).get("second.json"), "one composition per digest");
            resolved.clear();
            Map<String, Object> configuration = parentConfiguration(parent);
            Object outcome = provider(providers, resolver).execute(request(5), context(configuration)).outcomeValue();
            assertJson(json("{\"request\": {\"value\": 5}, \"result\": {\"value\": 5, \"result\": 5}}"), outcome, "outcomeValue");
            assertJson(List.of("fixture:child", "fixture:grandchild"), resolved, "resolved once per invocation");
        });

        suite.run("a reference chain that revisits a composed digest refuses with a cycle", () -> {
            Map<String, Object> document = cyclicDocument();
            IllegalStateException refused = expectThrows(IllegalStateException.class, () -> provider(providers, (ref, digest) -> document)
                .execute(json("{\"request\": {}}"), context(configuration(reference("fixture:a", document)))), "cycle");
            check(refused.getMessage().startsWith("PROJECTED_CAPABILITY_APPLICATION_CYCLE"), refused.getMessage());
        });

        suite.run("an unresolved reference and a divergent digest refuse before composition", () -> {
            Map<String, Object> child = declaredApplication(echoPlan("child"), null);
            Map<String, Object> configuration = configuration(Map.of("ref", "fixture:missing", "digest", "sha256:" + "c".repeat(64)));
            IllegalStateException unresolved = expectThrows(IllegalStateException.class,
                () -> provider(providers, (ref, digest) -> null).execute(json("{\"request\": {}}"), context(configuration)), "unresolved");
            check(unresolved.getMessage().startsWith("PROJECTED_CAPABILITY_APPLICATION_UNRESOLVED"), unresolved.getMessage());
            IllegalStateException divergent = expectThrows(IllegalStateException.class,
                () -> provider(providers, (ref, digest) -> child).execute(json("{\"request\": {}}"), context(configuration)), "divergent");
            check(divergent.getMessage().startsWith("PROJECTED_CAPABILITY_APPLICATION_DIGEST_MISMATCH"), divergent.getMessage());
        });

        suite.run("the reference form with no resolver bound fails closed", () -> {
            Map<String, Object> child = declaredApplication(echoPlan("child"), null);
            IllegalStateException refused = expectThrows(IllegalStateException.class, () -> provider(providers, null)
                .execute(json("{\"request\": {}}"), context(configuration(reference("fixture:child", child)))), "no resolver");
            check(refused.getMessage().startsWith("PROJECTED_CAPABILITY_APPLICATION_REFERENCE_MISSING"), refused.getMessage());
        });

        suite.run("a port applicationRef inside a declared plan resolves through the session", () -> {
            Map<String, Object> child = declaredApplication(echoPlan("child"), null);
            Map<String, Object> port = port(Map.of("applicationRef", reference("fixture:child", child)), bindingDigest(child));
            Map<String, Object> parent = declaredApplication(plan("parent", List.of(port)), null);
            List<String> resolved = new ArrayList<>();
            InvocationBoot.DeclaredApplicationResolver resolver = (ref, digest) -> {
                resolved.add(ref);
                return child;
            };
            Object outcome = provider(providers, resolver).execute(request(5), context(parentConfiguration(parent))).outcomeValue();
            assertJson(json("{\"request\": {\"value\": 5}, \"result\": {\"value\": 5, \"result\": 5}}"), outcome, "outcomeValue");
            assertJson(List.of("fixture:child"), resolved, "resolved");
        });

        for (Object raw : array(corpus.get("vectors"))) {
            Map<String, Object> vector = object(raw);
            suite.run("shared corpus: " + vector.get("vectorId"), () -> sharedVector(corpus, vector, providers));
        }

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

        suite.run("the registry declares the projected capability invocation port", () -> {
            Map<String, Object> registry = InvocationProviders.registry(providers);
            Object declared = null;
            for (Object entry : InvocationProviders.registryEntries().get("eventPorts")) {
                if (InvocationProviders.PROJECTED_MODULE.equals(object(entry).get("providerModule"))) declared = entry;
            }
            for (Object entry : array(registry.get("eventPorts"))) {
                if ("sda-projected-capability-invocation-port.v2".equals(object(entry).get("platformCapabilityId"))) {
                    assertJson(declared, entry, "the registry entry");
                }
            }
            check(MechanicRegistry.resolvePlatformBinding(Map.of("platformCapabilityId", "sda-projected-capability-invocation-port.v2"),
                registry, "configuration", Conformance.root()) != null, "the port resolves");
        });

        suite.run("the carrier-shaped registry export resolves and returns the outcome value", () -> {
            Map<String, Object> child = declaredApplication(echoPlan("child"), null);
            Map<String, Object> configuration = configuration(reference("fixture:child", child));
            configuration.put("bindingDigest", bindingDigest(child));
            MechanicRegistry.Binding port = MechanicRegistry.resolvePlatformBinding(
                Map.of("platformCapabilityId", "sda-projected-capability-invocation-port.v2"),
                InvocationProviders.registry(providers), "configuration", Conformance.root());
            Map<String, Object> context = new LinkedHashMap<>();
            context.put("resolveDeclaredApplication", (InvocationBoot.DeclaredApplicationResolver) (ref, digest) -> child);
            context.put("sdaRoot", Conformance.root().toString());
            context.put("providerAuthorityPath", providers.toString());
            Object outcome = port.invoke(configuration, request(7), context);
            assertJson(json("{\"request\": {\"value\": 7}, \"result\": {\"value\": 7}}"), outcome, "outcome");
        });
    }

    // ---------------------------------------------------------- the shared corpus

    private static void sharedVector(Map<String, Object> corpus, Map<String, Object> vector, Path providers) throws Exception {
        Map<String, Object> child = declaredApplication(echoPlan("child"), null);
        Map<String, Object> request = new LinkedHashMap<>();
        request.put("request", copy(corpus.get("request")));
        String assertion = string(vector.get("assertion"));
        if ("inline-outcome".equals(assertion)) {
            assertJson(corpus.get("inlineOutcome"),
                provider(providers, null).execute(request, context(inlineConfiguration(child))).outcomeValue(), "inline outcome");
            return;
        }
        if ("canonical-digest".equals(assertion)) {
            assertEquals(vector.get("digest"), ProjectedCapabilityInvocationProvider.canonicalApplicationDigest(vector.get("document")),
                "digest");
            return;
        }
        Map<String, Object> configuration = configuration(reference("fixture:child", child));
        configuration.put("bindingDigest", bindingDigest(child));
        InvocationBoot.DeclaredApplicationResolver resolver = (ref, digest) -> child;
        if ("reference-equivalence".equals(assertion)) {
            Object referenced = provider(providers, resolver).execute(object(copy(request)), context(configuration)).outcomeValue();
            Object inline = provider(providers, null).execute(object(copy(request)), context(inlineConfiguration(child))).outcomeValue();
            assertJson(inline, referenced, "the reference-backed invocation equals the inline one");
            return;
        }
        if ("resolved-once".equals(assertion)) {
            Map<String, Object> grandchildReference = reference("fixture:grandchild", child);
            Map<String, Object> childDeclared = declaredApplication(echoPlan("child"),
                Map.of("grandchild.json", Map.of("applicationRef", grandchildReference)));
            Map<String, Object> childReference = reference("fixture:child", childDeclared);
            Map<String, Object> nested = new LinkedHashMap<>();
            nested.put("first.json", Map.of("applicationRef", childReference));
            nested.put("second.json", Map.of("applicationRef", grandchildReference));
            Map<String, Object> parent = declaredApplication(echoPlan("child"), nested);
            List<String> resolved = new ArrayList<>();
            Map<String, Map<String, Object>> documents = Map.of("fixture:child", childDeclared, "fixture:grandchild", child);
            InvocationBoot.DeclaredApplicationResolver counting = (ref, digest) -> {
                resolved.add(ref);
                return documents.get(ref);
            };
            Map<String, Object> application = ProjectedCapabilityInvocationProvider.composeApplicationWithReferences(parent,
                ProjectedCapabilityInvocationProvider.createDeclaredApplicationSession(Map.of("resolveDeclaredApplication", counting)));
            assertJson(vector.get("resolvedRefs"), resolved, "resolvedRefs");
            check(object(object(object(application.get("referencedApplications")).get("first.json"))
                    .get("referencedApplications")).get("grandchild.json")
                == object(application.get("referencedApplications")).get("second.json"), "one composition per digest");
            return;
        }
        String code = string(vector.get("refusalCode"));
        SemanticExecutionGraphScheduler.Provider provider;
        Map<String, Object> declared;
        if (code.endsWith("_DIGEST_MISMATCH")) {
            provider = provider(providers, resolver);
            declared = configuration(Map.of("ref", "fixture:child", "digest", "sha256:" + "0".repeat(64)));
        } else if (code.endsWith("_UNRESOLVED")) {
            provider = provider(providers, (ref, digest) -> null);
            declared = configuration;
        } else if (code.endsWith("_CYCLE")) {
            Map<String, Object> document = cyclicDocument();
            provider = provider(providers, (ref, digest) -> document);
            declared = configuration(reference("fixture:a", document));
        } else {
            check(code.endsWith("_REFERENCE_MISSING"), "a declared refusal family: " + code);
            provider = provider(providers, null);
            declared = configuration;
        }
        SemanticExecutionGraphScheduler.Provider refusing = provider;
        IllegalStateException refused = expectThrows(IllegalStateException.class,
            () -> refusing.execute(object(copy(request)), context(declared)), code);
        check(refused.getMessage().startsWith(code), code + ": " + refused.getMessage());
    }

    // ---------------------------------------------------------- python's fixtures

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

    private static Map<String, Object> cyclicDocument() {
        return declaredApplication(echoPlan("child"),
            Map.of("b.json", Map.of("applicationRef", Map.of("ref", "fixture:b", "digest", "sha256:" + "1".repeat(64)))));
    }

    private static Map<String, Object> reference(String ref, Map<String, Object> declared) {
        Map<String, Object> reference = new LinkedHashMap<>();
        reference.put("ref", ref);
        reference.put("digest", ProjectedCapabilityInvocationProvider.canonicalApplicationDigest(declared));
        return reference;
    }

    private static String bindingDigest(Map<String, Object> declared) {
        return ProjectedCapabilityInvocationProvider.canonicalApplicationDigest(
            JsonDocuments.parse(string(declared.get("bindingDocument"))));
    }

    private static Map<String, Object> configuration(Map<String, Object> applicationRef) {
        Map<String, Object> configuration = new LinkedHashMap<>();
        configuration.put("applicationRef", copy(applicationRef));
        configuration.put("bindingDigest", AUTHORITY_DIGEST);
        configuration.put("capabilityAuthorityDigest", AUTHORITY_DIGEST);
        configuration.put("requestPath", "request");
        configuration.put("resultPath", "result");
        configuration.put("lineageMode", "retain-nested-execution");
        return configuration;
    }

    private static Map<String, Object> inlineConfiguration(Map<String, Object> declared) {
        Map<String, Object> configuration = configuration(Map.of("ref", "ignored", "digest", "sha256:" + "0".repeat(64)));
        configuration.put("applicationRef", null);
        configuration.put("declaredApplication", declared);
        configuration.put("bindingDigest", bindingDigest(declared));
        return configuration;
    }

    private static Map<String, Object> parentConfiguration(Map<String, Object> parent) {
        Map<String, Object> configuration = new LinkedHashMap<>();
        configuration.put("declaredApplication", parent);
        configuration.put("bindingDigest", bindingDigest(parent));
        configuration.put("capabilityAuthorityDigest", AUTHORITY_DIGEST);
        configuration.put("requestPath", "request");
        configuration.put("resultPath", "result");
        configuration.put("lineageMode", "retain-nested-execution");
        return configuration;
    }

    /** A nested projected invocation port of a parent plan: its application form plus the v2 members. */
    private static Map<String, Object> port(Map<String, Object> application, String bindingDigest) {
        Map<String, Object> configuration = new LinkedHashMap<>(application);
        configuration.put("bindingDigest", bindingDigest);
        configuration.put("capabilityAuthorityDigest", AUTHORITY_DIGEST);
        configuration.put("requestPath", "value");
        configuration.put("resultPath", "result");
        configuration.put("lineageMode", "retain-nested-execution");
        Map<String, Object> port = new LinkedHashMap<>();
        port.put("bindingId", "port:child-call");
        port.put("mechanicType", "event-port");
        port.put("providerCapabilityId", "sda-projected-capability-invocation-port.v2");
        port.put("configuration", configuration);
        return port;
    }

    private static SemanticExecutionGraphScheduler.Provider provider(Path providers, InvocationBoot.DeclaredApplicationResolver resolver) {
        Map<String, Object> host = new LinkedHashMap<>();
        if (resolver != null) host.put("resolveDeclaredApplication", resolver);
        host.put("sdaRoot", Conformance.root().toString());
        host.put("providerAuthorityPath", providers.toString());
        return ProjectedCapabilityInvocationProvider.createProjectedCapabilityInvocationProvider(host);
    }

    /** python's provider context: the composed port's binding and the invocation root. */
    private static SemanticExecutionGraphScheduler.ExecutionContext context(Map<String, Object> configuration) {
        Map<String, Object> binding = new LinkedHashMap<>();
        binding.put("portId", "composed-child-port");
        binding.put("platformCapabilityId", "sda-projected-capability-invocation-port.v2");
        binding.put("configuration", configuration);
        Map<String, Object> cell = new LinkedHashMap<>();
        cell.put("binding", binding);
        return new SemanticExecutionGraphScheduler.ExecutionContext(null, null, null, "provider.test.execution", null,
            cell, null, null, null);
    }

    private static Map<String, Object> request(int value) {
        Map<String, Object> request = new LinkedHashMap<>();
        request.put("request", Map.of("value", (long) value));
        return request;
    }

    private static Map<String, Object> json(String text) {
        return object(JsonDocuments.parse(text));
    }
}
