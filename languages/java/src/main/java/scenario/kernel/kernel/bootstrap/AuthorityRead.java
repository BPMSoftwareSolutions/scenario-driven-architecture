package scenario.kernel.kernel.bootstrap;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.UnaryOperator;
import scenario.kernel.adapters.JsonDocuments;

/**
 * The loader's declaration read (python {@code kernel/bootstrap/authority_read.py},
 * csharp {@code bootstrap/AuthorityRead.cs}).
 *
 * <p>It assembles a capability's executable authority by resolving declared
 * reads through the delivery's {@link DeclaredReadPort.DeclaredReads}: every
 * read is one operation on the provider the host binds to the declared-read port
 * (ADR-0020, rule D17). This class names the read ids and keeps the coherence
 * checks; it carries no statement, source kind or session.
 */
public final class AuthorityRead {
    private static final List<String> IDENTITY = List.of("snapshotId", "projectionDigest", "viewDefinitionDigest");

    private AuthorityRead() {}

    /** One capability's assembled executable authority. */
    public record Bundle(
        Map<String, Object> selection,
        Map<String, Object> authority,
        Map<String, Object> closure,
        Map<String, Object> resolutions,
        Map<String, Object> mechanics,
        Map<String, Object> graphSource) {

        /** The same bundle with the mechanics that stand in for its own read (D10). */
        public Bundle withMechanics(Map<String, Object> supplied) {
            return new Bundle(selection, authority, closure, resolutions, supplied, graphSource);
        }

        /** A deep copy: a served bundle never reaches a cached entry. */
        public Bundle copy() {
            return new Bundle(map(selection), map(authority), map(closure), map(resolutions), map(mechanics), map(graphSource));
        }

        private static Map<String, Object> map(Map<String, Object> value) {
            return value == null ? null : cast(DeclarationCache.copyJson(value));
        }
    }

    /** A declaration the delivery's envelope may serve: a checked read wrapped for the cache. */
    @FunctionalInterface
    interface Read<T> {
        T read() throws Exception;
    }

    /**
     * Resolves one declaration through the delivery's declaration envelope: a
     * selection already resolved under the same generation and pin is served
     * without a read (rule D11).
     */
    static <T> T declared(DeclaredReadPort.DeclaredReads reads, Object entry, Read<T> read, UnaryOperator<T> copy)
        throws Exception {
        try {
            return reads.declarations().resolve(entry, () -> {
                try {
                    return read.read();
                } catch (RuntimeException error) {
                    throw error;
                } catch (Exception error) {
                    throw new Checked(error);
                }
            }, copy);
        } catch (Checked checked) {
            throw checked.failure;
        }
    }

    /** Reads one capability's executable authority with the invocation defaults. */
    public static Bundle readAuthority(DeclaredReadPort.DeclaredReads reads, Map<String, Object> selection) throws Exception {
        return readAuthority(reads, selection, true, "closure", true, null, null);
    }

    /**
     * Reads one capability's executable authority.
     *
     * <p>{@code resolution = "requirements"} additionally reads the
     * language-resolution map; invocation does not ask for it. {@code documents
     * = false} keeps only graph-required assembly. The read resolves through the
     * envelope's declaration cache: the selection and the read options form the
     * key. Supplied mechanics stand in for the mechanics read only when they
     * share this capability's authority identity; a capability from another
     * source reads its own (D10). Every assembled authority's identity is
     * recorded on the delivery's reads.
     */
    public static Bundle readAuthority(
        DeclaredReadPort.DeclaredReads reads,
        Map<String, Object> selection,
        boolean retainObjects,
        String resolution,
        boolean documents,
        Map<String, Object> mechanics,
        Map<String, Object> timings
    ) throws Exception {
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("read", "capability-authority");
        entry.put("selection", new LinkedHashMap<>(selection));
        entry.put("retainObjects", retainObjects);
        entry.put("resolution", resolution);
        entry.put("documents", documents);
        entry.put("mechanicsSupplied", mechanics != null);
        Bundle bundle = declared(reads, entry,
            () -> readDeclaredAuthority(reads, selection, retainObjects, resolution, documents, mechanics, timings),
            Bundle::copy);
        if (mechanics != null && sameSource(mechanics, bundle.authority())) bundle = bundle.withMechanics(mechanics);
        Map<String, Object> identity = new LinkedHashMap<>();
        identity.put("capabilityId", bundle.selection().get("capabilityId"));
        identity.put("scenarioId", bundle.selection().get("scenarioId"));
        for (String field : IDENTITY) identity.put(field, bundle.authority().get(field));
        reads.assembledAuthorities().add(identity);
        return bundle;
    }

    /**
     * The distinct capability authorities assembled through the delivery's
     * reads from record {@code start} on, in read order: a delivery's own and
     * those of every capability it composed (D10).
     */
    public static List<Map<String, Object>> authoritiesSince(DeclaredReadPort.DeclaredReads reads, int start) {
        Set<String> seen = new LinkedHashSet<>();
        List<Map<String, Object>> authorities = new ArrayList<>();
        List<Map<String, Object>> assembled = reads.assembledAuthorities();
        for (int index = Math.max(0, start); index < assembled.size(); index++) {
            Map<String, Object> identity = assembled.get(index);
            if (seen.add(DeclarationCache.stableDeclarationKey(identity))) authorities.add(new LinkedHashMap<>(identity));
        }
        return authorities;
    }

    /** Whether a read describes the same snapshot, projection and view definitions as the authority. */
    public static boolean sameSource(Map<String, Object> result, Map<String, Object> authority) {
        for (String field : IDENTITY) {
            if (!equal(result.get(field), authority.get(field))) return false;
        }
        return true;
    }

    /**
     * The retained content of a declared row: raw bytes, a {@code {base64}}
     * object, or base64 text.
     */
    public static byte[] contentBytes(Object value) {
        if (value instanceof byte[] bytes) return bytes.clone();
        if (value instanceof Map<?, ?> map && map.get("base64") instanceof String encoded) return Base64.getDecoder().decode(encoded);
        if (value instanceof String encoded) return Base64.getDecoder().decode(encoded);
        throw new IllegalStateException("DECLARED_CONTENT_UNREADABLE");
    }

    /** The retained content of a declared row, parsed as UTF-8 JSON. */
    public static Object contentDocument(Object value) {
        return JsonDocuments.parse(new String(contentBytes(value), StandardCharsets.UTF_8));
    }

    private static Bundle readDeclaredAuthority(
        DeclaredReadPort.DeclaredReads reads,
        Map<String, Object> selection,
        boolean retainObjects,
        String resolution,
        boolean documents,
        Map<String, Object> mechanics,
        Map<String, Object> timings
    ) throws Exception {
        Map<String, Object> options = new LinkedHashMap<>();
        options.put("rowLimit", 100000L);
        options.put("retainObjects", retainObjects);
        Map<String, Object> authorityInput = new LinkedHashMap<>(selection);
        authorityInput.put("includeDocuments", documents ? 1L : 0L);
        Map<String, Object> authority = measured(timings, "capability-authority",
            () -> reads.read("capability-authority", authorityInput, options));
        List<?> roots = recordsets(authority);
        Object root = !roots.isEmpty() && roots.get(0) instanceof List<?> first && !first.isEmpty() ? first.get(0) : null;
        if (!(root instanceof Map<?, ?> rootRow)) throw new IllegalStateException("CAPABILITY_NOT_FOUND");
        if (selection.get("scenarioId") == null
            && (Boolean.TRUE.equals(authority.get("truncated")) || ((List<?>) roots.get(0)).size() != 1)) {
            throw new IllegalStateException("CAPABILITY_ROOT_SCENARIO_UNRESOLVED");
        }
        Object scenarioId = selection.get("scenarioId") != null ? selection.get("scenarioId") : rootRow.get("scenario_id");
        if (scenarioId == null) throw new IllegalStateException("CAPABILITY_ROOT_SCENARIO_UNRESOLVED");
        Map<String, Object> effective = new LinkedHashMap<>(selection);
        effective.put("scenarioId", scenarioId);
        if (rootRow.get("namespace_id") != null) effective.put("namespaceId", rootRow.get("namespace_id"));
        Map<String, Object> closure = measured(timings, "capability-closure",
            () -> reads.read("capability-closure", effective, options));
        Map<String, Object> resolutions = "requirements".equals(resolution)
            ? measured(timings, "scenario-resolver-map", () -> reads.read("scenario-resolver-map", effective, options))
            : null;
        Map<String, Object> selectedMechanics = mechanics != null && sameSource(mechanics, authority)
            ? mechanics
            : measured(timings, "mechanic-definitions", () -> reads.read("mechanic-definitions", effective, options));
        // Coherence is one capability's own reads (D10): every read that
        // assembles it describes the same snapshot, projection and view
        // definitions. Another capability of the delivery may come from another
        // source.
        for (Map<String, Object> result : java.util.Arrays.asList(authority, closure, resolutions, selectedMechanics)) {
            if (result != null && !coherent(result, authority)) {
                throw new IllegalStateException("DATABASE_AUTHORITY_NOT_COHERENT");
            }
        }
        if (!(rootRow.get("graph_source") instanceof String graphSourceText)) {
            throw new IllegalStateException("DECLARED_GRAPH_SOURCE_MISSING:" + selection.get("capabilityId"));
        }
        if (!(JsonDocuments.parse(graphSourceText) instanceof Map<?, ?> graphSource)) {
            throw new IllegalStateException("DECLARED_GRAPH_SOURCE_INVALID");
        }
        return new Bundle(effective, authority, closure, resolutions, selectedMechanics, cast(graphSource));
    }

    private static Map<String, Object> measured(Map<String, Object> timings, String name, Read<Map<String, Object>> read)
        throws Exception {
        long started = System.nanoTime();
        try {
            return read.read();
        } finally {
            if (timings != null) timings.put(name, (System.nanoTime() - started) / 1_000_000.0);
        }
    }

    private static List<?> recordsets(Map<String, Object> result) {
        return result.get("recordsets") instanceof List<?> recordsets ? recordsets : List.of();
    }

    private static boolean coherent(Map<String, Object> result, Map<String, Object> authority) {
        return !Boolean.TRUE.equals(result.get("truncated")) && sameSource(result, authority);
    }

    private static boolean equal(Object left, Object right) {
        return left == null ? right == null : left.equals(right);
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }

    private static final class Checked extends RuntimeException {
        private static final long serialVersionUID = 1L;
        private final transient Exception failure;

        private Checked(Exception failure) {
            super(failure.getMessage(), null, false, false);
            this.failure = failure;
        }
    }
}
