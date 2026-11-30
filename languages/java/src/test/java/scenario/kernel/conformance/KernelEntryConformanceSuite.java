package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.object;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.function.UnaryOperator;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.DisplayOutput;
import scenario.kernel.kernel.bootstrap.KernelEntry;
import scenario.kernel.kernel.bootstrap.KernelObservation;
import scenario.kernel.kernel.bootstrap.ReleasedCredentials;
import scenario.kernel.kernel.bootstrap.RuntimeConfiguration;

/**
 * The Java physical entry's carrier contract (python
 * tests/conformance/test_kernel_bootstrap_entry.py): the grammar read from the
 * declared vocabulary and contract, the usage, protocol and configuration
 * refusals and their exits, the help surface, the observation wiring of a
 * one-shot delivery, the process's UTF-8 streams, and the declared display
 * emitter's bytes (python display_output.py's own bytes for the same inputs).
 *
 * <p>The python cases that run a capability against a live estate
 * ({@code @requires_connection}) need a host-bound declared-read provider that
 * serves the estate; they are not replayed here (docs/request-java-kernel-parity.md
 * section 2.3). The input-binding cases (U13) are the invocation boot's.
 */
public final class KernelEntryConformanceSuite {
    private KernelEntryConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("KERNEL ENTRY");
        register(suite);
        suite.finish();
    }

    // python _DECLARED_OPERATIONS
    private static Map<String, Object> declaredOperations() {
        Map<String, Object> invoke = new LinkedHashMap<>();
        invoke.put("object", "capability");
        invoke.put("subject", true);
        invoke.put("input", "required");
        invoke.put("inputType", true);
        invoke.put("display", true);
        Map<String, Object> observe = new LinkedHashMap<>(invoke);
        observe.put("observationAltitudes", true);
        observe.put("formats", true);
        Map<String, Object> operations = new LinkedHashMap<>();
        operations.put("invoke", invoke);
        operations.put("observe", observe);
        Map<String, Object> vocabulary = new LinkedHashMap<>();
        vocabulary.put("operations", operations);
        vocabulary.put("defaultView", "meaning");
        vocabulary.put("defaultFormat", "text");
        return vocabulary;
    }

    public static void register(Conformance suite) throws Exception {
        Map<String, Object> contract = EntryHarness.contract();

        suite.run("the carrier grammar matches the declared command vocabulary", () -> {
            KernelEntry.ParsedCarrier parsed = KernelEntry.parseCarrier(
                List.of("capability", "invoke", "say-hello-world", "--input", "{}", "--json"), declaredOperations(), contract);
            assertEquals("invoke", parsed.verb(), "verb");
            check(parsed.request() != null, "a request");
            assertEquals("capability", parsed.request().get("object"), "object");
            assertEquals("say-hello-world", parsed.request().get("subject"), "subject");
            assertEquals(Boolean.TRUE, parsed.values().get("json"), "--json");
            check(!parsed.request().containsKey("input"), "the input is the delivery's, not the grammar's");
        });

        suite.run("the carrier grammar admits observe altitudes and rejects misuse", () -> {
            KernelEntry.ParsedCarrier parsed = KernelEntry.parseCarrier(
                List.of("capability", "observe", "say-hello-world", "--input", "{}", "--trace"), declaredOperations(), contract);
            assertJson(contract.get("traceObservationAltitudes"), parsed.request().get("observationAltitudes"),
                "--trace selects the declared trace altitudes");
            KernelEntry.KernelCarrierError refused = Conformance.expectThrows(KernelEntry.KernelCarrierError.class,
                () -> KernelEntry.parseCarrier(List.of("capability", "invoke", "say-hello-world", "--trace"),
                    declaredOperations(), contract), "--trace on invoke");
            assertEquals("OPTION_NOT_APPLICABLE", refused.code(), "code");
            assertEquals(2, refused.exitCode(), "exit");
        });

        suite.run("usage failures exit two without a connection", () -> {
            KernelEntry entry = new KernelEntry();
            assertEquals(0, EntryHarness.run(entry, "", "--help").exit(), "--help");
            EntryHarness.Run unknown = EntryHarness.run(entry, "", "--not-an-option");
            assertEquals(2, unknown.exit(), "an unknown option");
            assertEquals("USAGE_ERROR: Unknown option --not-an-option.\n", unknown.stderr(), "the usage diagnostic");
            KernelEntry.KernelCarrierError missing = Conformance.expectThrows(KernelEntry.KernelCarrierError.class,
                () -> KernelEntry.parseCarrier(List.of("capability", "invoke"), declaredOperations(), contract), "no identity");
            assertEquals(2, missing.exitCode(), "no identity exits 2");
            KernelEntry.KernelCarrierError rejected = Conformance.expectThrows(KernelEntry.KernelCarrierError.class,
                () -> KernelEntry.parseCarrier(List.of("capability", "fly", "say-hello-world"), declaredOperations(), contract),
                "an undeclared verb");
            assertEquals("COMMAND_REJECTED", rejected.code(), "an undeclared verb is refused by its absence");
        });

        suite.run("the option surface refuses misuse before the vocabulary is read", () -> {
            EntryHarness.StubDelivery delivery = new EntryHarness.StubDelivery();
            KernelEntry entry = new KernelEntry(delivery, Map.of());
            EntryHarness.Run exclusive = EntryHarness.run(entry, "", "--stdin-envelope", "--resident-envelopes");
            assertEquals(2, exclusive.exit(), "mutually exclusive deliveries");
            assertEquals("USAGE_ERROR", exclusive.lines().get(0).get("errorCode"), "an envelope delivery's failure line");
            EntryHarness.Run operands = EntryHarness.run(entry, "", "--stdin-envelope", "capability");
            assertEquals(2, operands.exit(), "an envelope carries its command");
            EntryHarness.Run timeout = EntryHarness.run(entry, "", "--stdin-envelope", "--timeout", "0");
            assertEquals("INVALID_TIMEOUT", timeout.lines().get(0).get("errorCode"), "a timeout below one");
            EntryHarness.Run missingValue = EntryHarness.run(entry, "", "capability", "invoke", "--input");
            assertEquals("USAGE_ERROR: Option --input requires a value.\n", missingValue.stderr(), "a value option");
            assertEquals(0, delivery.vocabularyReads, "nothing was read");
        });

        suite.run("help writes the carrier surface from the declared vocabulary on standard output", () -> {
            EntryHarness.StubDelivery delivery = new EntryHarness.StubDelivery();
            EntryHarness.Run help = EntryHarness.run(new KernelEntry(delivery, Map.of()), "", "--help");
            assertEquals(0, help.exit(), "exit");
            assertEquals("", help.stderr(), "nothing on standard error");
            for (Map.Entry<String, Object> row : object(delivery.vocabulary.get("operations")).entrySet()) {
                Map<String, Object> spec = object(row.getValue());
                String line = "  <entry> " + spec.getOrDefault("object", row.getKey()) + " "
                    + spec.getOrDefault("verb", row.getKey())
                    + (Boolean.TRUE.equals(spec.get("subject")) ? " <identity>" : "")
                    + (Boolean.TRUE.equals(spec.get("query")) ? " <query>" : "") + " [options]\n";
                check(help.stdout().contains(line), "the declared row " + row.getKey() + " renders " + line.strip());
            }
            check(help.stdout().contains("  <entry> --resident-envelopes [--config FILE] [--timeout MS]\n"), "resident");
            check(KernelEntry.renderHelp(null).contains(
                "  (the declared operation vocabulary is not reachable; options below)\n"), "an unreachable estate");
        });

        suite.run("a closed envelope rejects an unknown delivery protocol", () -> {
            EntryHarness.Run run = EntryHarness.run(new KernelEntry(new EntryHarness.StubDelivery(), Map.of()),
                "{\"deliveryType\":\"not-the-protocol.v1\",\"operation\":\"invoke\",\"request\":{}}", "--stdin-envelope");
            assertEquals(2, run.exit(), "exit");
            Map<String, Object> failure = run.lines().get(0);
            assertEquals("failed", failure.get("disposition"), "disposition");
            assertEquals("DELIVERY_PROTOCOL_REJECTED", failure.get("errorCode"), "errorCode");
        });

        suite.run("a config rejection reports on standard error with json", () -> {
            Path config = Files.createTempFile("sda-java-boot", ".json");
            Files.writeString(config, "{\"configurationType\":\"not-the-runtime.v1\"}");
            EntryHarness.Run run = EntryHarness.run(new KernelEntry(new EntryHarness.StubDelivery(), Map.of()), "",
                "capability", "invoke", "say-hello-world", "--config", config.toString(), "--json");
            assertEquals(4, run.exit(), "exit");
            check(run.stderr().contains("RUNTIME_CONFIGURATION_REJECTED"), run.stderr());
            assertEquals("RUNTIME_CONFIGURATION_REJECTED",
                object(object(JsonDocuments.parse(run.stderr().strip())).get("error")).get("code"), "the json diagnostic");
        });

        suite.run("the runtime configuration keeps the Java kernel's own members", () -> {
            Path directory = Files.createTempDirectory("sda-java-runtime");
            Path config = directory.resolve("kernel-host.json");
            Files.writeString(config, """
                {"configurationType":"sfx-database-memory-runtime.v1","sdaRoot":"root","providerAuthorityPath":"host/provider.json",
                 "requestTimeoutMs":1200,"observation":{"queueEvents":7},"resident":{"concurrentEnvelopes":8},
                 "connectionCredentialReference":"DB_CONNECTION_STRING","queryRowLimit":5,"declaredChangeMode":"install"}""");
            RuntimeConfiguration.KernelBootConfiguration boot = RuntimeConfiguration.readRuntimeConfiguration(config);
            assertEquals(directory.resolve("root").toAbsolutePath().normalize(), boot.sdaRoot(), "a relative root");
            assertEquals(directory.resolve("host/provider.json").toAbsolutePath().normalize(), boot.providerAuthorityPath(),
                "a relative provider authority");
            assertEquals(1200, boot.requestTimeoutMs(), "the request bound");
            assertEquals(7L, boot.observation().queueEvents(), "the observation bounds");
            assertEquals(8, boot.resident().concurrentEnvelopes(), "the resident bound");
            RuntimeConfiguration.KernelBootConfiguration defaults = RuntimeConfiguration.readKernelBootConfiguration();
            check(Files.isDirectory(defaults.sdaRoot().resolve("kernel")), "the kernel's own root");
            assertEquals(null, defaults.observation(), "absent bounds keep the declared defaults");
            for (String refused : List.of(
                "{\"configurationType\":\"sfx-database-memory-runtime.v1\",\"connectionEnvironmentVariable\":\"DB\"}",
                "{\"configurationType\":\"sfx-database-memory-runtime.v1\",\"resident\":{\"concurrentEnvelopes\":65}}",
                "{\"configurationType\":\"sfx-database-memory-runtime.v1\",\"observation\":{\"queue\":1}}",
                "{\"configurationType\":\"sfx-database-memory-runtime.v1\",\"requestTimeoutMs\":\"1200\"}",
                "[]")) {
                Files.writeString(config, refused);
                IllegalArgumentException rejected = Conformance.expectThrows(IllegalArgumentException.class,
                    () -> RuntimeConfiguration.readRuntimeConfiguration(config), refused);
                assertEquals("RUNTIME_CONFIGURATION_REJECTED", rejected.getMessage(), refused);
            }
        });

        suite.run("the observation filter keeps only declared telemetry members", () -> {
            Map<String, Object> authority = new LinkedHashMap<>();
            authority.put("observationFields", List.of("observationType", "cellId", "durationMilliseconds"));
            authority.put("entryFields", List.of("status", "text"));
            authority.put("objectFields", Map.of("display", List.of("entry"),
                "providerEvidence", List.of("reachedStage", "exchangeCount")));
            UnaryOperator<Map<String, Object>> filter = KernelObservation.createObservationFilter(authority);
            Map<String, Object> filtered = filter.apply(object(JsonDocuments.parse("""
                {"observationType":"cell-execution-testimony.v1","cellId":"cell:test","durationMilliseconds":0.5,
                 "inputDigest":"sha256:secret","display":{"entry":{"status":"completed","text":"cell:test","admission":"admitted"}},
                 "providerEvidence":{"reachedStage":"response-complete","secret":"credential"}}""")));
            assertJson(JsonDocuments.parse("""
                {"observationType":"cell-execution-testimony.v1","cellId":"cell:test","durationMilliseconds":0.5,
                 "display":{"entry":{"status":"completed","text":"cell:test"}},
                 "providerEvidence":{"reachedStage":"response-complete"}}"""), filtered, "filtered");
            check(!JsonDocuments.compact(filtered).contains("secret"), "no undeclared member leaves");
        });

        suite.run("the testimony sink admits only selected altitudes and declared edges", () -> {
            List<Map<String, Object>> observed = new ArrayList<>();
            var sink = KernelObservation.createTestimonySink(Set.of("scenario"),
                Map.of("cell:scenario", "scenario", "cell:mechanic", "mechanic"), () -> false, observed::add);
            sink.accept(new LinkedHashMap<>(Map.of("testimonyType", "cell-execution-testimony.v1",
                "cellId", "cell:mechanic", "cellAltitude", "mechanic")));
            sink.accept(new LinkedHashMap<>(Map.of("testimonyType", "cell-execution-testimony.v1",
                "cellId", "cell:scenario", "cellAltitude", "scenario")));
            sink.accept(new LinkedHashMap<>(Map.of("testimonyType", "edge-execution-testimony.v1", "edgeId", "edge:mechanic",
                "destinationCellId", "cell:mechanic", "admissionDisposition", "admitted")));
            sink.accept(new LinkedHashMap<>(Map.of("testimonyType", "edge-execution-testimony.v1", "edgeId", "edge:scenario",
                "destinationCellId", "cell:scenario", "admissionDisposition", "admitted")));
            List<Object> ids = new ArrayList<>();
            for (Map<String, Object> entry : observed) ids.add(entry.containsKey("cellId") ? entry.get("cellId") : entry.get("edgeId"));
            assertJson(List.of("cell:scenario", "edge:scenario"), ids, "admitted testimony");
            for (Map<String, Object> entry : observed) check(entry.get("observedAt") != null, "emission time");
        });

        for (String verb : List.of("observe", "unknown-operation")) {
            int expected = "observe".equals(verb) ? 0 : 2;
            suite.run("machine presentation without capture emits no timing: " + verb, () -> {
                EntryHarness.StubDelivery delivery = new EntryHarness.StubDelivery();
                delivery.vocabulary = declaredOperations();
                delivery.execution = (envelope, request) -> EntryHarness.terminated(Map.of("result",
                    Map.of("outcome", Map.of("payload", Map.of("message", "Hello, World!")))));
                EntryHarness.Run run = EntryHarness.run(new KernelEntry(delivery, Map.of()), "",
                    "capability", verb, "say-hello-world", "--input", "{}", "--json", "--trace");
                assertEquals(expected, run.exit(), run.stderr());
                check(run.timings().isEmpty(), "no SFX_TIMING line without capture");
                if (expected == 0) {
                    Map<String, Object> value = object(JsonDocuments.parse(run.stdout()));
                    assertEquals("Hello, World!", object(object(object(value.get("result")).get("outcome")).get("payload"))
                        .get("message"), "the delivered outcome, as delivered");
                    Map<String, Object> request = object(delivery.executed.get(0).get("request"));
                    assertEquals(Boolean.TRUE, request.get("display"), "an observation asks for its display");
                    assertJson(contract.get("traceObservationAltitudes"), request.get("observationAltitudes"), "altitudes");
                    assertEquals("{}", request.get("input"), "a literal input stays text");
                } else {
                    check(run.stderr().contains("COMMAND_REJECTED"), run.stderr());
                    check(delivery.executed.isEmpty(), "a refused grammar executes nothing");
                }
            });
            suite.run("the grammar is read once inside the delivery and a denial runs nothing: " + verb, () -> {
                EntryHarness.StubDelivery delivery = new EntryHarness.StubDelivery();
                delivery.vocabulary = declaredOperations();
                delivery.execution = (envelope, request) -> EntryHarness.terminated(Map.of("result", Map.of()));
                EntryHarness.Run run = EntryHarness.run(new KernelEntry(delivery, EntryHarness.environment("SFX_TIMING_CAPTURE", "1")),
                    "", "capability", verb, "say-hello-world", "--input", "{}", "--json", "--trace");
                assertEquals(expected, run.exit(), run.stderr());
                List<Map<String, Object>> completed = new ArrayList<>();
                for (Map<String, Object> row : run.timings()) if (!"started".equals(row.get("status"))) completed.add(row);
                Map<String, Object> grammar = null;
                Map<String, Object> deliverySpan = null;
                int grammars = 0;
                for (Map<String, Object> row : completed) {
                    if ("command-vocabulary".equals(row.get("phase"))) {
                        grammars++;
                        grammar = row;
                    }
                    if ("command-delivery".equals(row.get("phase"))) deliverySpan = row;
                    check(!"executeDeclaredGraph".equals(row.get("phase")) || expected == 0, "a denial executes no graph");
                }
                assertEquals(1, grammars, "the grammar is read once");
                assertEquals(1, delivery.vocabularyReads, "one vocabulary read");
                check(deliverySpan != null && grammar != null, "spans " + completed);
                assertEquals(deliverySpan.get("spanId"), grammar.get("parentSpanId"), "the grammar is read inside the delivery");
            });
        }

        suite.run("a one-shot delivery's outcome carries the delivery's evidence", () -> {
            EntryHarness.StubDelivery delivery = new EntryHarness.StubDelivery();
            delivery.execution = (envelope, request) -> EntryHarness.terminated(Map.of("evidence", new LinkedHashMap<>()));
            EntryHarness.Run run = EntryHarness.run(new KernelEntry(delivery, Map.of()),
                "{\"deliveryType\":\"sfx-command-delivery.v1\",\"operation\":\"reveal\","
                    + "\"request\":{\"object\":\"capability\",\"verb\":\"reveal\",\"subject\":\"probe\"}}",
                "--stdin-envelope");
            assertEquals(0, run.exit(), run.stderr());
            Map<String, Object> evidence = object(object(run.lines().get(0).get("outcome")).get("evidence"));
            check(object(evidence.get("declarations")).containsKey("generationReused"), "the delivery's declarations");
            Map<String, Object> timings = object(evidence.get("timings"));
            assertEquals("milliseconds", timings.get("unit"), "timings");
            check(timings.containsKey("processSetup") && timings.containsKey("processTotal"), "process timings");
            assertJson(Map.of("childCalls", List.of()), evidence.get("process"), "no process isolation");
            check(!evidence.containsKey("readSession"), "no read session (KV-001)");
        });

        suite.run("observation credential redaction: the entry channel writes no released credential", () -> {
            String probe = "probe-" + UUID.randomUUID().toString().replace("-", "");
            ReleasedCredentials.PROCESS_CREDENTIALS.register(probe);
            EntryHarness.StubDelivery delivery = new EntryHarness.StubDelivery();
            delivery.execution = (envelope, request) -> {
                Map<String, Object> testimony = new LinkedHashMap<>();
                testimony.put("testimonyType", "cell-execution-testimony.v1");
                testimony.put("outcomeShape", Map.of("payload", Map.of("dataSource",
                    Map.of("connection", "Server=tcp:db;Password=" + probe + ";"))));
                request.onObservation().accept(testimony);
                return EntryHarness.terminated(Map.of());
            };
            EntryHarness.Run run = EntryHarness.run(new KernelEntry(delivery, Map.of()),
                "{\"deliveryType\":\"sfx-command-delivery.v1\",\"operation\":\"invoke\","
                    + "\"request\":{\"object\":\"capability\",\"verb\":\"invoke\",\"subject\":\"probe\"},"
                    + "\"observation\":{\"sample\":true}}",
                "--stdin-envelope");
            check(!run.stderr().contains(probe), "the probe never reaches the channel");
            check(!run.stderr().contains(Base64.getEncoder().encodeToString(probe.getBytes(StandardCharsets.UTF_8))),
                "nor its base64 form");
            Map<String, Object> testimony = null;
            for (Map<String, Object> record : run.observations()) {
                if ("cell-execution-testimony.v1".equals(record.get("testimonyType"))) testimony = record;
            }
            check(testimony != null, "the testimony reached the channel");
            assertJson(ReleasedCredentials.MARKER, object(object(object(testimony.get("outcomeShape")).get("payload"))
                .get("dataSource")).get("connection"), "the credential is the marker");
        });

        suite.run("the physical entry writes UTF-8 even with legacy redirected streams", () -> {
            Process stdout = probe("--stdin-envelope", "--\\u2713\\u96ea");
            assertEquals(2, stdout.exitValue(), "an envelope delivery's usage refusal");
            check(text(stdout.getInputStream()).contains("Unknown option --✓雪."), "UTF-8 on standard output");
            Process stderr = probe("--\\u2717\\u96ea");
            assertEquals(2, stderr.exitValue(), "a direct command's usage refusal");
            assertEquals("USAGE_ERROR: Unknown option --✗雪.", text(stderr.getErrorStream()).strip(),
                "UTF-8 on standard error");
        });

        registerDisplay(suite);
    }

    // The probe spawns the real process main with legacy stream encodings; its
    // non-ASCII arguments travel escaped so the host's argument encoding plays no part.
    private static Process probe(String... arguments) throws Exception {
        List<String> command = new ArrayList<>(List.of(
            Path.of(System.getProperty("java.home"), "bin", "java").toString(),
            "-Dfile.encoding=Cp1252", "-Dsun.stdout.encoding=Cp1252", "-Dsun.stderr.encoding=Cp1252",
            "-cp", System.getProperty("java.class.path"), KernelEntryProbe.class.getName()));
        command.addAll(List.of(arguments));
        Process process = new ProcessBuilder(command).redirectInput(ProcessBuilder.Redirect.PIPE).start();
        process.getOutputStream().close();
        byte[] out = process.getInputStream().readAllBytes();
        byte[] err = process.getErrorStream().readAllBytes();
        check(process.waitFor(60, TimeUnit.SECONDS), "the probe exits");
        return new FinishedProcess(process, out, err);
    }

    private static String text(InputStream stream) throws Exception {
        return new String(stream.readAllBytes(), StandardCharsets.UTF_8);
    }

    /** A finished process whose streams were read whole. */
    private static final class FinishedProcess extends Process {
        private final Process process;
        private final byte[] out;
        private final byte[] err;

        private FinishedProcess(Process process, byte[] out, byte[] err) {
            this.process = process;
            this.out = out;
            this.err = err;
        }

        @Override
        public java.io.OutputStream getOutputStream() {
            return new ByteArrayOutputStream();
        }

        @Override
        public InputStream getInputStream() {
            return new java.io.ByteArrayInputStream(out);
        }

        @Override
        public InputStream getErrorStream() {
            return new java.io.ByteArrayInputStream(err);
        }

        @Override
        public int waitFor() throws InterruptedException {
            return process.waitFor();
        }

        @Override
        public int exitValue() {
            return process.exitValue();
        }

        @Override
        public void destroy() {
            process.destroy();
        }
    }

    // ------------------------------------------------------------------ display

    // The expected bytes are python display_output.py's own output for the same
    // inputs (emit_document, emit_display, observation_line, StreamClock, scale).
    private static final String PYTHON_DOCUMENT_TEXT = "Capability résumé\n-----------------\n"
        + "Scenario say-hello-world  (declared)\nCount 3\nLane\n  ✓ cell:a  (first) admitted  12 ms\n  × cell:b\n"
        + "  cell:c\nTree\n✓ root\n  – child\n    leaf\n✓ one\ntwo  (n)\nNothing declared.\n{\n"
        + "  \"message\": \"Hello, World!\",\n  \"nested\": [\n    1,\n    {\n      \"a\": null\n    }\n  ],\n"
        + "  \"empty\": {},\n  \"list\": []\n}\nplaintext\n12.5\n{\n  \"k\": \"v\"\n}\ntab\tkept[0m\n";

    private static final List<String> PYTHON_OBSERVATION_LINES = List.of(
        "  ✓ 09:15:42.123 cell:greet  (n)  3 ms",
        "  · 09:15:42.135 sda.format a/b 12.5 ms (+12.0 ms)",
        "  ✓ 09:15:43.635 scenario say-hello-world 1.50 s (+1.50 s)",
        "  ↳ edge:1 admitted 7 ms",
        "  ✓ scenario child",
        "  · cell:m",
        "  . 09:15:44.000 phase-observation.v1 readAuthority completed (+365.0 ms)",
        "  . x.v1 step-1");

    private static void registerDisplay(Conformance suite) {
        suite.run("the declared display document emits python's bytes in text and markdown", () -> {
            Object document = JsonDocuments.parse("""
                {"documentType":"sfx-display-document.v1","blocks":[
                 {"type":"heading","text":"Capability r\\u00e9sum\\u00e9"},
                 {"type":"field","label":"Scenario","value":"say-hello-world","note":"declared"},
                 {"type":"field","label":"Count","value":3},
                 {"type":"lane","label":"Lane","entries":[
                  {"status":"completed","text":"cell:a","note":"first","admission":"admitted","timing":"12 ms"},
                  {"status":"failed","text":"cell:b"},{"status":"other","text":"cell:c"},"not-an-entry"]},
                 {"type":"tree","label":"Tree","entries":[{"status":"completed","text":"root","children":[
                  {"status":"unobserved","text":"child","children":[{"text":"leaf"}]}]}]},
                 {"type":"list","items":[{"status":"completed","text":"one"},{"text":"two","note":"n"}]},
                 {"type":"list","items":[],"emptyText":"Nothing declared."},
                 {"type":"display","as":"json","value":{"message":"Hello, World!","nested":[1,{"a":null}],"empty":{},"list":[]}},
                 {"type":"display","value":"plain\\u0007text"},
                 {"type":"display","value":12.5},
                 {"type":"display","value":{"k":"v"}},
                 {"type":"line","text":"tab\\tkept\\u001b[0m"},
                 {"type":"blank"},
                 {"type":"unknown-block","text":"skipped"},
                 "not-a-block"]}""");
            assertEquals(PYTHON_DOCUMENT_TEXT, DisplayOutput.emitDocument(document, null), "text");
            String markdown = PYTHON_DOCUMENT_TEXT.replace("Capability résumé\n-----------------\n",
                "## Capability résumé\n");
            assertEquals(markdown, DisplayOutput.emitDocument(document, "markdown"), "markdown");
        });

        suite.run("a declared selection, a narrative and an undeclared display emit as python's", () -> {
            assertEquals("{\n  \"deep\": true,\n  \"n\": 2\n}", DisplayOutput.emitDisplay(JsonDocuments.parse(
                "{\"result\":{\"a\":{\"b\":[\"x\",{\"deep\":true,\"n\":2}]}},\"display\":{\"select\":\"a.b.1\",\"as\":\"json\"}}"),
                null), "a json selection");
            assertEquals("y", DisplayOutput.emitDisplay(JsonDocuments.parse(
                "{\"result\":{\"a\":{\"b\":[\"x\",\"y\"]}},\"display\":{\"select\":\"a.b.1\"}}"), null), "a scalar selection");
            assertEquals("", DisplayOutput.emitDisplay(JsonDocuments.parse(
                "{\"result\":{\"a\":{}},\"display\":{\"select\":\"a.b.9\"}}"), null), "a missing selection");
            assertEquals("first\nsecond", DisplayOutput.emitDisplay(JsonDocuments.parse(
                "{\"narrative\":[\"first\",\"sec\\u0007ond\"]}"), null), "a narrative");
            DisplayOutput.DisplayDocumentNotDeclared undeclared = Conformance.expectThrows(
                DisplayOutput.DisplayDocumentNotDeclared.class,
                () -> DisplayOutput.emitDisplay(JsonDocuments.parse("{\"narrative\":[\"x\",1]}"), null), "undeclared");
            assertEquals("DISPLAY_DOCUMENT_NOT_DECLARED: The capability declares no display document for human output; "
                + "use --json for the canonical result.", undeclared.getMessage(), "undeclared");
            assertEquals("DISPLAY_DOCUMENT_NOT_DECLARED", KernelEntry.errorCode(undeclared), "its code");
            DisplayOutput.DisplayDocumentNotDeclared malformed = Conformance.expectThrows(
                DisplayOutput.DisplayDocumentNotDeclared.class,
                () -> DisplayOutput.emitDocument(JsonDocuments.parse("{\"blocks\":\"no\"}"), null), "malformed");
            assertEquals("DISPLAY_DOCUMENT_MALFORMED: The declared display document carries no blocks.",
                malformed.getMessage(), "malformed");
        });

        suite.run("streamed observation lines and the stream clock emit as python's", () -> {
            List<Object> events = array(JsonDocuments.parse("""
                [{"observedAt":"2026-11-30T09:15:42.123Z","display":{"entry":{"status":"completed","text":"cell:greet","note":"n","timing":"3 ms"}}},
                 {"observedAt":"2026-11-30T09:15:42.135Z","semanticRole":"MECHANIC","mechanicId":"sda.format","mechanicPath":"a/b","durationMilliseconds":12.5},
                 {"observedAt":"2026-11-30T09:15:43.635Z","semanticRole":"SCENARIO_OUTCOME","scenarioId":"say-hello-world","durationMilliseconds":1500},
                 {"semanticRole":"SCENARIO","edgeId":"edge:1","admissionDisposition":"admitted","durationMilliseconds":7},
                 {"semanticRole":"SCENARIO","responsibilityKind":"invoke-scenario","childScenarioId":"child"},
                 {"semanticRole":"MECHANIC","cellId":"cell:m"},
                 {"observedAt":"2026-11-30T09:15:44.000Z","observationType":"phase-observation.v1","phase":"readAuthority","status":"completed"},
                 {"observationType":"x.v1","stepId":"step-1"}]"""));
            DisplayOutput.StreamClock clock = new DisplayOutput.StreamClock();
            List<String> lines = new ArrayList<>();
            for (Object event : events) lines.add(DisplayOutput.observationLine(object(event), clock.gap(object(event))));
            assertJson(PYTHON_OBSERVATION_LINES, lines, "observation lines");
            assertEquals("1.88 s", clock.total(), "the stream total");
            DisplayOutput.StreamClock numeric = new DisplayOutput.StreamClock();
            List<String> gaps = new ArrayList<>();
            gaps.add(numeric.gap(Map.of("observedAt", 1000.0)));
            gaps.add(numeric.gap(Map.of("observedAt", 1012.5)));
            gaps.add(numeric.gap(Map.of("completedAt", 3512.5)));
            gaps.add(numeric.gap(Map.of("startedAt", 3500L)));
            assertJson(List.of("", "(+12.5 ms)", "(+2.50 s)", "(-12.5 ms)"), gaps, "numeric gaps");
            assertEquals("2.50 s", numeric.total(), "numeric total");
            assertJson(List.of("999.5 ms", "1.00 s", "1.23 s", "125.005 ms", "(-2.50 s)", "", "4 ms"), List.of(
                DisplayOutput.scale(999.5), DisplayOutput.scale(1000), DisplayOutput.scale(1234.5678),
                DisplayOutput.scale(0.125 * 1000 + 0.005), DisplayOutput.formatGap(-2500.0), DisplayOutput.duration("x"),
                DisplayOutput.duration(4L)), "scales");
        });
    }
}
