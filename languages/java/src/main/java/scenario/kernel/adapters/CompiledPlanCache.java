package scenario.kernel.adapters;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;

/**
 * The process's compiled plans.
 *
 * <p>Rules P1-P5 of
 * kernel/semantic-authority/execution/compiled-plan-cache.semantic-authority.json.
 * A compiled plan is a function of the declared sources alone (U12), so a
 * resident kernel compiles each distinct declared source once and serves every
 * later compile of it from here. The key is the SHA-256 of the declared
 * sources; the plans held are bounded by a byte budget over their serialized
 * compiler output, least recently used first out. Memory only: no declaration,
 * session or provider is known here.
 */
public final class CompiledPlanCache {
    /** The resident process's cache: 32 MiB of serialized plans. */
    public static final CompiledPlanCache PROCESS = new CompiledPlanCache(32L * 1024 * 1024);

    /** The compiler's output and the canonical graph digest of its graph. */
    public record Plan(Map<String, Object> compiled, String digest) {}

    private record Entry(Map<String, Object> compiled, String digest, long bytes) {}

    private final long budgetBytes;
    // Access order: iteration starts at the least recently used plan.
    private final LinkedHashMap<String, Entry> entries = new LinkedHashMap<>(16, 0.75f, true);
    private long heldBytes;
    private long hits;
    private long misses;

    public CompiledPlanCache(long budgetBytes) {
        this.budgetBytes = budgetBytes;
    }

    public synchronized long hits() {
        return hits;
    }

    public synchronized long misses() {
        return misses;
    }

    public synchronized int count() {
        return entries.size();
    }

    public synchronized long heldBytes() {
        return heldBytes;
    }

    /** The cache's account as a JSON value: plans held, hits, misses, bytes held. */
    public synchronized Map<String, Object> statistics() {
        Map<String, Object> statistics = new LinkedHashMap<>();
        statistics.put("count", entries.size());
        statistics.put("hits", hits);
        statistics.put("misses", misses);
        statistics.put("heldBytes", heldBytes);
        return statistics;
    }

    /**
     * The receipt of one compile of the input's declared sources through this
     * cache: the served plan's canonical graph digest, the invocation input it
     * carries, and the cache's account after the compile.
     */
    public Map<String, Object> compileReceipt(Object input) {
        Map<String, Object> plan = scenario.kernel.platform.SemanticExecutionGraphCompilationProvider.compileThrough(this, input);
        Map<String, Object> receipt = new LinkedHashMap<>();
        receipt.put("canonicalGraphDigest", plan.get("canonicalGraphDigest"));
        if (plan.containsKey("input")) receipt.put("input", plan.get("input"));
        receipt.put("statistics", statistics());
        return receipt;
    }

    public synchronized void clear() {
        entries.clear();
        heldBytes = 0;
        hits = 0;
        misses = 0;
    }

    /**
     * The compiler's output and canonical graph digest for these declared
     * sources: the held plan when there is one, else {@code compile}'s, which
     * is held when it fits the budget. The caller owns what it receives.
     */
    public Plan resolve(Map<String, Object> sources, Supplier<Plan> compile) {
        String key = sha256(JsonDocuments.canonicalize(sources));
        synchronized (this) {
            Entry held = entries.get(key);
            if (held != null) {
                hits++;
                return new Plan(copyObject(held.compiled()), held.digest());
            }
            misses++;
        }
        Plan fresh = compile.get();
        long bytes = JsonDocuments.canonicalize(fresh.compiled()).getBytes(StandardCharsets.UTF_8).length;
        if (bytes > budgetBytes) return fresh;
        Entry entry = new Entry(copyObject(fresh.compiled()), fresh.digest(), bytes);
        synchronized (this) {
            if (!entries.containsKey(key)) {
                entries.put(key, entry);
                heldBytes += bytes;
                Iterator<Map.Entry<String, Entry>> oldest = entries.entrySet().iterator();
                while (heldBytes > budgetBytes && oldest.hasNext()) {
                    heldBytes -= oldest.next().getValue().bytes();
                    oldest.remove();
                }
            }
        }
        return fresh;
    }

    private static String sha256(String text) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> copyObject(Map<String, Object> value) {
        return (Map<String, Object>) copy(value);
    }

    /** A deep copy that keeps member order, so nothing the caller does reaches the held plan. */
    private static Object copy(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> result = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) result.put(String.valueOf(entry.getKey()), copy(entry.getValue()));
            return result;
        }
        if (value instanceof List<?> list) {
            List<Object> result = new ArrayList<>(list.size());
            for (Object item : list) result.add(copy(item));
            return result;
        }
        return value;
    }
}
