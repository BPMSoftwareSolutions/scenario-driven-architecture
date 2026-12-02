package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.object;

import java.util.List;
import java.util.Map;
import scenario.kernel.adapters.CompiledPlanCache;
import scenario.kernel.platform.SemanticExecutionGraphCompilationProvider;

/**
 * The compiled-plan cache's caller-ownership rule (P4 of
 * kernel/semantic-authority/execution/compiled-plan-cache.semantic-authority.json).
 * The cache's other rules are the suite conformance/suites/compiled-plan-cache.v1.json,
 * held on every target; what a caller does to a plan it received is not observable
 * through a JSON answer, so it stays here.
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

    public static void register(Conformance suite) {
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
    }
}
