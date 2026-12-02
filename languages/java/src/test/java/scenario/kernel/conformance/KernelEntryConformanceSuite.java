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
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.KernelEntry;
import scenario.kernel.kernel.bootstrap.KernelObservation;
import scenario.kernel.kernel.bootstrap.ReleasedCredentials;
import scenario.kernel.kernel.bootstrap.RuntimeConfiguration;

/**
 * The Java physical entry's carrier contract: what no suite holds yet. The
 * grammar is conformance/suites/cli-carrier-arguments.v1.json, the option
 * surface and delivery-protocol refusals with their exits and streams
 * kernel-entry.v1, the configuration refusals runtime-configuration.v1 and the
 * display emitter's bytes the display-*.v1 suites. What remains: help over a
 * stub delivery, a configuration file rejected through the entry, the java
 * boot record's own members, the testimony sink, the observation wiring of a
 * one-shot delivery over a stub delivery, and the process's UTF-8 streams.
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
            // Its refusals are the conformance suite runtime-configuration.v1.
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
}
