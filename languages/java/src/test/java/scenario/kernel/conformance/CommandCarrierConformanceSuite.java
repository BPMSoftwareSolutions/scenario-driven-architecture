package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.expectThrows;
import static scenario.kernel.conformance.Conformance.object;

import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.CliInvocationContract;
import scenario.kernel.kernel.bootstrap.CommandCarrier;
import scenario.kernel.kernel.bootstrap.CommandDelivery;
import scenario.kernel.kernel.bootstrap.DeclarationCache;
import scenario.kernel.kernel.bootstrap.DeclaredReadPort;
import scenario.kernel.kernel.bootstrap.InvocationBoot;
import scenario.kernel.kernel.bootstrap.KernelObservation;

/**
 * The declared command surface on the Java carrier (python
 * tests/conformance/test_command_carrier_surface.py; the cached-versus-uncached
 * boot of test_declaration_cache.py; the vocabulary-generation case of
 * test_declared_read_port.py).
 *
 * <p>Every operation the declared vocabulary offers admits its declared command
 * form, and every refusal is the operation's declared code. The declared stop
 * is data on the operation row. An admitted envelope executes through the
 * delivery's declared reads, which a provider bound to the declared-read port
 * serves (D17): where python's stub session answers, the harness's declared
 * estate answers; where python monkeypatches the carrier's mechanic resolution,
 * the test mechanics are bound by a host provider authority and resolved by the
 * generic resolver.
 *
 * <p>Not applicable: python's three {@code requires_connection} cases run the
 * python entry against the live estate with a vault-released boot credential
 * (KV-001, KV-005); a java run against the live estate needs the host's java
 * declared-read provider, outside this repository (docs/request-java-kernel-parity.md
 * section 2.3). The carrier paths those live cases reach (a declared reader
 * operation, a named observation format's presentation, the declared display
 * projection) and the boot's altitude refusal and application resolver run here
 * over the declared estate instead.
 */
public final class CommandCarrierConformanceSuite {
    private static final Map<String, Object> DECLARED_OPERATIONS = object(JsonDocuments.parse("""
        {"operations": {
          "observe": {"object": "capability", "subject": true, "input": "required",
                      "inputType": true, "display": true, "observationAltitudes": true, "formats": true},
          "circuit": {"object": "capability", "subject": true, "input": "optional", "reader": "read-capability-circuit"},
          "reveal": {"object": "capability", "subject": true, "input": "optional", "scenario": true,
                     "views": ["circuit", "meaning"], "formats": ["text", "markdown"],
                     "readers": {"meaning": "read-capability-meaning", "circuit": "read-retained-publication"}},
          "list": {"object": "capability", "subject": false, "input": "rejected", "reader": "list-capabilities"}},
         "defaultView": "meaning", "defaultFormat": "text"}
        """));
    private static final String INPUT_CONTRACT = "hello-world-request.v1";

    private CommandCarrierConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("COMMAND CARRIER");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        Map<String, Object> contract = CarrierHarness.contract();
        Path host = CarrierHarness.hostAuthority("command-carrier", Map.of("eventPorts", List.of(
            CarrierHarness.eventPort("test-compile", CarrierHarness.Mechanics.class, "compileFixed"),
            CarrierHarness.eventPort("test-execute", CarrierHarness.Mechanics.class, "executeRecorded"))));
        CommandCarrier.Host carrierHost = new CommandCarrier.Host(host, null, null);

        suite.run("declared boolean formats admit the named observation format", () -> {
            Map<String, Object> request = CommandCarrier.validateDatabaseCommand(CarrierHarness.envelope("observe", json(
                "{\"object\": \"capability\", \"verb\": \"observe\", \"subject\": \"say-hello-world\", \"input\": {},"
                    + " \"format\": \"circuit\", \"observationAltitudes\": [\"scenario\"]}")), DECLARED_OPERATIONS, contract);
            assertEquals("circuit", request.get("format"), "format");
        });

        suite.run("an undeclared observation format is refused specifically", () -> {
            assertEquals("CAPABILITY_FORMAT_NOT_OFFERED", refusal("observe", json(
                "{\"object\": \"capability\", \"verb\": \"observe\", \"subject\": \"say-hello-world\", \"input\": {},"
                    + " \"format\": \"nonsense\", \"observationAltitudes\": [\"scenario\"]}"), DECLARED_OPERATIONS, contract), "refusal");
            Map<String, Object> style = CommandCarrier.validateDatabaseCommand(CarrierHarness.envelope("observe", json(
                "{\"object\": \"capability\", \"verb\": \"observe\", \"subject\": \"say-hello-world\", \"input\": {},"
                    + " \"format\": \"markdown\", \"observationAltitudes\": [\"scenario\"]}")), DECLARED_OPERATIONS, contract);
            assertEquals("markdown", style.get("format"), "a declared style");
        });

        suite.run("declared view and format refusals carry their codes", () -> {
            assertEquals("CAPABILITY_FORMAT_NOT_OFFERED", refusal("reveal", json(
                "{\"object\": \"capability\", \"verb\": \"reveal\", \"subject\": \"say-hello-world\", \"as\": \"meaning\","
                    + " \"format\": \"pdf\"}"), DECLARED_OPERATIONS, contract), "format");
            assertEquals("CAPABILITY_VIEW_NOT_OFFERED", refusal("reveal", json(
                "{\"object\": \"capability\", \"verb\": \"reveal\", \"subject\": \"say-hello-world\", \"as\": \"nonsense\"}"),
                DECLARED_OPERATIONS, contract), "view");
        });

        suite.run("a declared option the operation does not offer is not applicable", () -> {
            assertEquals("OPTION_NOT_APPLICABLE", refusal("list",
                json("{\"object\": \"capability\", \"verb\": \"list\", \"format\": \"markdown\"}"), DECLARED_OPERATIONS, contract), "format");
            assertEquals("OPTION_NOT_APPLICABLE", refusal("list",
                json("{\"object\": \"capability\", \"verb\": \"list\", \"display\": true}"), DECLARED_OPERATIONS, contract), "display");
        });

        suite.run("the stop is declared on the row, never carried by the request", () -> {
            Map<String, Object> operations = CarrierHarness.compileOperations(true);
            Map<String, Object> admitted = CommandCarrier.validateDatabaseCommand(CarrierHarness.envelope("capability compile",
                json("{\"object\": \"capability\", \"verb\": \"compile\", \"subject\": \"say-hello-world\"}")), operations, contract);
            assertEquals("compile", admitted.get("verb"), "verb");
            check(!admitted.containsKey("planOnly") && !admitted.containsKey("stopWhen"), "no stop member in the request");
            for (String member : List.of("{\"planOnly\": true}", "{\"stopWhen\": \"canonicalGraph\"}", "{\"stop\": true}")) {
                Map<String, Object> request = json("{\"object\": \"capability\", \"verb\": \"compile\", \"subject\": \"say-hello-world\"}");
                request.putAll(json(member));
                assertEquals("DATABASE_COMMAND_REJECTED", refusal("capability compile", request, operations, contract), member);
            }
            assertEquals("canonicalGraph",
                object(object(object(operations.get("operations")).get("compile")).get("stopWhen")).get("stateMember"), "row");
        });

        suite.run("the declared stop returns the captured graph and runs no later operation", () -> {
            Map<String, Object> result = compile(carrierHost, contract, true, null, declaredGraphSource(false));
            check(!CarrierHarness.Mechanics.later, "no later operation ran");
            assertEquals("terminated", result.get("disposition"), "disposition");
            Map<String, Object> outcome = object(result.get("outcome"));
            assertEquals("say-hello-world", outcome.get("capabilityId"), "capabilityId");
            assertEquals("say-hello-world", outcome.get("scenarioId"), "scenarioId");
            Map<String, Object> compiled = object(outcome.get("result"));
            assertEquals("execution-graph-captured.v1", compiled.get("observationType"), "observationType");
            assertEquals("graph:say-hello-world", compiled.get("graphId"), "graphId");
            assertEquals(CarrierHarness.Mechanics.CANONICAL_DIGEST, compiled.get("canonicalGraphDigest"), "digest");
            assertJson(List.of(), compiled.get("cells"), "cells");
            assertJson(List.of(), compiled.get("edges"), "edges");
            check(!compiled.containsKey("cellTestimony"), "no testimony");
            assertJson(Map.of(), outcome.get("evidence"), "a compile-only stop reports no evidence (D6)");
        });

        suite.run("an operation without a declared stop executes fully", () -> {
            Map<String, Object> result = compile(carrierHost, contract, false, null, declaredGraphSource(false));
            check(CarrierHarness.Mechanics.later, "the later operation ran");
            Map<String, Object> outcome = object(result.get("outcome"));
            assertEquals("ran", object(outcome.get("result")).get("executed"), "executed");
            assertEquals("graph:say-hello-world",
                object(object(outcome.get("result")).get("canonicalGraph")).get("graphId"), "graphId");
            assertEquals("DATABASE", object(outcome.get("evidence")).get("authoritySource"), "authoritySource");
        });

        suite.run("compile-only does not bind or admit the invocation input (U13b)", () -> {
            for (String input : List.of("{}", "{\"name\": \"Sidney\"}", "{\"nome\": \"Sidney\"}")) {
                Map<String, Object> result = compile(carrierHost, contract, true, json(input), declaredGraphSource(true));
                check(!CarrierHarness.Mechanics.later, "no later operation ran: " + input);
                assertJson(json(input), CarrierHarness.Mechanics.input, "the parsed value is threaded verbatim");
                Map<String, Object> compiled = object(object(result.get("outcome")).get("result"));
                assertEquals("execution-graph-captured.v1", compiled.get("observationType"), "observationType");
                assertEquals(CarrierHarness.Mechanics.CANONICAL_DIGEST, compiled.get("canonicalGraphDigest"), "digest");
            }
        });

        suite.run("execution without the stop still binds or refuses the input", () -> {
            Map<String, Object> result = compile(carrierHost, contract, false, json("{\"name\": \"Sidney\"}"), declaredGraphSource(true));
            check(CarrierHarness.Mechanics.later, "the later operation ran");
            assertJson(json("{\"contractId\": \"hello-world-request.v1\", \"payload\": {\"name\": \"Sidney\"}}"),
                CarrierHarness.Mechanics.input, "the declared mapping binds the input");
            assertEquals("ran", object(object(result.get("outcome")).get("result")).get("executed"), "executed");
            InvocationBoot.CapabilityInputError refused = expectThrows(InvocationBoot.CapabilityInputError.class,
                () -> compile(carrierHost, contract, false, json("{\"nome\": \"Sidney\"}"), declaredGraphSource(true)), "refused");
            check(refused.getMessage().startsWith("CAPABILITY_INPUT_JSON_REJECTED"), refused.getMessage());
        });

        suite.run("the vocabulary and the contract a delivery does not carry are read through the port", () -> {
            CarrierHarness.Mechanics.reset();
            CarrierHarness.DeclaredEstate estate = estate(declaredGraphSource(false));
            estate.vocabulary = CarrierHarness.compileOperations(true);
            estate.contract = contract;
            DeclaredReadPort.DeclaredReads reads = new DeclaredReadPort.DeclaredReads(estate, null);
            CommandDelivery delivery = CommandCarrier.delivery(carrierHost);
            assertJson(CliInvocationContract.contractDocument(contract), delivery.readCliInvocationContract(reads), "contract");
            assertJson(CarrierHarness.compileOperations(true), delivery.readCommandOperations(reads), "vocabulary");
            Map<String, Object> result = delivery.execute(CarrierHarness.compileEnvelope("say-hello-world", null),
                new CommandDelivery.Request(Conformance.root(), reads, null, null, null, null));
            assertEquals("terminated", result.get("disposition"), "disposition");
            List<Object> authorityIds = new java.util.ArrayList<>();
            for (Map<String, Object> request : estate.requests) {
                if ("provider-authority".equals(request.get("readId"))) authorityIds.add(object(request.get("input")).get("authorityId"));
            }
            assertJson(List.of(CliInvocationContract.AUTHORITY_ID, CommandCarrier.COMMAND_OPERATIONS_AUTHORITY_ID,
                    CommandCarrier.COMMAND_OPERATIONS_AUTHORITY_ID, CliInvocationContract.AUTHORITY_ID),
                authorityIds, "each declared read names its own authority");
        });

        suite.run("D11: a changed generation reads the vocabulary again", () -> {
            DeclarationCache cache = new DeclarationCache();
            CarrierHarness.DeclaredEstate estate = estate(declaredGraphSource(false));
            estate.vocabulary = CarrierHarness.compileOperations(true);
            List<Object> reads = new java.util.ArrayList<>();
            for (String pin : List.of("sha256:" + "2".repeat(64), "sha256:" + "2".repeat(64), "sha256:" + "3".repeat(64))) {
                Map<String, Object> generation = new LinkedHashMap<>();
                generation.put("declarationGeneration", "g1");
                generation.put("snapshotId", pin);
                DeclaredReadPort.DeclaredReads envelope = new DeclaredReadPort.DeclaredReads(estate, cache.begin(generation));
                CommandCarrier.readCommandOperations(envelope);
                reads.add(envelope.declarations().evidence().get("read"));
            }
            assertJson(List.of(1L, 0L, 1L), reads, "read once per generation and pin");
        });

        suite.run("cached and uncached boots are equal (SLO-5)", () -> {
            Map<String, Object> fixture = object(Conformance.json(
                "conformance/execution-graph/fixtures/graph-compilation-capability-shaped.sources.json"));
            Map<String, Object> sources = object(fixture.get("sources"));
            CarrierHarness.DeclaredEstate estate = new CarrierHarness.DeclaredEstate()
                .source(CarrierHarness.RUN_DECLARED_GRAPH, CarrierHarness.runDeclaredGraph(CarrierHarness.COMPILATION_PORT));
            estate.defaultGraphSource = sources;
            DeclarationCache cache = new DeclarationCache();
            Map<String, Object> generation = new LinkedHashMap<>();
            generation.put("declarationGeneration", "g1");
            generation.put("snapshotId", estate.identity.get("snapshotId"));
            Map<String, Object> envelope = CarrierHarness.compileEnvelope(CarrierHarness.capabilityId(sources), null);
            Map<String, Object> uncached = CarrierHarness.deliver(CommandCarrier.Host.NONE, estate,
                DeclarationCache.uncachedDeclarations(), envelope, CarrierHarness.compileOperations(true), contract);
            DeclarationCache.Envelope firstEnvelope = cache.begin(generation);
            Map<String, Object> first = CarrierHarness.deliver(CommandCarrier.Host.NONE, estate, firstEnvelope, envelope,
                CarrierHarness.compileOperations(true), contract);
            DeclarationCache.Envelope cachedEnvelope = cache.begin(object(copy(generation)));
            Map<String, Object> cached = CarrierHarness.deliver(CommandCarrier.Host.NONE, estate, cachedEnvelope, envelope,
                CarrierHarness.compileOperations(true), contract);
            Map<String, Object> firstEvidence = firstEnvelope.evidence();
            Map<String, Object> cachedEvidence = cachedEnvelope.evidence();
            assertEquals(Boolean.TRUE, cachedEvidence.get("generationReused"), "generationReused");
            assertEquals(0L, cachedEvidence.get("read"), "a warm envelope reads nothing");
            check(((Number) cachedEvidence.get("reused")).longValue() > 0, "a warm envelope reuses");
            check(((Number) firstEvidence.get("read")).longValue() > 0, "a cold envelope reads");
            assertJson(semantic(uncached), semantic(first), "first equals uncached");
            assertJson(semantic(uncached), semantic(cached), "cached equals uncached");
        });

        suite.run("the telemetry delivery serves the declared telemetry authority the entry filters with", () -> {
            CarrierHarness.Mechanics.reset();
            Map<String, Object> authority = json("""
                {"observationFields": ["observationType", "kind", "occurredAt"], "entryFields": ["status"],
                 "objectFields": {"display": ["entry"], "providerEvidence": []}}
                """);
            Map<String, Object> resolved = new LinkedHashMap<>();
            resolved.put("disposition", "completed");
            resolved.put("outcome", authority);
            resolved.put("cellTestimony", List.of());
            resolved.put("edgeTestimony", List.of());
            CarrierHarness.Mechanics.resolved = resolved;
            Map<String, Object> source = json("""
                {"executionAuthorities": [{"owningScenarioId": "read-observation-telemetry-authority",
                   "operations": [{"kind": "invoke-port", "portId": "compile"}]}],
                 "interfaceAuthority": {"portBindings": [
                   {"portId": "compile", "platformCapabilityId": "test-compile", "configuration": {}}]}}
                """);
            CarrierHarness.DeclaredEstate estate = estate(source);
            estate.defaultScenarioId = "read-observation-telemetry-authority";
            Map<String, Object> vocabulary = json("""
                {"operations": {"invoke": {"object": "capability", "subject": true, "execution": "invocation",
                   "subjectField": "capabilityId", "input": "optional", "inputType": true}},
                 "defaultView": "meaning", "defaultFormat": "text"}
                """);
            Map<String, Object> telemetry = CarrierHarness.deliver(carrierHost, estate, null,
                CliInvocationContract.telemetryEnvelope(CliInvocationContract.contractDocument(contract)), vocabulary, contract);
            assertJson(authority, CommandCarrier.telemetryAuthority(telemetry), "the declared telemetry authority");
            Map<String, Object> fact = new LinkedHashMap<>();
            fact.put("observationType", "delivery-phase");
            fact.put("kind", "phase");
            fact.put("secret", "never published");
            assertJson(Map.of("observationType", "delivery-phase", "kind", "phase"),
                KernelObservation.createObservationFilter(CommandCarrier.telemetryAuthority(telemetry)).apply(fact),
                "the filter the entry builds publishes only declared fields");
        });

        // The carrier paths python's suite reaches only against the live estate
        // (its requires_connection cases), driven here over the declared estate.

        suite.run("a declared reader operation serves its reader capability through the declared graph runner", () -> {
            CarrierHarness.Mechanics.reset();
            CarrierHarness.DeclaredEstate estate = estate(declaredGraphSource(false));
            Map<String, Object> result = CarrierHarness.deliver(carrierHost, estate, null, CarrierHarness.envelope("list",
                json("{\"object\": \"capability\", \"verb\": \"list\"}")), DECLARED_OPERATIONS, contract);
            Map<String, Object> outcome = object(result.get("outcome"));
            assertEquals("list-capabilities", outcome.get("capabilityId"), "the reader capability answers");
            assertEquals("ran", object(outcome.get("result")).get("executed"), "the reader ran through the runner");
            assertJson(Map.of(), CarrierHarness.Mechanics.input, "the reader input the row declares");
            List<Object> read = new java.util.ArrayList<>();
            for (Object identity : list(object(outcome.get("evidence")).get("authorities"))) read.add(object(identity).get("capabilityId"));
            assertJson(List.of("list-capabilities", "run-declared-graph"), read, "the authorities the reader read");
            IllegalStateException refused = expectThrows(IllegalStateException.class, () -> CarrierHarness.deliver(carrierHost,
                estate(declaredGraphSource(false)), null, CarrierHarness.envelope("circuit",
                    json("{\"object\": \"capability\", \"verb\": \"circuit\", \"subject\": \"say-hello-world\"}")),
                DECLARED_OPERATIONS, contract), "no subject field");
            assertEquals("CAPABILITY_READER_SUBJECT_FIELD_NOT_DECLARED:circuit", refused.getMessage(), "refusal");
        });

        suite.run("a named observation format serves its declared reader over the observation", () -> {
            CarrierHarness.Mechanics.reset();
            Map<String, Object> result = CarrierHarness.deliver(carrierHost, estate(declaredGraphSource(false)), null,
                CarrierHarness.envelope("observe", json("{\"object\": \"capability\", \"verb\": \"observe\","
                    + " \"subject\": \"say-hello-world\", \"input\": {}, \"format\": \"circuit\", \"observationAltitudes\": [\"scenario\"]}")),
                observing(), contract);
            Map<String, Object> outcome = object(result.get("outcome"));
            assertEquals("say-hello-world", outcome.get("capabilityId"), "the observed capability");
            assertEquals("ran", object(outcome.get("circuitView")).get("executed"), "the reader's answer is the circuit view");
            assertJson(json("{\"contractId\": \"conformance-circuit-request.v1\", \"payload\": {\"capabilityId\": \"say-hello-world\","
                + " \"cellTestimony\": [], \"edgeTestimony\": [], \"plannedCells\": []}}"), CarrierHarness.Mechanics.input,
                "the reader request is built from the observation's own plan and testimony");
            check(outcome.containsKey("overlay") && outcome.containsKey("story"), "the observation projection was materialized");
        });

        suite.run("the declared display projection builds the display document", () -> {
            CarrierHarness.Mechanics.reset();
            Map<String, Object> source = declaredGraphSource(false);
            object(source.get("interfaceAuthority")).put("interfaces", JsonDocuments.parse("""
                [{"kind": "cli", "configuration": {"display": {"transformationId": "display", "as": "json"}}}]
                """));
            source.put("semanticTransformations", JsonDocuments.parse("""
                [{"id": "display", "expression": {"op": "object", "fields": {
                   "subject": {"op": "path", "from": "selection", "path": "capabilityId"},
                   "reading": {"op": "path", "from": "reading"}}}}]
                """));
            Map<String, Object> result = CarrierHarness.deliver(carrierHost, estate(source), null,
                CarrierHarness.envelope("observe", json("{\"object\": \"capability\", \"verb\": \"observe\","
                    + " \"subject\": \"say-hello-world\", \"input\": {}, \"display\": true, \"observationAltitudes\": [\"scenario\"]}")),
                observing(), contract);
            assertJson(json("{\"document\": {\"subject\": \"say-hello-world\", \"reading\": \"default\"}, \"as\": \"json\"}"),
                object(result.get("outcome")).get("display"), "the declared display document");
        });

        suite.run("an observation altitude the interface does not declare is refused", () -> {
            CarrierHarness.Mechanics.reset();
            Map<String, Object> source = declaredGraphSource(false);
            object(source.get("interfaceAuthority")).put("interfaces", JsonDocuments.parse("""
                [{"kind": "cli", "configuration": {"readings": [{"reading": "story", "altitudes": ["scenario"]}]}}]
                """));
            IllegalStateException refused = expectThrows(IllegalStateException.class, () -> CarrierHarness.deliver(carrierHost,
                estate(source), null, CarrierHarness.envelope("observe", json("{\"object\": \"capability\", \"verb\": \"observe\","
                    + " \"subject\": \"say-hello-world\", \"input\": {}, \"observationAltitudes\": [\"mechanic\"]}")),
                observing(), contract), "altitude");
            assertEquals("CAPABILITY_OBSERVATION_ALTITUDE_NOT_OFFERED", refused.getMessage(), "refusal");
            check(!CarrierHarness.Mechanics.inputSeen, "refused before any port ran");
        });

        suite.run("the declared application resolver reads the projected application document through the port", () -> {
            CarrierHarness.DeclaredEstate estate = estate(declaredGraphSource(false));
            estate.override = request -> {
                if (!InvocationBoot.PROJECTED_APPLICATION_DOCUMENT_READ_ID.equals(request.get("readId"))) return null;
                Object reference = object(request.get("input")).get("ref");
                if ("absent".equals(reference)) return Map.of("recordsets", List.of(List.of()));
                String body = "scalar".equals(reference) ? "[1]" : "{\"applicationId\": \"app\"}";
                return Map.of("recordsets", List.of(List.of(Map.of("content_bytes",
                    java.util.Base64.getEncoder().encodeToString(body.getBytes(java.nio.charset.StandardCharsets.UTF_8))))));
            };
            InvocationBoot.DeclaredApplicationResolver resolver =
                InvocationBoot.declaredApplicationResolver(new DeclaredReadPort.DeclaredReads(estate, null));
            assertJson(json("{\"applicationId\": \"app\"}"), resolver.resolve("application", "sha256:" + "4".repeat(64)), "document");
            assertJson(json("{\"ref\": \"application\", \"digest\": \"sha256:" + "4".repeat(64) + "\"}"),
                estate.requests.get(0).get("input"), "the reference stays opaque");
            check(resolver.resolve("absent", "sha256:" + "4".repeat(64)) == null, "no row resolves nothing");
            IllegalStateException refused = expectThrows(IllegalStateException.class,
                () -> resolver.resolve("scalar", "sha256:" + "4".repeat(64)), "not an object");
            assertEquals("PROJECTED_APPLICATION_DOCUMENT_NOT_OBJECT", refused.getMessage(), "refusal");
        });
    }

    /** The python surface's vocabulary with the observation's execution class declared, as the estate's row declares it. */
    private static Map<String, Object> observing() {
        Map<String, Object> vocabulary = object(copy(DECLARED_OPERATIONS));
        object(object(vocabulary.get("operations")).get("observe")).put("execution", "invocation");
        object(object(vocabulary.get("operations")).get("circuit")).put("request",
            json("{\"build\": \"executed-testimony\", \"contractId\": \"conformance-circuit-request.v1\"}"));
        return vocabulary;
    }

    /** The python surface's declared graph source, its ports bound where a host binds them. */
    static Map<String, Object> declaredGraphSource(boolean inputContract) {
        Map<String, Object> source = json("""
            {"executionAuthorities": [{"owningScenarioId": "say-hello-world", "operations": [
               {"kind": "invoke-port", "portId": "compile"}, {"kind": "invoke-port", "portId": "execute"}]}],
             "interfaceAuthority": {"portBindings": [
               {"portId": "compile", "platformCapabilityId": "test-compile", "configuration": {}},
               {"portId": "execute", "platformCapabilityId": "test-execute", "configuration": {}}]}}
            """);
        if (!inputContract) return source;
        object(source.get("interfaceAuthority")).put("interfaces", JsonDocuments.parse("""
            [{"kind": "cli", "configuration": {"input": {"type": "text", "contract": "hello-world-request.v1", "path": "payload.name"}}}]
            """));
        Map<String, Object> schema = json("""
            {"$id": "https://schemas.example/hello-world-request.v1.schema.json",
             "type": "object", "required": ["contractId", "payload"], "additionalProperties": false,
             "properties": {
               "contractId": {"const": "hello-world-request.v1"},
               "payload": {"type": "object", "required": ["name"], "additionalProperties": false,
                           "properties": {"name": {"type": "string", "minLength": 1}}}}}
            """);
        Map<String, Object> declared = new LinkedHashMap<>();
        declared.put("schema", schema);
        declared.put("schemaId", schema.get("$id"));
        source.put("contractAuthorities", Map.of("contracts", Map.of(INPUT_CONTRACT, declared)));
        return source;
    }

    /** The python stub estate: one graph source answers every capability-authority read, under one identity. */
    static CarrierHarness.DeclaredEstate estate(Map<String, Object> graphSource) {
        CarrierHarness.DeclaredEstate estate = new CarrierHarness.DeclaredEstate();
        estate.defaultGraphSource = graphSource;
        estate.defaultScenarioId = "say-hello-world";
        return estate;
    }

    private static Map<String, Object> compile(
        CommandCarrier.Host host, Map<String, Object> contract, boolean stop, Object input, Map<String, Object> source
    ) throws Exception {
        CarrierHarness.Mechanics.reset();
        return CarrierHarness.deliver(host, estate(source), null,
            CarrierHarness.compileEnvelope("say-hello-world", input), CarrierHarness.compileOperations(stop), contract);
    }

    private static String refusal(String operation, Map<String, Object> request, Map<String, Object> operations,
        Map<String, Object> contract) {
        return expectThrows(CommandCarrier.DatabaseCommandRejected.class,
            () -> CommandCarrier.validateDatabaseCommand(CarrierHarness.envelope(operation, request), operations, contract),
            operation).code();
    }

    /** Everything the caller receives except the evidence, which differs by design. */
    static Object semantic(Map<String, Object> result) {
        Map<String, Object> stripped = object(copy(result));
        if (stripped.get("outcome") instanceof Map<?, ?> outcome) object(outcome).remove("evidence");
        return stripped;
    }

    static Map<String, Object> json(String text) {
        return object(JsonDocuments.parse(text));
    }

    static List<Object> list(Object value) {
        return array(value);
    }
}
