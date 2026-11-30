package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.expectThrows;
import static scenario.kernel.conformance.Conformance.object;
import static scenario.kernel.conformance.Conformance.root;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.MechanicRegistry;
import scenario.kernel.kernel.bootstrap.ReleasedCredentials;
import scenario.kernel.platform.ExecutionPatternResolvers;
import scenario.kernel.platform.SemanticExecutionGraphScheduler;

/**
 * The Java mechanic registry and the host provider authority that overlays it
 * (python tests/conformance/test_mechanic_registry_provider_authority.py, csharp
 * DeclaredProviderResolutionTests.cs registry cases). The built-in registry is a
 * default catalog: a host adds a provider without an SDA change, a duplicate
 * identity is a conflict, and every built-in entry resolves to a public Java
 * declaration through the generic resolver.
 */
public final class MechanicRegistryConformanceSuite {
    private MechanicRegistryConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("MECHANIC REGISTRY");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        Path sdaRoot = root();
        Map<String, Object> builtIn = MechanicRegistry.read(sdaRoot, null);

        suite.run("every built-in registry entry resolves to a public java export", () -> {
            List<String> unresolved = MechanicRegistry.unresolvedEntries(builtIn, sdaRoot);
            check(unresolved.isEmpty(), "unresolved registry entries: " + unresolved);
        });

        suite.run("every declared execution pattern resolves to the resolver of its pattern type", () -> {
            List<?> patterns = (List<?>) builtIn.get("executionPatterns");
            assertEquals(ExecutionPatternResolvers.EXECUTION_PATTERN_RESOLVERS.size(), patterns.size(), "pattern count");
            for (Object raw : patterns) {
                Map<String, Object> entry = object(raw);
                check(ExecutionPatternResolvers.resolversByType().containsKey(entry.get("patternType")),
                    "no resolver for " + entry.get("patternType"));
            }
        });

        suite.run("a host provider authority adds a scheduler provider", () -> {
            Path authority = hostAuthority("host-test-provider.v1");
            Map<String, SemanticExecutionGraphScheduler.Provider> providers = MechanicRegistry.resolveSchedulerProviders(
                MechanicRegistry.read(sdaRoot, authority), Map.of(), sdaRoot);
            check(providers.containsKey("host-test-provider.v1"), "host provider resolved");
            check(providers.containsKey("sda-platform-effect-graph-provider.v1"), "built-in provider still resolved");
            assertJson(Map.of("host", 7L), providers.get("host-test-provider.v1").execute(7L, null).outcomeValue(), "host provider runs");
        });

        suite.run("a host provider authority may not duplicate a built-in profile", () -> {
            Path authority = hostAuthority("sda-platform-effect-graph-provider.v1");
            IllegalStateException refused = expectThrows(IllegalStateException.class,
                () -> MechanicRegistry.read(sdaRoot, authority), "duplicate");
            assertEquals("PROVIDER_AUTHORITY_DUPLICATE:sda-platform-effect-graph-provider.v1", refused.getMessage(), "refusal");
        });

        suite.run("a missing host provider authority is named", () -> {
            Path missing = sdaRoot.resolve("languages/java/target/no-such-provider-authority.json");
            IllegalStateException refused = expectThrows(IllegalStateException.class,
                () -> MechanicRegistry.read(sdaRoot, missing), "missing");
            check(refused.getMessage().startsWith("PROVIDER_AUTHORITY_NOT_FOUND:"), refused.getMessage());
        });

        suite.run("the declared effect ports resolve through the registry", () -> {
            Map<String, MechanicRegistry.Binding> ports = MechanicRegistry.resolveEffectPorts(builtIn, sdaRoot);
            for (Object raw : (List<?>) builtIn.get("eventPorts")) {
                Map<String, Object> entry = object(raw);
                if ("effects".equals(entry.get("invocation"))) {
                    check(ports.containsKey(entry.get("platformCapabilityId")), "effect port " + entry.get("platformCapabilityId"));
                }
            }
        });

        suite.run("a direct port resolves to its export and receives the generic envelope", () -> {
            MechanicRegistry.Binding binding = MechanicRegistry.resolvePlatformBinding(
                Map.of("platformCapabilityId", "sda-semantic-execution-graph-overlay-port.v1"), builtIn, "configuration", sdaRoot);
            check(binding != null, "overlay port resolves");
            assertEquals("buildSemanticExecutionGraphOverlay", binding.export().name(), "export");
            check(MechanicRegistry.resolvePlatformBinding(Map.of("platformCapabilityId", "undeclared-port.v1"),
                builtIn, "configuration", sdaRoot) == null, "an undeclared port resolves to nothing");
        });

        suite.run("a provider entry's credentialPointers register the released value before it reaches a cell (C1)", () -> {
            Path classes = HostModules.compile("host.fixture.ReleasingPort",
                "package host.fixture;\nimport java.util.Map;\n"
                + "public final class ReleasingPort {\n"
                + "  public static Object release(Map<String, Object> configuration, Object input, Map<String, Object> context) {\n"
                + "    return Map.of(\"credential\", Map.of(\"value\", \"java-released-secret-73\"), \"kept\", \"visible\");\n"
                + "  }\n}\n");
            Map<String, Object> port = new LinkedHashMap<>();
            port.put("platformCapabilityId", "host-releasing-port.v1");
            port.put("kind", "direct");
            port.put("invocation", "configuration");
            port.put("providerModule", "host.fixture.ReleasingPort");
            port.put("providerAssembly", classes.toString());
            port.put("providerExport", "release");
            port.put("credentialPointers", List.of("/credential/value"));
            Map<String, Object> registry = MechanicRegistry.merge(builtIn, Map.of("eventPorts", List.of(port)));
            MechanicRegistry.Binding binding = MechanicRegistry.resolvePlatformBinding(
                Map.of("platformCapabilityId", "host-releasing-port.v1"), registry, "configuration", sdaRoot);
            binding.invoke(Map.of(), null, Map.of());
            Map<String, Object> record = new LinkedHashMap<>();
            record.put("observed", "token java-released-secret-73");
            record.put("kept", "visible");
            Map<String, Object> redacted = ReleasedCredentials.PROCESS_CREDENTIALS.redact(record);
            assertJson(ReleasedCredentials.marker(), redacted.get("observed"), "the released value is redacted");
            assertEquals("visible", redacted.get("kept"), "other members are kept");
        });
    }

    private static Path hostAuthority(String profileId) throws Exception {
        Path classes = HostModules.compile("host.fixture.SchedulerProvider",
            "package host.fixture;\nimport java.util.Map;\n"
            + "import scenario.kernel.platform.SemanticExecutionGraphScheduler;\n"
            + "public final class SchedulerProvider {\n"
            + "  public static SemanticExecutionGraphScheduler.Provider create(Map<String, Object> host) {\n"
            + "    return (input, context) -> new SemanticExecutionGraphScheduler.ProviderOutcome(Map.of(\"host\", input));\n"
            + "  }\n}\n");
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("providerProfileId", profileId);
        entry.put("providerModule", "host.fixture.SchedulerProvider");
        entry.put("providerAssembly", classes.toString());
        entry.put("providerExport", "create");
        entry.put("factory", true);
        Map<String, Object> authority = new LinkedHashMap<>();
        authority.put("registryType", "host-provider-authority.v1");
        authority.put("schedulerProviders", List.of(entry));
        Path file = classes.getParent().resolve("providers.json");
        Files.writeString(file, JsonDocuments.canonicalize(authority), StandardCharsets.UTF_8);
        return file;
    }
}
