package scenario.kernel.kernel.bootstrap;

import java.net.URISyntaxException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import scenario.kernel.adapters.JsonDocuments;

/**
 * Kernel boot configuration (python {@code kernel/bootstrap/runtime_configuration.py}).
 *
 * <p>This is resolver (0) boot configuration, not declared capability meaning:
 * the kernel root, the host's provider authority, the delivery's bounds and the
 * observation channel's bounds. The Java kernel resolves its own root from its
 * code location.
 *
 * <p>The Java kernel carries no database ground, data access or credential
 * store (KV-001, KV-002, KV-005; docs/request-java-kernel-parity.md section
 * 2): the members that configure them in the other kernels (the connection
 * credential reference, the credential vault, the query row limit, the data
 * access authority, the declared-change mode) configure nothing here and, as
 * every member this configuration does not declare, are not retained. A file
 * that still names a connection environment variable is rejected, as in every
 * kernel: the retired environment contract is not a lookalike the boot honors.
 */
public final class RuntimeConfiguration {
    public static final String RUNTIME_CONFIGURATION_TYPE = "sfx-database-memory-runtime.v1";
    /** The boot's request bound; the entry's default delivery bound is the same value. */
    public static final int DEFAULT_REQUEST_TIMEOUT_MS = 600000;

    /**
     * The boot file is a declared contract (sfx-database-memory-runtime.v1): a
     * member it does not declare refuses the whole file, whatever its value.
     */
    public static final String BOOT_SCHEMA = "kernel/schemas/sfx-database-memory-runtime.v1.schema.json";

    private static volatile Path kernelRoot;

    private RuntimeConfiguration() {}

    /**
     * How many tagged envelopes a resident kernel serves at once (resident
     * delivery R2), how many detached deliveries it holds (R4), and the longest
     * envelope line it reads, in UTF-8 bytes: 8 MiB unless the host declares its
     * own; null when the host declares none, so that its own declarations, not
     * the transport, bound a request.
     */
    public record ResidentBounds(int concurrentEnvelopes, int detachedDeliveries, Long maximumEnvelopeLineBytes) {
        public static final ResidentBounds DEFAULT =
            new ResidentBounds(1, 0, (long) KernelEntry.MAXIMUM_STANDARD_INPUT_BYTES);

        /** The bounds as the runtime configuration declares them (the node and C# shape). */
        public Map<String, Object> asDocument() {
            Map<String, Object> document = new java.util.LinkedHashMap<>();
            document.put("concurrentEnvelopes", concurrentEnvelopes);
            document.put("detachedDeliveries", detachedDeliveries);
            document.put("maximumEnvelopeLineBytes", maximumEnvelopeLineBytes);
            return document;
        }

        /** The line bound the reader applies: no bound reads as the longest line a long can count. */
        public long lineBound() {
            return maximumEnvelopeLineBytes == null ? Long.MAX_VALUE : maximumEnvelopeLineBytes;
        }
    }

    /**
     * The boot configuration: root, the host's provider authority, the request
     * bound and the delivery bounds. A null bound keeps the declared defaults.
     */
    public record KernelBootConfiguration(
        Path sdaRoot,
        int requestTimeoutMs,
        Path providerAuthorityPath,
        ObservationChannel.ObservationBounds observation,
        ResidentBounds resident) {}

    /**
     * The {@code resident} object of the runtime configuration is host data: an
     * absent member keeps its default; an unknown member, or one that is not an
     * integer within its range, rejects the configuration: concurrentEnvelopes
     * from 1 to 64 (R2), detachedDeliveries from 0 to 256 (R4),
     * maximumEnvelopeLineBytes from 1, or null for no bound.
     */
    public static ResidentBounds residentBounds(Object declared) {
        if (!(declared instanceof Map<?, ?> members)) throw rejected();
        for (Object key : members.keySet()) {
            if (!"concurrentEnvelopes".equals(key) && !"detachedDeliveries".equals(key)
                && !"maximumEnvelopeLineBytes".equals(key)) throw rejected();
        }
        Long line = ResidentBounds.DEFAULT.maximumEnvelopeLineBytes();
        if (members.containsKey("maximumEnvelopeLineBytes")) {
            Object value = members.get("maximumEnvelopeLineBytes");
            line = value == null ? null : boundLong(value, 1, Long.MAX_VALUE);
        }
        return new ResidentBounds(
            bound(members, "concurrentEnvelopes", 1, 64, ResidentBounds.DEFAULT.concurrentEnvelopes()),
            bound(members, "detachedDeliveries", 0, 256, ResidentBounds.DEFAULT.detachedDeliveries()),
            line);
    }

    private static long boundLong(Object value, long minimum, long maximum) {
        if (!(value instanceof Long || value instanceof Integer || value instanceof Short || value instanceof Byte)) {
            throw rejected();
        }
        long bound = ((Number) value).longValue();
        if (bound < minimum || bound > maximum) throw rejected();
        return bound;
    }

    private static int bound(Map<?, ?> members, String member, long minimum, long maximum, int absent) {
        if (!members.containsKey(member)) return absent;
        Object value = members.get(member);
        if (!(value instanceof Long || value instanceof Integer || value instanceof Short || value instanceof Byte)) {
            throw rejected();
        }
        long bound = ((Number) value).longValue();
        if (bound < minimum || bound > maximum) throw rejected();
        return (int) bound;
    }

    /** The kernel's own root: the nearest ancestor of its code location that holds kernel/ and languages/. */
    public static Path sdaKernelRoot() {
        Path root = kernelRoot;
        if (root != null) return root;
        Path current;
        try {
            current = Path.of(RuntimeConfiguration.class.getProtectionDomain().getCodeSource().getLocation().toURI())
                .toAbsolutePath();
        } catch (URISyntaxException | SecurityException | NullPointerException error) {
            throw new IllegalStateException("SDA_KERNEL_ROOT_NOT_FOUND", error);
        }
        while (current != null) {
            if (Files.isDirectory(current.resolve("kernel")) && Files.isDirectory(current.resolve("languages"))) {
                kernelRoot = current;
                return current;
            }
            current = current.getParent();
        }
        throw new IllegalStateException("SDA_KERNEL_ROOT_NOT_FOUND");
    }

    public static KernelBootConfiguration readKernelBootConfiguration() {
        return new KernelBootConfiguration(sdaKernelRoot(), DEFAULT_REQUEST_TIMEOUT_MS, null, null, null);
    }

    /**
     * Reads a declared boot configuration file. Only the members above are boot
     * configuration, and a relative {@code sdaRoot} or {@code providerAuthorityPath}
     * resolves against the file. Unknown members are not retained.
     */
    public static KernelBootConfiguration readRuntimeConfiguration(Path configurationFile) throws java.io.IOException {
        Path file = configurationFile.toAbsolutePath().normalize();
        Object parsed = JsonDocuments.read(file);
        if (!(parsed instanceof Map<?, ?> declared)) throw rejected();
        try {
            DeliveryScope.admitBySchema(sdaKernelRoot(), BOOT_SCHEMA, parsed, "RUNTIME_CONFIGURATION_REJECTED");
        } catch (IllegalStateException refused) {
            throw rejected();
        }
        KernelBootConfiguration defaults = readKernelBootConfiguration();
        Path directory = file.getParent();
        Path sdaRoot = declared.get("sdaRoot") instanceof String root
            ? directory.resolve(root).toAbsolutePath().normalize()
            : defaults.sdaRoot();
        Object requestTimeout = declared.containsKey("requestTimeoutMs")
            ? declared.get("requestTimeoutMs") : (long) defaults.requestTimeoutMs();
        if (!(requestTimeout instanceof Long || requestTimeout instanceof Integer)
            || ((Number) requestTimeout).longValue() != (int) ((Number) requestTimeout).longValue()) {
            throw rejected();
        }
        Path providerAuthorityPath = declared.get("providerAuthorityPath") instanceof String authority && !authority.isEmpty()
            ? directory.resolve(authority).toAbsolutePath().normalize()
            : defaults.providerAuthorityPath();
        return new KernelBootConfiguration(
            sdaRoot,
            (int) ((Number) requestTimeout).longValue(),
            providerAuthorityPath,
            declared.containsKey("observation") ? ObservationChannel.observationBounds(declared.get("observation")) : null,
            declared.containsKey("resident") ? residentBounds(declared.get("resident")) : null);
    }

    private static IllegalArgumentException rejected() {
        return new IllegalArgumentException("RUNTIME_CONFIGURATION_REJECTED");
    }
}
