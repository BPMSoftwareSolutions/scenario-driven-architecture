package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.object;
import static scenario.kernel.conformance.Conformance.string;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.DeclaredReadPort;
import scenario.kernel.kernel.bootstrap.DeliveryTransport;

/**
 * The java kernel boots as a process: {@code java scenario.kernel.kernel.bootstrap.KernelEntry}
 * reads its runtime configuration, resolves the provider the host binds to the
 * declared-read port from the host's provider authority, and serves a delivery
 * whose every declared read (vocabulary, contract, execution delivery,
 * capability authority, generation) that provider answers (ADR-0020, D17). The
 * host provider here answers from a digest-pinned bundle named in its binding's
 * configuration, the host-authority shape ADR-0020 describes; it is host code,
 * compiled outside the kernel's class path.
 *
 * <p>The capability is the canonical-graph host-invariance fixture compiled
 * through the kernel's own compilation port: the one-shot and resident
 * deliveries must return the corpus's pinned canonical graph digest.
 */
public final class KernelBootConformanceSuite {
    private KernelBootConformanceSuite() {}

    private static final String HOST_INVARIANCE = "conformance/execution-graph/canonical-graph-host-invariance.v1.json";
    private static final String CAPABILITY = "host-locator-capability";

    private static final String BUNDLE_PROVIDER =
        "package host.fixture;\n"
        + "import java.nio.file.Path;\n"
        + "import java.util.*;\n"
        + "import scenario.kernel.adapters.JsonDocuments;\n"
        + "/** A host declared-read provider answering from a pinned bundle (ADR-0020). */\n"
        + "public final class BundleReadProvider {\n"
        + "  private static final Map<String, Map<String, Object>> BUNDLES = new HashMap<>();\n"
        + "  @SuppressWarnings(\"unchecked\")\n"
        + "  public static synchronized Object read(Object configuration, Object request, Object context) throws Exception {\n"
        + "    String file = String.valueOf(((Map<String, Object>) configuration).get(\"bundle\"));\n"
        + "    Map<String, Object> bundle = BUNDLES.get(file);\n"
        + "    if (bundle == null) { bundle = (Map<String, Object>) JsonDocuments.read(Path.of(file)); BUNDLES.put(file, bundle); }\n"
        + "    Map<String, Object> asked = (Map<String, Object>) request;\n"
        + "    Map<String, Object> input = asked.get(\"input\") instanceof Map ? (Map<String, Object>) asked.get(\"input\") : Map.of();\n"
        + "    for (Object raw : (List<Object>) bundle.get(\"reads\")) {\n"
        + "      Map<String, Object> read = (Map<String, Object>) raw;\n"
        + "      if (!read.get(\"readId\").equals(asked.get(\"readId\"))) continue;\n"
        + "      Map<String, Object> match = read.get(\"match\") instanceof Map ? (Map<String, Object>) read.get(\"match\") : Map.of();\n"
        + "      boolean matches = true;\n"
        + "      for (Map.Entry<String, Object> member : match.entrySet()) matches &= member.getValue().equals(input.get(member.getKey()));\n"
        + "      if (!matches) continue;\n"
        + "      Map<String, Object> result = new LinkedHashMap<>((Map<String, Object>) bundle.get(\"identity\"));\n"
        + "      result.put(\"recordsets\", read.get(\"recordsets\"));\n"
        + "      return result;\n"
        + "    }\n"
        + "    Map<String, Object> result = new LinkedHashMap<>((Map<String, Object>) bundle.get(\"identity\"));\n"
        + "    result.put(\"recordsets\", List.of(new ArrayList<>()));\n"
        + "    return result;\n"
        + "  }\n"
        + "}\n";

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("KERNEL BOOT");
        register(suite);
        suite.finish();
    }

    private record Process(int exit, String stdout, String stderr) {}

    public static void register(Conformance suite) throws Exception {
        Map<String, Object> corpus = Conformance.corpus(HOST_INVARIANCE, "canonical-graph-host-invariance.v1");
        Map<String, Object> fixture = object(Conformance.json(string(object(corpus.get("fixtureRefs")).get("hostLocator"))));
        String pinnedDigest = null;
        for (Object raw : array(corpus.get("vectors"))) {
            Map<String, Object> vector = object(raw);
            if ("declared-locator-one-digest".equals(vector.get("vectorId"))) {
                pinnedDigest = string(object(vector.get("outcome")).get("canonicalGraphDigest"));
            }
        }
        String expectedDigest = pinnedDigest;
        Path host = hostInstallation(object(fixture.get("sources")));

        suite.run("boot: a one-shot delivery reads everything through the host-bound port and compiles the pinned digest", () -> {
            Map<String, Object> envelope = CarrierHarness.compileEnvelope(CAPABILITY, null);
            Process run = kernel(host, JsonDocuments.compact(envelope) + "\n", "--stdin-envelope", "--config",
                host.resolve("runtime.json").toString());
            assertEquals(0, run.exit(), "exit (stderr: " + run.stderr() + ")");
            Map<String, Object> result = lastDocument(run.stdout());
            assertEquals(expectedDigest, object(object(result.get("outcome")).get("result")).get("canonicalGraphDigest"),
                "canonicalGraphDigest");
        });

        suite.run("boot: a resident process answers tagged envelopes with their ids", () -> {
            StringBuilder stdin = new StringBuilder();
            for (String id : List.of("e-1", "e-2", "e-3")) {
                Map<String, Object> envelope = CarrierHarness.compileEnvelope(CAPABILITY, null);
                envelope.put(DeliveryTransport.ENVELOPE_ID_MEMBER, id);
                stdin.append(JsonDocuments.compact(envelope)).append('\n');
            }
            Process run = kernel(host, stdin.toString(), "--resident-envelopes", "--config",
                host.resolve("runtime.json").toString());
            assertEquals(0, run.exit(), "exit (stderr: " + run.stderr() + ")");
            List<String> ids = new ArrayList<>();
            for (String line : run.stdout().split("\n")) {
                if (!line.startsWith("{")) continue;
                Map<String, Object> answer = object(JsonDocuments.parse(line));
                ids.add(String.valueOf(answer.get(DeliveryTransport.ENVELOPE_ID_MEMBER)));
                assertEquals(expectedDigest, object(object(answer.get("outcome")).get("result")).get("canonicalGraphDigest"),
                    "canonicalGraphDigest for " + answer.get(DeliveryTransport.ENVELOPE_ID_MEMBER));
            }
            ids.sort(String::compareTo);
            assertEquals(List.of("e-1", "e-2", "e-3"), ids, "one answer per tagged envelope");
        });

        suite.run("boot: with nothing bound the first declared read is refused, not served from a built-in source", () -> {
            Path bare = Files.createTempDirectory("sda-java-boot-unbound");
            Files.writeString(bare.resolve("runtime.json"), JsonDocuments.compact(Map.of(
                "configurationType", "sfx-database-memory-runtime.v1",
                "sdaRoot", Conformance.root().toString())), StandardCharsets.UTF_8);
            Map<String, Object> envelope = CarrierHarness.compileEnvelope(CAPABILITY, null);
            Process run = kernel(bare, JsonDocuments.compact(envelope) + "\n", "--stdin-envelope", "--config",
                bare.resolve("runtime.json").toString());
            check(run.exit() != 0, "an unbound kernel does not deliver");
            check((run.stdout() + run.stderr()).contains("DECLARED_READ_PORT_NOT_BOUND:"),
                "the refusal names the unbound port: " + run.stdout() + run.stderr());
        });
    }

    /** The host's installation: its provider module, its pinned bundle, its provider authority and runtime configuration. */
    static Path hostInstallation(Map<String, Object> sources) throws Exception {
        Path classes = HostModules.compile("host.fixture.BundleReadProvider", BUNDLE_PROVIDER);
        Path directory = classes.getParent();
        List<Object> reads = new ArrayList<>();
        reads.add(read("provider-authority", Map.of("authorityId", "sda-kernel-command-operations.v1"),
            List.of(List.of(retained(CarrierHarness.compileOperations(true))))));
        reads.add(read("provider-authority", Map.of("authorityId", "sda-kernel-cli-invocation-contract.v1"),
            List.of(List.of(retained(CarrierHarness.contract())))));
        Map<String, Object> declaration = new LinkedHashMap<>();
        declaration.put("configuration", JsonDocuments.compact(CarrierHarness.executionDelivery(CarrierHarness.RUN_DECLARED_GRAPH)));
        declaration.put("provider_id", "host-bundle");
        reads.add(read("execution-delivery", Map.of(),
            List.of(List.of(declaration), List.of(Map.of("default_target", "host-target")))));
        reads.add(read("capability-authority", Map.of("capabilityId", CarrierHarness.RUN_DECLARED_GRAPH),
            List.of(List.of(authorityRow(CarrierHarness.runDeclaredGraph(CarrierHarness.COMPILATION_PORT))))));
        reads.add(read("capability-authority", Map.of("capabilityId", CAPABILITY), List.of(List.of(authorityRow(sources)))));
        reads.add(read("reuse-generation", Map.of(),
            List.of(List.of(Map.of("reuse_key", "host-bundle", "declaration_generation", "bundle-1")))));
        Map<String, Object> bundle = new LinkedHashMap<>();
        bundle.put("identity", Map.of(
            "snapshotId", "host-bundle:1",
            "projectionDigest", "sha256:" + "b".repeat(64),
            "viewDefinitionDigest", "sha256:" + "c".repeat(64)));
        bundle.put("reads", reads);
        Path bundleFile = directory.resolve("host-authority.bundle.json");
        Files.writeString(bundleFile, JsonDocuments.compact(bundle), StandardCharsets.UTF_8);

        Map<String, Object> port = new LinkedHashMap<>();
        port.put("platformCapabilityId", DeclaredReadPort.DECLARED_READ_PORT_ID);
        port.put("kind", "direct");
        port.put("invocation", "configuration");
        port.put("providerModule", "host.fixture.BundleReadProvider");
        port.put("providerAssembly", classes.toString());
        port.put("providerExport", "read");
        port.put("configuration", Map.of("bundle", bundleFile.toString()));
        Map<String, Object> authority = new LinkedHashMap<>();
        authority.put("registryType", "host-provider-authority.v1");
        authority.put("eventPorts", List.of(port));
        Files.writeString(directory.resolve("host.providers.json"), JsonDocuments.compact(authority), StandardCharsets.UTF_8);
        Map<String, Object> runtime = new LinkedHashMap<>();
        runtime.put("configurationType", "sfx-database-memory-runtime.v1");
        runtime.put("sdaRoot", Conformance.root().toString());
        runtime.put("providerAuthorityPath", "host.providers.json");
        runtime.put("resident", Map.of("concurrentEnvelopes", 2));
        Files.writeString(directory.resolve("runtime.json"), JsonDocuments.compact(runtime), StandardCharsets.UTF_8);
        return directory;
    }

    private static Map<String, Object> read(String readId, Map<String, Object> match, List<Object> recordsets) {
        Map<String, Object> read = new LinkedHashMap<>();
        read.put("readId", readId);
        read.put("match", match);
        read.put("recordsets", recordsets);
        return read;
    }

    private static Map<String, Object> retained(Map<String, Object> document) {
        return Map.of("content_bytes", Map.of("base64",
            Base64.getEncoder().encodeToString(JsonDocuments.compact(document).getBytes(StandardCharsets.UTF_8))));
    }

    private static Map<String, Object> authorityRow(Map<String, Object> sources) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("scenario_id", CarrierHarness.rootScenarioId(sources));
        row.put("graph_source", JsonDocuments.compact(sources));
        return row;
    }

    private static Map<String, Object> lastDocument(String stdout) {
        String last = null;
        for (String line : stdout.split("\n")) if (line.startsWith("{")) last = line;
        check(last != null, "a result document on stdout: " + stdout);
        return object(JsonDocuments.parse(last));
    }

    /** Runs the kernel entry as its own process, from the host's directory. */
    private static Process kernel(Path workingDirectory, String stdin, String... argv) throws Exception {
        List<String> command = new ArrayList<>();
        command.add(Path.of(System.getProperty("java.home"), "bin", "java").toString());
        command.add("-cp");
        List<String> classPath = new ArrayList<>();
        for (String entry : System.getProperty("java.class.path").split(java.io.File.pathSeparator)) {
            classPath.add(Path.of(entry).toAbsolutePath().toString());
        }
        command.add(String.join(java.io.File.pathSeparator, classPath));
        command.add("scenario.kernel.kernel.bootstrap.KernelEntry");
        command.addAll(List.of(argv));
        java.lang.Process process = new ProcessBuilder(command).directory(workingDirectory.toFile()).start();
        try (OutputStream in = process.getOutputStream()) {
            in.write(stdin.getBytes(StandardCharsets.UTF_8));
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ByteArrayOutputStream err = new ByteArrayOutputStream();
        Thread drainOut = drain(process.getInputStream(), out);
        Thread drainErr = drain(process.getErrorStream(), err);
        check(process.waitFor(120, TimeUnit.SECONDS), "the kernel process finished");
        drainOut.join();
        drainErr.join();
        return new Process(process.exitValue(), out.toString(StandardCharsets.UTF_8), err.toString(StandardCharsets.UTF_8));
    }

    private static Thread drain(InputStream stream, ByteArrayOutputStream sink) {
        Thread thread = new Thread(() -> {
            try (stream) {
                stream.transferTo(sink);
            } catch (Exception ignored) {
                // The process's own exit is the outcome.
            }
        });
        thread.start();
        return thread;
    }
}
