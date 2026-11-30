package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.expectThrows;
import static scenario.kernel.conformance.Conformance.object;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.adapters.ProviderModules;
import scenario.kernel.kernel.bootstrap.HostBoundPorts;
import scenario.kernel.kernel.bootstrap.ReleasedCredentials;
import scenario.kernel.platform.SemanticExecutionGraphDeclaredChangeProvider;

/**
 * The host-bound kernel ports (rules H1-H4 of
 * kernel/semantic-authority/execution/host-bound-kernel-ports.semantic-authority.json):
 * the trusted channel's material and the declared-change runner reach the java
 * kernel only through providers the host binds in its provider authority.
 */
public final class HostBoundPortsConformanceSuite {
    private HostBoundPortsConformanceSuite() {}

    private static final String HOST_MODULE =
        "package host.fixture;\n"
        + "import java.util.*;\n"
        + "public final class HostBoundFixture {\n"
        + "  public static int channelCalls;\n"
        + "  public static Object channelAnswer;\n"
        + "  public static final List<Object> changes = new ArrayList<>();\n"
        + "  public static Object lastConfiguration;\n"
        + "  public static Object channel(Object configuration, Object input, Object context) {\n"
        + "    channelCalls++; lastConfiguration = configuration; return channelAnswer;\n"
        + "  }\n"
        + "  public static Object run(Object configuration, Object change, Object context) {\n"
        + "    changes.add(change); lastConfiguration = configuration;\n"
        + "    if (change instanceof Map && \"fail\".equals(((Map<?, ?>) change).get(\"kind\"))) {\n"
        + "      throw new IllegalStateException(\"HOST_TRANSACTION_FAILED\");\n"
        + "    }\n"
        + "    Map<String, Object> receipt = new LinkedHashMap<>();\n"
        + "    receipt.put(\"disposition\", \"COMMITTED\"); receipt.put(\"change\", change);\n"
        + "    return receipt;\n"
        + "  }\n"
        + "}\n";

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("HOST BOUND PORTS");
        register(suite);
        suite.finish();
    }

    private static Path authority(Path classes, String name, boolean channel, boolean runner) throws Exception {
        List<Object> ports = new ArrayList<>();
        if (channel) ports.add(port(classes, HostBoundPorts.TRUSTED_CHANNEL_PORT_ID, "channel", Map.of("channel", "declared")));
        if (runner) ports.add(port(classes, HostBoundPorts.DECLARED_CHANGE_RUNNER_PORT_ID, "run", null));
        Map<String, Object> authority = new LinkedHashMap<>();
        authority.put("registryType", "host-provider-authority.v1");
        authority.put("eventPorts", ports);
        Path file = classes.getParent().resolve(name + ".providers.json");
        Files.writeString(file, JsonDocuments.canonicalize(authority), StandardCharsets.UTF_8);
        return file;
    }

    private static Map<String, Object> port(Path classes, String portId, String export, Map<String, Object> configuration) {
        Map<String, Object> port = new LinkedHashMap<>();
        port.put("platformCapabilityId", portId);
        port.put("kind", "direct");
        port.put("invocation", "configuration");
        port.put("providerModule", "host.fixture.HostBoundFixture");
        port.put("providerAssembly", classes.toString());
        port.put("providerExport", export);
        if (configuration != null) port.put("configuration", configuration);
        return port;
    }

    public static void register(Conformance suite) throws Exception {
        Path sdaRoot = Conformance.root();
        Path classes = HostModules.compile("host.fixture.HostBoundFixture", HOST_MODULE);
        Class<?> fixture = Class.forName("host.fixture.HostBoundFixture", true, ProviderModules.assembly(classes.toString(), null));
        Path both = authority(classes, "both", true, true);
        Path neither = authority(classes, "neither", false, false);

        suite.run("H2: a bound trusted channel answers its material through the generic resolver", () -> {
            fixture.getField("channelAnswer").set(null, Map.of("channelKey", "host-channel-key-0001", "keyId", "k1"));
            Map<String, Object> material = HostBoundPorts.trustedChannel(sdaRoot, both).get();
            assertJson(Map.of("channelKey", "host-channel-key-0001", "keyId", "k1"), material, "material");
            assertJson(Map.of("channel", "declared"), fixture.getField("lastConfiguration").get(null), "declared configuration");
        });

        suite.run("H2: the channel key is a released credential before anything observes it", () -> {
            fixture.getField("channelAnswer").set(null, Map.of("channelKey", "host-channel-key-0002"));
            HostBoundPorts.trustedChannel(sdaRoot, both).get();
            Object redacted = ReleasedCredentials.PROCESS_CREDENTIALS.redact(Map.of("note", "host-channel-key-0002"));
            check(!JsonDocuments.canonicalize(redacted).contains("host-channel-key-0002"), "the key is redacted");
        });

        suite.run("H2: an answer without a channel key supplies no material", () -> {
            fixture.getField("channelAnswer").set(null, Map.of("keyId", "k1"));
            check(HostBoundPorts.trustedChannel(sdaRoot, both).get() == null, "no key, no material");
        });

        suite.run("H2: nothing bound supplies no material and invokes nothing", () -> {
            int before = (int) fixture.getField("channelCalls").get(null);
            check(HostBoundPorts.trustedChannel(sdaRoot, neither).get() == null, "unbound, no material");
            assertEquals(before, fixture.getField("channelCalls").get(null), "no invocation");
        });

        suite.run("H3: a bound runner executes the declared change and answers its receipt", () -> {
            SemanticExecutionGraphDeclaredChangeProvider.DeclaredChangeExecutor runner =
                HostBoundPorts.declaredChangeRunner(sdaRoot, both);
            check(runner != null, "a runner is bound");
            Object receipt = runner.execute(Map.of("kind", "declare", "payload", Map.of("a", 1)));
            assertEquals("COMMITTED", object(receipt).get("disposition"), "receipt");
            assertJson(Map.of("kind", "declare", "payload", Map.of("a", 1)), object(receipt).get("change"), "change");
        });

        suite.run("H3: nothing bound supplies no runner", () ->
            check(HostBoundPorts.declaredChangeRunner(sdaRoot, neither) == null, "unbound, no runner"));

        suite.run("H4: a runner failure fails the operation as itself", () -> {
            IllegalStateException failure = expectThrows(IllegalStateException.class,
                () -> HostBoundPorts.declaredChangeRunner(sdaRoot, both).execute(Map.of("kind", "fail")), "runner failure");
            assertEquals("HOST_TRANSACTION_FAILED", failure.getMessage(), "failure");
        });

        suite.run("H1: the carrier host carries the provider authority and both ports", () -> {
            var host = HostBoundPorts.host(sdaRoot, both);
            assertEquals(both, host.providerAuthorityPath(), "provider authority");
            check(host.trustedChannel() != null && host.executeDeclaredChange() != null, "both ports reach the carrier");
            var bare = HostBoundPorts.host(sdaRoot, neither);
            check(bare.executeDeclaredChange() == null, "an unbound runner stays absent");
        });

        suite.run("the authority declares both ports and names java a producer", () -> {
            Map<String, Object> authority = object(Conformance.json(
                "kernel/semantic-authority/execution/host-bound-kernel-ports.semantic-authority.json"));
            Map<String, Object> appliesTo = object(authority.get("appliesTo"));
            assertJson(List.of(HostBoundPorts.TRUSTED_CHANNEL_PORT_ID, HostBoundPorts.DECLARED_CHANGE_RUNNER_PORT_ID),
                appliesTo.get("ports"), "ports");
            check(Conformance.array(appliesTo.get("producers")).contains("java"), "java produces");
        });
    }
}
