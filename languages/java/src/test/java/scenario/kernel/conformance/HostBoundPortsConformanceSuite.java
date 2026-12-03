package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;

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

/**
 * The host-bound kernel ports (rules H1-H2 of
 * kernel/semantic-authority/execution/host-bound-kernel-ports.semantic-authority.json):
 * the trusted channel's material reaches the java kernel only through a provider
 * the host binds in its provider authority.
 */
public final class HostBoundPortsConformanceSuite {
    private HostBoundPortsConformanceSuite() {}

    private static final String HOST_MODULE =
        "package host.fixture;\n"
        + "import java.util.*;\n"
        + "public final class HostBoundFixture {\n"
        + "  public static int channelCalls;\n"
        + "  public static Object channelAnswer;\n"
        + "  public static Object lastConfiguration;\n"
        + "  public static Object channel(Object configuration, Object input, Object context) {\n"
        + "    channelCalls++; lastConfiguration = configuration; return channelAnswer;\n"
        + "  }\n"
        + "}\n";

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("HOST BOUND PORTS");
        register(suite);
        suite.finish();
    }

    private static Path authority(Path classes, String name, boolean channel) throws Exception {
        List<Object> ports = new ArrayList<>();
        if (channel) ports.add(port(classes, HostBoundPorts.TRUSTED_CHANNEL_PORT_ID, "channel", Map.of("channel", "declared")));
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
        Path both = authority(classes, "both", true);
        Path neither = authority(classes, "neither", false);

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
        suite.run("H1: the carrier host carries the provider authority and the trusted channel", () -> {
            var host = HostBoundPorts.host(sdaRoot, both);
            assertEquals(both, host.providerAuthorityPath(), "provider authority");
            check(host.trustedChannel() != null, "the port reaches the carrier");
        });
    }
}
