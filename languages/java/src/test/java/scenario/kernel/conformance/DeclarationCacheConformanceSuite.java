package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.object;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import scenario.kernel.kernel.bootstrap.DeclarationCache;

/**
 * The resolver's declaration cache (docs/request-declaration-generation-cache.md, section 5).
 *
 * <p>The shared corpus conformance/corpus/declaration-cache/vectors.v1.json is
 * replayed against a counting source double, one cache per vector. Each step
 * resolves through the envelope under the declaration key the authority reader
 * (capability-authority) and the delivery reader (execution-delivery) declare;
 * the evidence shape, its balance and mutation isolation are asserted as every
 * language asserts them.
 */
public final class DeclarationCacheConformanceSuite {
    private static final String CORPUS = "conformance/corpus/declaration-cache/vectors.v1.json";
    private static final Pattern GENERATION_DIGEST = Pattern.compile("sha256:[0-9a-f]{64}");

    private DeclarationCacheConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("DECLARATION CACHE");
        register(suite);
        suite.finish();
    }

    /** Answers the declared reads and counts the capability-authority and execution-delivery reads it serves. */
    private static final class CountingSource {
        int sourceReads;

        Object resolve(DeclarationCache.Envelope declarations, Map<String, Object> step) {
            if ("execution-delivery".equals(step.get("read"))) {
                Map<String, Object> entry = new LinkedHashMap<>();
                entry.put("read", "execution-delivery");
                return declarations.resolve(entry, () -> answer("execution-delivery", null));
            }
            Map<String, Object> options = step.get("options") instanceof Map<?, ?> declared ? object(declared) : Map.of();
            Map<String, Object> selection = object(copy(step.get("selection")));
            // The authority reader's declaration key: the selection and the read
            // options, so a different selection or option is a different read.
            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("read", "capability-authority");
            entry.put("selection", selection);
            entry.put("retainObjects", Boolean.TRUE.equals(options.get("retainObjects")));
            entry.put("resolution", options.getOrDefault("resolution", "closure"));
            entry.put("documents", Boolean.TRUE.equals(options.get("documents")));
            entry.put("mechanicsSupplied", false);
            return declarations.resolve(entry, () -> answer("capability-authority", selection));
        }

        private Map<String, Object> answer(String read, Map<String, Object> selection) {
            sourceReads++;
            Map<String, Object> result = new LinkedHashMap<>();
            Map<String, Object> row = new LinkedHashMap<>();
            if ("capability-authority".equals(read)) {
                row.put("scenario_id", selection.get("capabilityId") + ":root");
                row.put("graph_source", "{\"capabilityId\":\"" + selection.get("capabilityId") + "\"}");
            } else {
                row.put("provider_id", "declaration-cache-provider");
            }
            result.put("recordsets", List.of(List.of(row)));
            result.put("snapshotId", "snapshot:declaration-cache");
            return result;
        }
    }

    public static void register(Conformance suite) throws Exception {
        Map<String, Object> corpus = object(Conformance.json(CORPUS));
        check("declaration-cache-vectors.v1".equals(corpus.get("corpusType")), "corpusType");
        List<Object> vectors = array(corpus.get("vectors"));
        Map<String, Object> evidenceShape = object(corpus.get("evidenceShape"));

        for (Object item : vectors) {
            Map<String, Object> vector = object(item);
            String id = (String) vector.get("vectorId");
            suite.run("corpus vector: " + id, () -> {
                DeclarationCache cache = new DeclarationCache();
                CountingSource source = new CountingSource();
                List<Object> envelopes = array(vector.get("envelopes"));
                for (int index = 0; index < envelopes.size(); index++) {
                    Map<String, Object> envelope = object(envelopes.get(index));
                    Object generation = envelope.get("generation");
                    DeclarationCache.Envelope declarations = cache.begin(
                        generation == null ? null : object(copy(generation)));
                    source.sourceReads = 0;
                    for (Object step : array(envelope.get("resolve"))) source.resolve(declarations, object(step));
                    Map<String, Object> evidence = declarations.evidence();
                    Map<String, Object> expect = object(envelope.get("expect"));
                    String label = id + "[" + index + "]";
                    Conformance.assertJson(expect.get("generationReused"), evidence.get("generationReused"), label + " generationReused");
                    Conformance.assertJson(expect.get("resolved"), evidence.get("resolved"), label + " resolved");
                    Conformance.assertJson(expect.get("reused"), evidence.get("reused"), label + " reused");
                    Conformance.assertJson(expect.get("read"), evidence.get("read"), label + " read");
                    Conformance.assertJson(expect.get("sourceReads"), (long) source.sourceReads, label + " sourceReads");
                    assertEquals(generation == null, evidence.get("generationDigest") == null, label + " generationDigest");
                }
            });
        }

        suite.run("corpus counts match the declared vectors", () ->
            Conformance.assertJson(object(corpus.get("counts")).get("total"), (long) vectors.size(), "counts.total"));

        suite.run("the evidence block has the declared shape and balances", () -> {
            DeclarationCache cache = new DeclarationCache();
            CountingSource source = new CountingSource();
            Map<String, Object> generation = new LinkedHashMap<>();
            generation.put("declarationGeneration", "g1");
            generation.put("snapshotId", "s1");
            for (Object declared : new Object[] {generation, copy(generation), null}) {
                DeclarationCache.Envelope declarations = cache.begin(declared == null ? null : object(declared));
                source.resolve(declarations, step("capability-authority", Map.of("capabilityId", "alpha")));
                Map<String, Object> evidence = declarations.evidence();
                assertEquals(evidenceShape.keySet(), evidence.keySet(), "evidence members");
                for (Map.Entry<String, Object> member : evidenceShape.entrySet()) {
                    check(conforms(evidence.get(member.getKey()), array(member.getValue())),
                        member.getKey() + " has a declared type, got " + evidence.get(member.getKey()));
                }
                assertEquals((long) evidence.get("resolved"), (long) evidence.get("reused") + (long) evidence.get("read"),
                    "resolved balances reused and read");
            }
        });

        suite.run("mutating a served value leaves the cached entry unchanged", () -> {
            DeclarationCache cache = new DeclarationCache();
            CountingSource source = new CountingSource();
            Map<String, Object> generation = Map.of("declarationGeneration", "g1");
            Map<String, Object> first = object(source.resolve(cache.begin(generation),
                step("capability-authority", Map.of("capabilityId", "alpha"))));
            first.put("mutated", "by the first caller");
            Map<String, Object> served = object(source.resolve(cache.begin(generation),
                step("capability-authority", Map.of("capabilityId", "alpha"))));
            check(!served.containsKey("mutated"), "the first caller's change did not reach the cache");
            served.put("mutated", "by the second caller");
            DeclarationCache.Envelope declarations = cache.begin(generation);
            Map<String, Object> again = object(source.resolve(declarations,
                step("capability-authority", Map.of("capabilityId", "alpha"))));
            check(!again.containsKey("mutated"), "the second caller's change did not reach the cache");
            Conformance.assertJson(0L, declarations.evidence().get("read"), "served from the cache");
        });

        suite.run("a held generation reports one digest and a changed one another", () -> {
            DeclarationCache cache = new DeclarationCache();
            Map<String, Object> pinned = new LinkedHashMap<>();
            pinned.put("declarationGeneration", "declaration-generation-1");
            pinned.put("snapshotId", "sha256:" + "a".repeat(64));
            Map<String, Object> first = cache.begin(object(copy(pinned))).evidence();
            Map<String, Object> second = cache.begin(object(copy(pinned))).evidence();
            Map<String, Object> repinned = object(copy(pinned));
            repinned.put("snapshotId", "sha256:" + "c".repeat(64));
            Map<String, Object> third = cache.begin(repinned).evidence();
            Map<String, Object> regenerated = object(copy(repinned));
            regenerated.put("declarationGeneration", "declaration-generation-2");
            Map<String, Object> fourth = cache.begin(regenerated).evidence();
            check(GENERATION_DIGEST.matcher((String) first.get("generationDigest")).matches(), "generationDigest form");
            assertEquals(false, first.get("generationReused"), "first");
            assertEquals(true, second.get("generationReused"), "second");
            assertEquals(first.get("generationDigest"), second.get("generationDigest"), "held digest");
            assertEquals(false, third.get("generationReused"), "repinned");
            assertEquals(false, fourth.get("generationReused"), "regenerated");
            check(!fourth.get("generationDigest").equals(third.get("generationDigest")), "a changed generation changes the digest");
            Map<String, Object> none = DeclarationCache.uncachedDeclarations().evidence();
            assertEquals(null, none.get("generationDigest"), "no generation, no digest");
            assertEquals(null, none.get("generationReused"), "no generation, no reuse");
        });

        suite.run("a scoped view keeps its own keys and shares the envelope's counts", () -> {
            DeclarationCache cache = new DeclarationCache();
            CountingSource source = new CountingSource();
            Map<String, Object> generation = Map.of("declarationGeneration", "g1");
            DeclarationCache.Envelope declarations = cache.begin(generation);
            source.resolve(declarations, step("capability-authority", Map.of("capabilityId", "alpha")));
            DeclarationCache.Envelope scoped = declarations.scoped("without-port");
            check(scoped == declarations.scoped("without-port"), "one view per scope");
            source.resolve(scoped, step("capability-authority", Map.of("capabilityId", "alpha")));
            Map<String, Object> evidence = declarations.evidence();
            Conformance.assertJson(2L, evidence.get("read"), "the scoped source is its own read");
            Conformance.assertJson(2L, evidence.get("resolved"), "the counts are shared");
            DeclarationCache.Envelope next = cache.begin(generation);
            source.resolve(next.scoped("without-port"), step("capability-authority", Map.of("capabilityId", "alpha")));
            Conformance.assertJson(1L, next.evidence().get("reused"), "the scoped entry is reused under its own key");
        });

        suite.run("member order never splits a declaration key", () -> {
            Map<String, Object> left = new LinkedHashMap<>();
            left.put("capabilityId", "alpha");
            left.put("target", "t");
            Map<String, Object> right = new LinkedHashMap<>();
            right.put("target", "t");
            right.put("capabilityId", "alpha");
            assertEquals(DeclarationCache.stableDeclarationKey(left), DeclarationCache.stableDeclarationKey(right), "stable key");
        });
    }

    private static Map<String, Object> step(String read, Map<String, Object> selection) {
        Map<String, Object> step = new LinkedHashMap<>();
        step.put("read", read);
        step.put("selection", new LinkedHashMap<>(selection));
        return step;
    }

    private static boolean conforms(Object value, List<Object> types) {
        for (Object kind : types) {
            if ("null".equals(kind) && value == null) return true;
            if ("boolean".equals(kind) && value instanceof Boolean) return true;
            if ("string".equals(kind) && value instanceof String) return true;
            if ("integer".equals(kind) && (value instanceof Long || value instanceof Integer)) return true;
            if ("number".equals(kind) && value instanceof Number) return true;
        }
        return false;
    }
}
