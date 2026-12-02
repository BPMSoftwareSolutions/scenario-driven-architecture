package scenario.kernel.kernel.bootstrap;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.function.UnaryOperator;
import scenario.kernel.adapters.JsonDocuments;

/**
 * The resolver's declaration cache (docs/request-declaration-generation-cache.md).
 *
 * <p>A resident kernel resolves each declared selection once per declared
 * generation instead of once per envelope. The generation is what the authority
 * source reports for the envelope: the estate's declared declaration generation
 * joined with the envelope's snapshot pin. The cache holds one generation at a
 * time; a changed generation or pin drops every entry before the envelope
 * resolves anything. A source that reports no generation (one-shot delivery, a
 * fixture source, a reuse row without the declared column) never caches. Memory
 * only: no SQL, session, provider or filesystem concept is known here.
 */
public final class DeclarationCache {
    /** The process's cache, shared by the resident delivery's envelopes. */
    public static final DeclarationCache PROCESS = new DeclarationCache();

    private final Object lock = new Object();
    private final Map<String, Object> entries = new HashMap<>();
    private String generation;

    /** Begins one envelope under the generation its authority source reports; null reads every resolution. */
    public Envelope begin(Map<String, Object> declaredGeneration) {
        if (declaredGeneration == null) return uncachedDeclarations();
        String key = stableDeclarationKey(declaredGeneration);
        boolean reused;
        synchronized (lock) {
            reused = key.equals(generation);
            if (!reused) {
                entries.clear();
                generation = key;
            }
        }
        return new Envelope(this, key, reused, null, new Counts());
    }

    /**
     * One envelope at the JSON boundary: begins it under the generation, resolves
     * each declared {@code {entry, scope?}} in order (in the scoped view a scope
     * names) through the host's reader, and answers the envelope's evidence and
     * the values it served.
     */
    public Map<String, Object> envelopeReceipt(
        Map<String, Object> declaredGeneration, List<Object> resolutions, Function<Object, Object> read) {
        Envelope declarations = begin(declaredGeneration);
        List<Object> values = new ArrayList<>();
        for (Object item : resolutions == null ? List.of() : resolutions) {
            Map<?, ?> resolution = item instanceof Map<?, ?> map ? map : Map.of();
            Envelope view = resolution.get("scope") instanceof String scope ? declarations.scoped(scope) : declarations;
            Object entry = resolution.get("entry");
            values.add(view.resolve(entry, () -> read.apply(copyJson(entry)), DeclarationCache::copyJson));
        }
        Map<String, Object> receipt = new LinkedHashMap<>();
        receipt.put("evidence", declarations.evidence());
        receipt.put("values", values);
        return receipt;
    }

    public static Envelope uncachedDeclarations() {
        return new Envelope(null, null, null, null, new Counts());
    }

    // An entry is served and stored only while its envelope's generation is
    // still the cache's generation, so a value read under one generation is
    // never served under another.
    private Object[] get(String envelopeGeneration, String key) {
        synchronized (lock) {
            if (envelopeGeneration == null || !envelopeGeneration.equals(generation) || !entries.containsKey(key)) {
                return null;
            }
            return new Object[] {entries.get(key)};
        }
    }

    private void store(String envelopeGeneration, String key, Object value) {
        synchronized (lock) {
            if (envelopeGeneration != null && envelopeGeneration.equals(generation)) entries.put(key, value);
        }
    }

    /** The cache key's canonical form: members sorted, so member order never splits an entry. */
    public static String stableDeclarationKey(Object value) {
        if (value instanceof Map<?, ?> map) {
            List<String> keys = new ArrayList<>();
            for (Object key : map.keySet()) keys.add(String.valueOf(key));
            keys.sort(null);
            StringBuilder output = new StringBuilder("{");
            for (int index = 0; index < keys.size(); index++) {
                if (index > 0) output.append(',');
                output.append(JsonDocuments.canonicalize(keys.get(index))).append(':')
                    .append(stableDeclarationKey(map.get(keys.get(index))));
            }
            return output.append('}').toString();
        }
        if (value instanceof List<?> list) {
            StringBuilder output = new StringBuilder("[");
            for (int index = 0; index < list.size(); index++) {
                if (index > 0) output.append(',');
                output.append(stableDeclarationKey(list.get(index)));
            }
            return output.append(']').toString();
        }
        return JsonDocuments.canonicalize(value);
    }

    /** A deep copy of a JSON value; any other value is returned as it is. */
    public static Object copyJson(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> result = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) result.put(String.valueOf(entry.getKey()), copyJson(entry.getValue()));
            return result;
        }
        if (value instanceof List<?> list) {
            List<Object> result = new ArrayList<>(list.size());
            for (Object item : list) result.add(copyJson(item));
            return result;
        }
        return value;
    }

    /** One envelope's evidence counts, shared by its scoped views. */
    private static final class Counts {
        private final Object lock = new Object();
        private final Map<String, Envelope> views = new HashMap<>();
        private long resolved;
        private long reused;
        private long read;
        private double resolveMilliseconds;
    }

    /**
     * One envelope's view of the cache and the evidence it reports.
     *
     * <p>{@code resolved} counts resolutions through the authority and delivery
     * readers; {@code reused} those served from the cache; {@code read} those
     * read from the authority source, which on a held generation are the
     * selections resolved for the first time under it. A hit serves a copy, so a
     * caller's change cannot reach the cache.
     */
    public static final class Envelope {
        private final DeclarationCache cache;
        private final String generation;
        private final Boolean generationReused;
        private final String scope;
        private final Counts counts;

        private Envelope(DeclarationCache cache, String generation, Boolean generationReused, String scope, Counts counts) {
            this.cache = cache;
            this.generation = generation;
            this.generationReused = generationReused;
            this.scope = scope;
            this.counts = counts;
        }

        /**
         * This envelope's view for another source of the same declarations: the
         * same generation and pin, its own keys, so an answer from one source is
         * never served for the other, and the same evidence counts.
         */
        public Envelope scoped(String name) {
            String path = scope == null ? name : scope + "/" + name;
            synchronized (counts.lock) {
                return counts.views.computeIfAbsent(path,
                    ignored -> new Envelope(cache, generation, generationReused, path, counts));
            }
        }

        /** Resolves a JSON declaration; a hit and a stored entry are deep copies. */
        @SuppressWarnings("unchecked")
        public <T> T resolve(Object entry, Supplier<T> read) {
            return resolve(entry, read, value -> (T) copyJson(value));
        }

        public <T> T resolve(Object entry, Supplier<T> read, UnaryOperator<T> copy) {
            String key = stableDeclarationKey(entry);
            if (scope != null) key = scope + ":" + key;
            long started = System.nanoTime();
            try {
                if (cache != null) {
                    Object[] found = cache.get(generation, key);
                    if (found != null) {
                        synchronized (counts.lock) {
                            counts.reused++;
                        }
                        @SuppressWarnings("unchecked")
                        T cached = (T) found[0];
                        return copy.apply(cached);
                    }
                }
                synchronized (counts.lock) {
                    counts.read++;
                }
                T value = read.get();
                if (cache != null) cache.store(generation, key, copy.apply(value));
                return value;
            } finally {
                synchronized (counts.lock) {
                    counts.resolved++;
                    counts.resolveMilliseconds += (System.nanoTime() - started) / 1_000_000.0;
                }
            }
        }

        /** The declarations evidence this envelope reports. */
        public Map<String, Object> evidence() {
            synchronized (counts.lock) {
                Map<String, Object> evidence = new LinkedHashMap<>();
                evidence.put("generationDigest", generation == null ? null : "sha256:" + sha256Hex(generation));
                evidence.put("generationReused", generationReused);
                evidence.put("resolved", counts.resolved);
                evidence.put("reused", counts.reused);
                evidence.put("read", counts.read);
                evidence.put("resolveMilliseconds", counts.resolveMilliseconds);
                return evidence;
            }
        }
    }

    private static String sha256Hex(String text) {
        try {
            return HexFormat.of().formatHex(
                MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
