package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.object;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.adapters.CompiledPlanCache;
import scenario.kernel.platform.SemanticExecutionGraphCompilationProvider;

/**
 * The compiled-plan cache, rules P1-P5 of
 * kernel/semantic-authority/execution/compiled-plan-cache.semantic-authority.json:
 * a plan served from the cache equals a fresh compile with the envelope's own
 * input, a change to the declared sources is another plan, and the plans held
 * stay within the byte budget, least recently used first out. Mirrors
 * test_compiled_plan_cache.py and CompiledPlanCacheConformanceTests.cs.
 */
public final class CompiledPlanCacheConformanceSuite {
    private static final String FIXTURE = "conformance/execution-graph/fixtures/graph-compilation.sources.json";

    private CompiledPlanCacheConformanceSuite() {}

    public static void main(String[] args) {
        Conformance suite = new Conformance("COMPILED PLAN CACHE");
        register(suite);
        suite.finish();
    }

    private static Map<String, Object> sources() throws Exception {
        return object(object(Conformance.json(FIXTURE)).get("sources"));
    }

    private static Map<String, Object> withInput(Map<String, Object> declared, Object input) {
        Map<String, Object> value = object(copy(declared));
        value.put("input", copy(input));
        return value;
    }

    private static Map<String, Object> changed(Map<String, Object> declared) {
        Map<String, Object> value = object(copy(declared));
        object(value.get("capability")).put("capabilityId", "graph-compilation-fixture-changed");
        return value;
    }

    private static Map<String, Object> fresh(Map<String, Object> input) {
        return SemanticExecutionGraphCompilationProvider.compileThrough(new CompiledPlanCache(0), input);
    }

    private static Map<String, Object> envelope(long number) {
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("envelope", number);
        return input;
    }

    public static void register(Conformance suite) {
        suite.run("P1/P4 a compiled plan is served from the cache for the same declared sources", () -> {
            CompiledPlanCache plans = new CompiledPlanCache(Long.MAX_VALUE);
            Map<String, Object> declared = sources();
            SemanticExecutionGraphCompilationProvider.compileThrough(plans, withInput(declared, envelope(1)));
            Map<String, Object> served = SemanticExecutionGraphCompilationProvider.compileThrough(plans, withInput(declared, envelope(2)));
            assertEquals(1L, plans.misses(), "misses");
            assertEquals(1L, plans.hits(), "hits");
            assertJson(fresh(withInput(declared, envelope(2))), served, "served equals a fresh compile");
            assertJson(envelope(2), served.get("input"), "the envelope's own input");
        });

        suite.run("P2 a change to the declared sources is another plan", () -> {
            CompiledPlanCache plans = new CompiledPlanCache(Long.MAX_VALUE);
            Map<String, Object> declared = sources();
            Map<String, Object> first = SemanticExecutionGraphCompilationProvider.compileThrough(plans, declared);
            Map<String, Object> other = SemanticExecutionGraphCompilationProvider.compileThrough(plans, changed(declared));
            assertEquals(2L, plans.misses(), "misses");
            assertEquals(0L, plans.hits(), "hits");
            assertJson(fresh(changed(declared)), other, "changed equals a fresh compile");
            check(!first.get("canonicalGraphDigest").equals(other.get("canonicalGraphDigest")), "the digests differ");
        });

        suite.run("P3 the cache holds plans within its budget, the least recently used out", () -> {
            Map<String, Object> declared = sources();
            CompiledPlanCache measure = new CompiledPlanCache(Long.MAX_VALUE);
            SemanticExecutionGraphCompilationProvider.compileThrough(measure, declared);
            long first = measure.heldBytes();
            SemanticExecutionGraphCompilationProvider.compileThrough(measure, changed(declared));
            long second = measure.heldBytes() - first;

            CompiledPlanCache plans = new CompiledPlanCache(Math.max(first, second) + 1);
            SemanticExecutionGraphCompilationProvider.compileThrough(plans, declared);
            SemanticExecutionGraphCompilationProvider.compileThrough(plans, changed(declared));
            SemanticExecutionGraphCompilationProvider.compileThrough(plans, changed(declared));
            SemanticExecutionGraphCompilationProvider.compileThrough(plans, declared);
            assertEquals(1, plans.count(), "count");
            assertEquals(1L, plans.hits(), "hits");
            assertEquals(3L, plans.misses(), "misses");
            check(plans.heldBytes() <= Math.max(first, second) + 1, "held bytes stay within the budget");
        });

        suite.run("P3 a plan larger than the budget is compiled and never held", () -> {
            CompiledPlanCache plans = new CompiledPlanCache(0);
            Map<String, Object> declared = sources();
            Map<String, Object> once = SemanticExecutionGraphCompilationProvider.compileThrough(plans, declared);
            Map<String, Object> twice = SemanticExecutionGraphCompilationProvider.compileThrough(plans, declared);
            assertEquals(0, plans.count(), "count");
            assertEquals(2L, plans.misses(), "misses");
            assertJson(once, twice, "once equals twice");
        });

        suite.run("P4 the caller owns what it receives: nothing it does reaches the held plan", () -> {
            CompiledPlanCache plans = new CompiledPlanCache(Long.MAX_VALUE);
            Map<String, Object> declared = sources();
            Map<String, Object> first = SemanticExecutionGraphCompilationProvider.compileThrough(plans, declared);
            Object pristine = copy(first);
            object(first.get("graph")).put("graphId", "graph:mutated-by-the-caller");
            ((List<?>) object(first.get("graph")).get("cells")).clear();
            Map<String, Object> served = SemanticExecutionGraphCompilationProvider.compileThrough(plans, declared);
            assertEquals(1L, plans.hits(), "hits");
            assertJson(pristine, served, "the held plan is untouched");
            object(served.get("graph")).put("graphId", "graph:mutated-again");
            assertJson(pristine, SemanticExecutionGraphCompilationProvider.compileThrough(plans, declared), "served copies are independent");
        });

        suite.run("P1 the fixture compiles to its declared graph digest through the cache", () -> {
            Map<String, Object> fixture = object(Conformance.json(FIXTURE));
            Map<String, Object> compiled = SemanticExecutionGraphCompilationProvider.compileThrough(
                new CompiledPlanCache(Long.MAX_VALUE), object(fixture.get("sources")));
            assertEquals(fixture.get("expectedGraphDigest"), compiled.get("canonicalGraphDigest"), "canonicalGraphDigest");
        });
    }
}
