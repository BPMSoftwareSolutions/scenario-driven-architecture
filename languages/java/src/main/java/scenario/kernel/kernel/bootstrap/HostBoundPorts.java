package scenario.kernel.kernel.bootstrap;

import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;
import scenario.kernel.platform.SemanticExecutionGraphDeclaredChangeProvider;

/**
 * The host concerns a delivery reaches besides its declared reads, each one
 * generic operation on a provider the host binds in its provider authority
 * (kernel/semantic-authority/execution/host-bound-kernel-ports.semantic-authority.json,
 * rules H1-H5): the trusted channel's verification material and the declared
 * change runner. The kernel owns the port identities and the envelope; the
 * credential transport (KV-005) and the transaction (KV-001) are the host's.
 */
public final class HostBoundPorts {
    public static final String TRUSTED_CHANNEL_PORT_ID = "sda-kernel-trusted-channel-port.v1";
    public static final String DECLARED_CHANGE_RUNNER_PORT_ID = "sda-kernel-declared-change-runner-port.v1";

    // One resolution per registry and port for the process (H1).
    private static final Map<String, Optional<MechanicRegistry.Binding>> RESOLVED = new ConcurrentHashMap<>();

    private HostBoundPorts() {}

    /** The carrier's host for a delivery: its provider authority and the two host-bound ports. */
    public static CommandCarrier.Host host(Path sdaRoot, Object providerAuthorityPath) {
        return new CommandCarrier.Host(
            providerAuthorityPath,
            trustedChannel(sdaRoot, providerAuthorityPath),
            declaredChangeRunner(sdaRoot, providerAuthorityPath));
    }

    /**
     * The trusted channel's material (H2), or a supplier answering null when
     * nothing binds the port or the answer carries no channel key. The key is
     * registered as a released credential before anything can observe it.
     */
    public static Supplier<Map<String, Object>> trustedChannel(Path sdaRoot, Object providerAuthorityPath) {
        return () -> {
            MechanicRegistry.Binding binding = binding(sdaRoot, providerAuthorityPath, TRUSTED_CHANNEL_PORT_ID);
            if (binding == null) return null;
            Object answer;
            try {
                answer = binding.invoke(configuration(binding), new LinkedHashMap<>(), context(sdaRoot, providerAuthorityPath));
            } catch (RuntimeException error) {
                throw error;
            } catch (Exception error) {
                throw new IllegalStateException(error.getMessage(), error);
            }
            if (!(answer instanceof Map<?, ?> material)) return null;
            Map<String, Object> verification = TrustedInvocationAuthority.verificationFromChannel(
                material.get("channelKey"), material.get("keyId"));
            if (verification != null) ReleasedCredentials.PROCESS_CREDENTIALS.register(verification.get("channelKey"));
            return verification;
        };
    }

    /** The host's declared-change runner (H3), or null when nothing binds the port. */
    public static SemanticExecutionGraphDeclaredChangeProvider.DeclaredChangeExecutor declaredChangeRunner(
        Path sdaRoot, Object providerAuthorityPath
    ) {
        MechanicRegistry.Binding binding = binding(sdaRoot, providerAuthorityPath, DECLARED_CHANGE_RUNNER_PORT_ID);
        if (binding == null) return null;
        return change -> binding.invoke(configuration(binding), change, context(sdaRoot, providerAuthorityPath));
    }

    private static MechanicRegistry.Binding binding(Path sdaRoot, Object providerAuthorityPath, String portId) {
        String key = sdaRoot + "\0" + (providerAuthorityPath == null ? "" : providerAuthorityPath) + "\0" + portId;
        return RESOLVED.computeIfAbsent(key, ignored -> Optional.ofNullable(MechanicRegistry.resolvePlatformBinding(
            Map.of("platformCapabilityId", portId),
            MechanicRegistry.read(sdaRoot, providerAuthorityPath), "configuration", sdaRoot))).orElse(null);
    }

    private static Object configuration(MechanicRegistry.Binding binding) {
        Object declared = binding.entry().get("configuration");
        return declared instanceof Map<?, ?> ? DeclarationCache.copyJson(declared) : new LinkedHashMap<String, Object>();
    }

    private static Map<String, Object> context(Path sdaRoot, Object providerAuthorityPath) {
        Map<String, Object> context = new LinkedHashMap<>();
        if (sdaRoot != null) context.put("sdaRoot", sdaRoot.toString());
        if (providerAuthorityPath != null) context.put("providerAuthorityPath", String.valueOf(providerAuthorityPath));
        return context;
    }
}
