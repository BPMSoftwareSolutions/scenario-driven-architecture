package scenario.kernel.kernel.bootstrap;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * The kernel's declared reads as one generic operation on a host-selected
 * provider (ADR-0020; rules D1-D17 of
 * kernel/semantic-authority/execution/declared-read-port.semantic-authority.json;
 * python {@code kernel/bootstrap/declared_read_port.py}).
 *
 * <p>The provider the host binds to {@code sda-kernel-declared-read-port.v1}
 * resolves through the generic resolver; each read is sent as
 * {@code declared-read-request.v1} and its {@code declared-read-result.v1} is
 * mapped back. The kernel chooses no source.
 *
 * <p>The Java kernel carries no built-in reads (KV-001, rule D17): when nothing
 * binds the port, a declared read is refused with
 * {@code DECLARED_READ_PORT_NOT_BOUND:<readId>}, and the provider's context
 * carries no {@code builtInRead}. Which source answers, the estate, a pinned
 * bundle or both, is the host provider's.
 */
public final class DeclaredReadPort {
    /** The kernel's boot contract identity for its declared reads. */
    public static final String DECLARED_READ_PORT_ID = "sda-kernel-declared-read-port.v1";

    /** The bound provider: one declared read for a request and a context. */
    @FunctionalInterface
    public interface Provider {
        Object read(Map<String, Object> request, Map<String, Object> context) throws Exception;
        default String revisionReadId() { return null; }
        default String authorityRevision() { return null; }
    }

    // One resolution per registry, as the registry itself is read once: a resident
    // process serves every envelope with the same provider instance.
    private static final Map<String, Provider> RESOLVED = new ConcurrentHashMap<>();
    private static final Provider UNBOUND = (request, context) -> null;

    private DeclaredReadPort() {}

    /** The provider the host's provider authority binds to the port, or null when nothing binds it (D1). */
    public static Provider resolve(Path sdaRoot, Object providerAuthorityPath) {
        String key = sdaRoot + "\0" + (providerAuthorityPath == null ? "" : providerAuthorityPath);
        Provider provider = RESOLVED.computeIfAbsent(key, ignored -> {
            Map<String, Object> registry = MechanicRegistry.read(sdaRoot, providerAuthorityPath);
            MechanicRegistry.Binding binding = MechanicRegistry.resolvePlatformBinding(
                Map.of("platformCapabilityId", DECLARED_READ_PORT_ID), registry, "configuration", sdaRoot);
            return binding == null ? UNBOUND : bound(binding, sdaRoot, providerAuthorityPath);
        });
        return provider == UNBOUND ? null : provider;
    }

    /** The binding's provider with its declared configuration (D12): {} when it declares none. */
    public static Provider bound(MechanicRegistry.Binding binding, Path sdaRoot, Object providerAuthorityPath) {
        Object declared = binding.entry().get("configuration");
        Map<String, Object> configuration = declared instanceof Map<?, ?> map ? cast(map) : Map.of();
        return new Provider() {
            public String revisionReadId() { return (String) configuration.get("revisionReadId"); }
            public Object read(Map<String, Object> request, Map<String, Object> context) throws Exception {
                Map<String, Object> resolved = context == null ? new LinkedHashMap<>() : context;
                if (sdaRoot != null) resolved.putIfAbsent("sdaRoot", sdaRoot.toString());
                if (providerAuthorityPath != null) resolved.putIfAbsent("providerAuthorityPath", String.valueOf(providerAuthorityPath));
                return binding.invoke(DeclarationCache.copyJson(configuration), request, resolved);
            }
        };
    }

    static Provider pin(Provider provider, String requested, DeliveryLifetime lifetime) throws Exception {
        if (provider == null || provider.revisionReadId() == null) {
            if (requested != null) throw new IllegalStateException("DECLARED_READ_REVISION_UNAVAILABLE");
            return provider;
        }
        Map<String, Object> context = new LinkedHashMap<>();
        context.put(DeliveryLifetime.CONTEXT_MEMBER, lifetime);
        var result = read(provider, provider.revisionReadId(),
            requested == null ? Map.of() : Map.of("authorityRevision", requested), Map.of(), context);
        if (!(result.get("recordsets") instanceof List<?> sets) || sets.size() != 1 ||
            !(sets.get(0) instanceof List<?> rows) || rows.size() != 1 ||
            !(rows.get(0) instanceof Map<?, ?> row) ||
            !(row.get("authorityRevision") instanceof String revision) || revision.isBlank() ||
            (requested != null && !requested.equals(revision)))
            throw new IllegalStateException("DECLARED_READ_REVISION_UNAVAILABLE");
        return new Provider() {
            public String authorityRevision() { return revision; }
            public Object read(Map<String, Object> request, Map<String, Object> context) throws Exception {
                request.put("authorityRevision", revision);
                return provider.read(request, context);
            }
        };
    }

    /**
     * One declared read through the bound provider (D2-D4). A read with nothing
     * bound is refused (D17); a result that is not an object with a recordsets
     * array is refused (D3); a provider failure fails the read as itself (D4).
     */
    public static Map<String, Object> read(
        Provider provider, String readId, Object input, Map<String, Object> options, Map<String, Object> context
    ) throws Exception {
        if (provider == null) throw new IllegalStateException("DECLARED_READ_PORT_NOT_BOUND:" + readId);
        Map<String, Object> request = new LinkedHashMap<>();
        request.put("readId", readId);
        if (input != null) request.put("input", DeclarationCache.copyJson(input));
        Map<String, Object> bounds = new LinkedHashMap<>();
        for (String member : List.of("rowLimit", "retainObjects")) {
            if (options != null && options.get(member) != null) bounds.put(member, options.get(member));
        }
        if (!bounds.isEmpty()) request.put("options", bounds);
        Object result = provider.read(request, context == null ? new LinkedHashMap<>() : context);
        if (!(result instanceof Map<?, ?> map) || !(map.get("recordsets") instanceof List<?>)) {
            throw new IllegalStateException("DECLARED_READ_RESULT_INVALID:" + readId);
        }
        return cast(map);
    }

    /**
     * A delivery's declared reads: every read through the bound port, under the
     * delivery's declaration envelope (D11), with the identity of every
     * capability authority assembled from them in read order (D10).
     */
    public static final class DeclaredReads {
        private final Provider provider;
        private final DeclarationCache.Envelope declarations;
        private final Map<String, Object> context = new LinkedHashMap<>();
        private final List<Map<String, Object>> assembledAuthorities = new ArrayList<>();
        private final DeliveryLifetime lifetime;

        public DeclaredReads(Provider provider, DeclarationCache.Envelope declarations) {
            this(provider, declarations, new DeliveryLifetime());
        }

        /** A delivery's reads under the lifetime its provider's context carries (D18). */
        public DeclaredReads(Provider provider, DeclarationCache.Envelope declarations, DeliveryLifetime lifetime) {
            this.provider = provider;
            this.declarations = declarations == null ? DeclarationCache.uncachedDeclarations() : declarations;
            this.lifetime = lifetime == null ? new DeliveryLifetime() : lifetime;
            context.put(DeliveryLifetime.CONTEXT_MEMBER, this.lifetime);
        }

        public String authorityRevision() { return provider == null ? null : provider.authorityRevision(); }

        public DeliveryLifetime lifetime() {
            return lifetime;
        }

        /** Ends the delivery these reads serve: its lifetime's releases run (D18). */
        public void end() {
            lifetime.end();
        }

        public DeclarationCache.Envelope declarations() {
            return declarations;
        }

        public List<Map<String, Object>> assembledAuthorities() {
            return assembledAuthorities;
        }

        /** One declared read through the port, answered fresh. */
        public Map<String, Object> read(String readId, Object input, Map<String, Object> options) throws Exception {
            return DeclaredReadPort.read(provider, readId, input, options, context);
        }

        /**
         * One declared read the envelope may serve from an earlier answer under
         * the same generation and pin (D11): the key is the request itself.
         */
        public Map<String, Object> cachedRead(String readId, Object input, Map<String, Object> options) throws Exception {
            Map<String, Object> key = new LinkedHashMap<>();
            key.put("port", DECLARED_READ_PORT_ID);
            key.put("readId", readId);
            key.put("input", input);
            key.put("options", options);
            try {
                return declarations.resolve(key, () -> {
                    try {
                        return read(readId, input, options);
                    } catch (RuntimeException error) {
                        throw error;
                    } catch (Exception error) {
                        throw new ReadFailure(error);
                    }
                }, answered -> cast(DeclarationCache.copyJson(answered)));
            } catch (ReadFailure failure) {
                throw failure.failure;
            }
        }
    }

    private static final class ReadFailure extends RuntimeException {
        private static final long serialVersionUID = 1L;
        private final Exception failure;

        private ReadFailure(Exception failure) {
            super(failure.getMessage(), null, false, false);
            this.failure = failure;
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }
}
