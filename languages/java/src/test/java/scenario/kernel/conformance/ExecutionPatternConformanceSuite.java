package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.expectThrows;
import static scenario.kernel.conformance.Conformance.object;

import java.io.ByteArrayOutputStream;
import java.io.OutputStream;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.net.URI;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BiFunction;
import java.util.function.BooleanSupplier;
import java.util.function.Function;
import javax.tools.FileObject;
import javax.tools.ForwardingJavaFileManager;
import javax.tools.JavaCompiler;
import javax.tools.JavaFileManager;
import javax.tools.JavaFileObject;
import javax.tools.SimpleJavaFileObject;
import javax.tools.StandardJavaFileManager;
import javax.tools.ToolProvider;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.platform.ExecutionPatternResolvers;
import scenario.kernel.platform.ExecutionPatternResolvers.CodegenContext;
import scenario.kernel.platform.ExecutionPatternResolvers.Resolver;

/**
 * Drives the shared execution-pattern parity corpus
 * ({@code conformance/execution-patterns/vectors.v1.json}) through the Java
 * resolvers, together with the in-memory vectors and the resolver-level cases
 * the python suites carry (test_execution_pattern_vectors.py and
 * test_execution_pattern_resolvers.py). The codegen cases compile the emitted
 * Java with the platform compiler and prove it runs to the execute outcome.
 */
public final class ExecutionPatternConformanceSuite {
    private static final String SHARED_VECTORS = "conformance/execution-patterns/vectors.v1.json";
    private static final String CORPUS_TYPE = "execution-pattern-vectors.v1";
    private static final List<String> DISPOSITIONS = List.of("completed", "failed", "rejected", "cancelled");

    private ExecutionPatternConformanceSuite() {}

    public static void main(String[] args) {
        Conformance suite = new Conformance("EXECUTION PATTERN");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) {
        sharedVectors(suite);
        inMemoryVectors(suite);
        executeResolvers(suite);
        codegenResolvers(suite);
    }

    // ------------------------------------------------------------------ vectors

    private static void sharedVectors(Conformance suite) {
        List<Object> vectors;
        try {
            Map<String, Object> corpus = object(Conformance.json(SHARED_VECTORS));
            check(CORPUS_TYPE.equals(corpus.get("corpusType")), SHARED_VECTORS + " must declare " + CORPUS_TYPE);
            vectors = array(corpus.get("vectors"));
            check(!vectors.isEmpty(), "the shared corpus must carry vectors");
        } catch (Exception error) {
            suite.run("shared execution-pattern corpus loads", () -> { throw error; });
            return;
        }
        for (Object item : vectors) {
            Map<String, Object> vector = object(item);
            suite.run("shared:" + vector.get("vectorId"), () -> assertVector(vector));
        }
    }

    private static void inMemoryVectors(Conformance suite) {
        for (Object item : array(JsonDocuments.parse(IN_MEMORY_VECTORS))) {
            Map<String, Object> vector = object(item);
            suite.run("in-memory:" + vector.get("vectorId"), () -> assertVector(vector));
        }
    }

    /** One scripted queue of outcomes per cell, as the python corpus context declares. */
    private static final class CorpusContext implements ExecutionPatternResolvers.Context {
        private final Map<String, Deque<Map<String, Object>>> queues = new HashMap<>();
        private final boolean cancelled;

        CorpusContext(Map<String, Object> stepsByCell, boolean cancelled) {
            this.cancelled = cancelled;
            for (Map.Entry<String, Object> entry : stepsByCell.entrySet()) {
                Deque<Map<String, Object>> queue = new ArrayDeque<>();
                for (Object step : array(entry.getValue())) queue.add(object(step));
                queues.put(entry.getKey(), queue);
            }
        }

        @Override
        public Map<String, Object> step(String cellId, Object input, Map<String, Object> options) {
            Deque<Map<String, Object>> queue = queues.get(cellId);
            if (queue == null || queue.isEmpty()) throw new AssertionError("UNSCRIPTED_STEP: '" + cellId + "'");
            Map<String, Object> scripted = queue.removeFirst();
            Object declared = scripted.get("disposition");
            String disposition = declared == null || "".equals(declared) ? "completed" : String.valueOf(declared);
            check(DISPOSITIONS.contains(disposition), "UNDECLARED_DISPOSITION: '" + disposition + "'");
            Map<String, Object> outcome = new LinkedHashMap<>();
            outcome.put("value", scripted.get("value"));
            outcome.put("disposition", disposition);
            outcome.put("routes", new ArrayList<>());
            if (scripted.containsKey("variant")) outcome.put("variant", scripted.get("variant"));
            return outcome;
        }

        @Override
        public boolean cancelled() {
            return cancelled;
        }
    }

    private static void assertVector(Map<String, Object> vector) {
        String vectorId = String.valueOf(vector.get("vectorId"));
        Map<String, Object> expected = vector.get("expected") == null ? Map.of() : object(vector.get("expected"));
        Object input = vector.get("input");
        boolean cancelled = input instanceof Map<?, ?> map && truthy(map.get("cancelled"));
        Map<String, Object> stepsByCell = vector.get("stepsByCell") == null ? Map.of() : object(vector.get("stepsByCell"));
        CorpusContext context = new CorpusContext(stepsByCell, cancelled);
        Map<String, Object> result;
        try {
            result = ExecutionPatternResolvers.executePattern(object(vector.get("pattern")), input, context);
        } catch (IllegalStateException refusal) {
            Object refused = expected.get("refused");
            check(refused != null, vectorId + ": unexpected refusal " + refusal.getMessage());
            check(String.valueOf(refusal.getMessage()).contains(String.valueOf(refused)),
                vectorId + ": expected refusal " + refused + ", got " + refusal.getMessage());
            return;
        }
        check(!expected.containsKey("refused"), vectorId + ": expected refusal " + expected.get("refused"));
        for (String field : List.of("value", "variant", "disposition", "routes")) {
            if (expected.containsKey(field)) {
                assertJson(expected.get(field), result.get(field), vectorId + ": " + field);
            }
        }
    }

    private static boolean truthy(Object value) {
        if (value == null || Boolean.FALSE.equals(value)) return false;
        if (value instanceof Number number) return number.doubleValue() != 0;
        if (value instanceof String text) return !text.isEmpty();
        if (value instanceof Map<?, ?> map) return !map.isEmpty();
        if (value instanceof List<?> list) return !list.isEmpty();
        return true;
    }

    // ------------------------------------------------------------------ resolver-level cases

    private interface Behavior extends BiFunction<Object, Map<String, Object>, Map<String, Object>> {}

    private static final class FakeContext implements ExecutionPatternResolvers.Context {
        private final Map<String, Behavior> handlers;
        private final BooleanSupplier cancelled;
        final List<Map<String, Object>> calls = new ArrayList<>();

        FakeContext(Map<String, Behavior> handlers) {
            this(handlers, null);
        }

        FakeContext(Map<String, Behavior> handlers, BooleanSupplier cancelled) {
            this.handlers = handlers;
            this.cancelled = cancelled;
        }

        @Override
        public Map<String, Object> step(String cellId, Object input, Map<String, Object> options) {
            Map<String, Object> call = new LinkedHashMap<>();
            call.put("cellId", cellId);
            call.put("input", input);
            call.put("options", options);
            calls.add(call);
            Behavior handler = handlers.get(cellId);
            if (handler == null) throw new AssertionError("UNEXPECTED_STEP: '" + cellId + "'");
            return handler.apply(input, options);
        }

        @Override
        public List<Map<String, Object>> stepMany(List<String> cellIds, Object input) {
            List<Map<String, Object>> outcomes = new ArrayList<>();
            for (String cellId : cellIds) outcomes.add(step(cellId, input, null));
            return outcomes;
        }

        @Override
        public boolean cancelled() {
            return cancelled != null && cancelled.getAsBoolean();
        }

        List<Object> cells() {
            List<Object> cells = new ArrayList<>();
            for (Map<String, Object> call : calls) cells.add(call.get("cellId"));
            return cells;
        }

        List<Object> inputs() {
            List<Object> inputs = new ArrayList<>();
            for (Map<String, Object> call : calls) inputs.add(call.get("input"));
            return inputs;
        }
    }

    private static Map<String, Object> out(Object value) {
        return ExecutionPatternResolvers.outcome(value, null, "completed", List.of());
    }

    private static Map<String, Object> out(Object value, String variant) {
        return ExecutionPatternResolvers.outcome(value, variant, "completed", List.of());
    }

    private static Map<String, Object> out(Object value, String variant, String disposition) {
        return ExecutionPatternResolvers.outcome(value, variant, disposition, List.of());
    }

    private static Map<String, Object> out(Object value, String variant, String disposition, List<String> routes) {
        return ExecutionPatternResolvers.outcome(value, variant, disposition, routes);
    }

    /** An ordered JSON object from alternating keys and values. */
    private static Map<String, Object> obj(Object... members) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (int index = 0; index < members.length; index += 2) result.put((String) members[index], members[index + 1]);
        return result;
    }

    private static List<Object> list(Object... items) {
        return new ArrayList<>(List.of(items));
    }

    private static Map<String, Object> pattern(String patternType, Object... fields) {
        Map<String, Object> instance = obj(
            "patternId", "pattern:" + patternType,
            "patternType", patternType,
            "participantCellIds", list(),
            "inputContractId", "input.v1",
            "outputContractId", "output.v1",
            "decisions", list(),
            "invariants", list(),
            "dataRefs", list());
        instance.putAll(obj(fields));
        return instance;
    }

    private static Map<String, Behavior> handlers(Object... pairs) {
        Map<String, Behavior> result = new LinkedHashMap<>();
        for (int index = 0; index < pairs.length; index += 2) result.put((String) pairs[index], (Behavior) pairs[index + 1]);
        return result;
    }

    private static long number(Object value) {
        return ((Number) value).longValue();
    }

    private static Map<String, Object> recurrence(List<Object> continuations, int maximum, String policy) {
        return obj("continuationVariants", continuations, "stopVariant", "STOP", "maximumIterations", maximum,
            "cancellationPolicy", policy);
    }

    private static Map<String, Object> forEach(String path, int maximum) {
        return obj("collectionValuePath", path, "elementContractId", "case.v1", "maximumIterations", maximum,
            "bodyCellId", "cell:body");
    }

    private static Map<String, Object> decomposition() {
        return obj("entryCellIds", list("cell:enter"), "exitCellIds", list("cell:exit"),
            "returnBindingAuthorityId", "binding:return:parent");
    }

    private static void refuses(String code, Conformance.Case body) {
        IllegalStateException error = expectThrows(IllegalStateException.class, body, "expected " + code);
        check(String.valueOf(error.getMessage()).contains(code), "expected " + code + ", got " + error.getMessage());
    }

    private static void executeResolvers(Conformance suite) {
        suite.run("registers one execute-mode resolver per pattern type", () -> {
            List<Object> types = new ArrayList<>();
            for (Resolver resolver : ExecutionPatternResolvers.EXECUTION_PATTERN_RESOLVERS) {
                types.add(resolver.patternType());
                assertEquals("execute", resolver.mode(), resolver.patternType() + " mode");
                check(resolver.execute() != null, resolver.patternType() + " execute");
            }
            assertJson(list("sequence", "selection", "broadcast", "join", "recurrence", "return", "failure",
                "cancellation", "decomposition", "for-each"), types, "resolver order");
            assertEquals(new java.util.HashSet<>(types), ExecutionPatternResolvers.resolversByType().keySet(), "registry keys");
        });

        suite.run("sequence threads input through every participant and returns the last outcome", () -> {
            FakeContext context = new FakeContext(handlers(
                "cell:first", (Behavior) (value, options) -> out(number(value) + 1, "NEXT", "completed", List.of("route:first")),
                "cell:second", (Behavior) (value, options) -> out(number(value) * 2, "NEXT")));
            Map<String, Object> result = ExecutionPatternResolvers.SEQUENCE.apply(
                pattern("sequence", "participantCellIds", list("cell:first", "cell:second")), 1L, context);
            assertJson(out(4, "NEXT"), result, "outcome");
            assertJson(list("cell:first", "cell:second"), context.cells(), "cells");
            assertJson(list(1, 2), context.inputs(), "inputs");
        });

        for (String disposition : List.of("failed", "rejected", "cancelled")) {
            suite.run("sequence stops at a non-completed outcome (" + disposition + ")", () -> {
                FakeContext context = new FakeContext(handlers(
                    "cell:first", (Behavior) (value, options) -> out(value, "NEXT"),
                    "cell:stop", (Behavior) (value, options) -> out(obj("code", "STOPPED"), "FAILURE", disposition),
                    "cell:unreached", (Behavior) (value, options) -> out("unreached")));
                Map<String, Object> result = ExecutionPatternResolvers.SEQUENCE.apply(
                    pattern("sequence", "participantCellIds", list("cell:first", "cell:stop", "cell:unreached")), "seed", context);
                assertJson(out(obj("code", "STOPPED"), "FAILURE", disposition), result, "outcome");
                assertJson(list("cell:first", "cell:stop"), context.cells(), "cells");
            });
        }

        suite.run("selection dispatches on the routed variant and carries the route id", () -> {
            FakeContext context = new FakeContext(handlers(
                "cell:route", (Behavior) (value, options) -> out(obj("request", "x"), "ADMIT"),
                "cell:admit", (Behavior) (value, options) -> out(obj("admitted", true), "SUCCESS")));
            Map<String, Object> instance = pattern("selection",
                "participantCellIds", list("cell:route", "cell:admit", "cell:hold"),
                "decisions", list(obj("field", "cell:admit", "values", list("ADMIT")),
                    obj("field", "cell:hold", "values", list("HOLD"), "default", true)));
            Map<String, Object> result = ExecutionPatternResolvers.SELECTION.apply(instance, obj("request", "x"), context);
            assertJson(out(obj("admitted", true), "SUCCESS", "completed", List.of("cell:admit")), result, "outcome");
            assertJson(list("cell:route", "cell:admit"), context.cells(), "cells");
            assertJson(obj("request", "x"), context.calls.get(1).get("input"), "branch input");
        });

        suite.run("selection uses the declared default when no variant matches", () -> {
            FakeContext context = new FakeContext(handlers(
                "cell:route", (Behavior) (value, options) -> out(obj("request", "x"), "OTHER"),
                "cell:hold", (Behavior) (value, options) -> out(obj("held", true), "SUCCESS")));
            Map<String, Object> instance = pattern("selection",
                "participantCellIds", list("cell:route", "cell:admit", "cell:hold"),
                "decisions", list(obj("field", "cell:admit", "values", list("ADMIT")),
                    obj("field", "cell:hold", "values", list("HOLD"), "default", true)));
            Map<String, Object> result = ExecutionPatternResolvers.SELECTION.apply(instance, obj("request", "x"), context);
            assertJson(out(obj("held", true), "SUCCESS", "completed", List.of("cell:hold")), result, "outcome");
            assertJson(list("cell:route", "cell:hold"), context.cells(), "cells");
        });

        suite.run("selection uses the declared default decision id", () -> {
            FakeContext context = new FakeContext(handlers("cell:route", (Behavior) (value, options) -> out(obj(), "OTHER")));
            Map<String, Object> instance = pattern("selection",
                "participantCellIds", list("cell:route"),
                "decisions", list(obj("field", "route:left", "values", list("LEFT")),
                    obj("field", "route:right", "values", list("RIGHT"))),
                "selection", obj("defaultDecisionId", "route:right"));
            Map<String, Object> result = ExecutionPatternResolvers.SELECTION.apply(instance, obj(), context);
            assertJson(out(obj(), "OTHER", "completed", List.of("route:right")), result, "outcome");
            assertEquals(1, context.calls.size(), "calls");
        });

        suite.run("selection refuses an unmatched decision without a declared default", () -> {
            FakeContext context = new FakeContext(handlers("cell:route", (Behavior) (value, options) -> out(obj(), "OTHER")));
            Map<String, Object> instance = pattern("selection",
                "participantCellIds", list("cell:route"),
                "decisions", list(obj("field", "cell:admit", "values", list("ADMIT"))));
            refuses("SELECTION_BRANCH_UNMATCHED", () -> ExecutionPatternResolvers.SELECTION.apply(instance, obj(), context));
        });

        suite.run("selection returns a non-completed selector outcome without dispatching", () -> {
            Map<String, Object> rejected = out(obj("code", "NO"), "INPUT_REJECTED", "rejected");
            FakeContext context = new FakeContext(handlers("cell:route", (Behavior) (value, options) -> rejected));
            Map<String, Object> instance = pattern("selection",
                "participantCellIds", list("cell:route", "cell:admit"),
                "decisions", list(obj("field", "cell:admit", "values", list("ADMIT"))));
            Map<String, Object> result = ExecutionPatternResolvers.SELECTION.apply(instance, obj(), context);
            check(result == rejected, "the selector outcome is returned as is");
            assertEquals(1, context.calls.size(), "calls");
        });

        suite.run("broadcast steps every participant with the same input and folds the values", () -> {
            FakeContext context = new FakeContext(handlers(
                "cell:a", (Behavior) (value, options) -> {
                    Map<String, Object> next = new LinkedHashMap<>(object(value));
                    next.put("a", 1);
                    return out(next, "SUCCESS", "completed", List.of("route:a"));
                },
                "cell:b", (Behavior) (value, options) -> {
                    Map<String, Object> next = new LinkedHashMap<>(object(value));
                    next.put("b", 2);
                    return out(next, "SUCCESS", "completed", List.of("route:b"));
                }));
            Map<String, Object> result = ExecutionPatternResolvers.BROADCAST.apply(
                pattern("broadcast", "participantCellIds", list("cell:a", "cell:b")), obj("seed", 0), context);
            assertJson(out(list(obj("seed", 0, "a", 1), obj("seed", 0, "b", 2)), null, "completed",
                List.of("route:a", "route:b")), result, "outcome");
            assertJson(list(obj("seed", 0), obj("seed", 0)), context.inputs(), "inputs");
        });

        suite.run("join buffers required slots and steps the join cell with the sorted buffer", () -> {
            FakeContext context = new FakeContext(handlers(
                "cell:leg-b", (Behavior) (value, options) -> out(2),
                "cell:leg-a", (Behavior) (value, options) -> out(1),
                "cell:join", (Behavior) (value, options) -> out(obj("joined", value))));
            Map<String, Object> instance = pattern("join",
                "participantCellIds", list("cell:leg-b", "cell:leg-a"),
                "join", obj("policy", "all-required", "requiredSlotIds", list("b", "a"), "joinCellId", "cell:join"));
            Map<String, Object> result = ExecutionPatternResolvers.JOIN.apply(instance, "input", context);
            assertJson(list("cell:leg-b", "cell:leg-a", "cell:join"), context.cells(), "cells");
            assertJson(obj("a", 1, "b", 2), context.calls.get(2).get("input"), "join input");
            assertJson(list("a", "b"), new ArrayList<>(object(context.calls.get(2).get("input")).keySet()), "sorted slots");
            assertJson(out(obj("joined", obj("a", 1, "b", 2))), result, "outcome");
        });

        suite.run("join steps the join cell with walker-buffered slot values", () -> {
            FakeContext context = new FakeContext(handlers("cell:join", (Behavior) (value, options) -> out(obj("joined", value))));
            Map<String, Object> instance = pattern("join",
                "participantCellIds", list(),
                "join", obj("policy", "all-required", "requiredSlotIds", list("a", "b"), "joinCellId", "cell:join",
                    "slotValues", obj("b", 2, "a", 1)));
            Map<String, Object> result = ExecutionPatternResolvers.JOIN.apply(instance, obj("a", 1, "b", 2), context);
            assertJson(list("cell:join"), context.cells(), "cells");
            assertJson(obj("a", 1, "b", 2), context.calls.get(0).get("input"), "join input");
            assertJson(list("a", "b"), new ArrayList<>(object(context.calls.get(0).get("input")).keySet()), "sorted slots");
            assertJson(out(obj("joined", obj("a", 1, "b", 2))), result, "outcome");
        });

        suite.run("join refuses when the instance declares no join", () -> {
            FakeContext context = new FakeContext(handlers("cell:leg", (Behavior) (value, options) -> out(7)));
            refuses("JOIN_INPUT_UNSATISFIED", () -> ExecutionPatternResolvers.JOIN.apply(
                pattern("join", "participantCellIds", list("cell:leg")), "input", context));
            assertEquals(0, context.calls.size(), "calls");
        });

        suite.run("join refuses when the declared join carries no join cell", () -> {
            FakeContext context = new FakeContext(handlers("cell:leg", (Behavior) (value, options) -> out(7)));
            refuses("JOIN_INPUT_UNSATISFIED", () -> ExecutionPatternResolvers.JOIN.apply(
                pattern("join", "participantCellIds", list("cell:leg"),
                    "join", obj("policy", "all-required", "requiredSlotIds", list("value"))), "input", context));
            assertEquals(0, context.calls.size(), "calls");
        });

        suite.run("join excludes the declared join cell from its legs", () -> {
            FakeContext context = new FakeContext(handlers(
                "cell:leg", (Behavior) (value, options) -> out(7),
                "cell:join", (Behavior) (value, options) -> out(value)));
            Map<String, Object> result = ExecutionPatternResolvers.JOIN.apply(pattern("join",
                "participantCellIds", list("cell:leg", "cell:join"),
                "join", obj("policy", "all-required", "requiredSlotIds", list("value"), "joinCellId", "cell:join")),
                "input", context);
            assertJson(out(obj("value", 7)), result, "outcome");
            assertJson(list("cell:leg", "cell:join"), context.cells(), "cells");
        });

        suite.run("join first-admitted admits the first completed leg and ignores later legs", () -> {
            FakeContext context = new FakeContext(handlers(
                "cell:first", (Behavior) (value, options) -> out("first"),
                "cell:second", (Behavior) (value, options) -> out("second"),
                "cell:join", (Behavior) (value, options) -> out(value)));
            Map<String, Object> result = ExecutionPatternResolvers.JOIN.apply(pattern("join",
                "participantCellIds", list("cell:first", "cell:second"),
                "join", obj("policy", "first-admitted", "requiredSlotIds", list("first", "second"), "joinCellId", "cell:join")),
                "input", context);
            assertJson(out(obj("first", "first")), result, "outcome");
            assertJson(list("cell:first", "cell:join"), context.cells(), "cells");
        });

        suite.run("join first-admitted returns a non-completed first arrival", () -> {
            Map<String, Object> rejected = out(obj(), "INPUT_REJECTED", "rejected");
            FakeContext context = new FakeContext(handlers(
                "cell:first", (Behavior) (value, options) -> rejected,
                "cell:second", (Behavior) (value, options) -> out("second"),
                "cell:join", (Behavior) (value, options) -> out(value)));
            Map<String, Object> result = ExecutionPatternResolvers.JOIN.apply(pattern("join",
                "participantCellIds", list("cell:first", "cell:second"),
                "join", obj("policy", "first-admitted", "requiredSlotIds", list("first", "second"), "joinCellId", "cell:join")),
                "input", context);
            check(result == rejected, "the first arrival is returned as is");
            assertJson(list("cell:first"), context.cells(), "cells");
        });

        suite.run("join refuses a required slot that no leg delivers", () -> {
            FakeContext context = new FakeContext(handlers(
                "cell:leg", (Behavior) (value, options) -> out(1),
                "cell:join", (Behavior) (value, options) -> out("unreached")));
            refuses("JOIN_INPUT_UNSATISFIED", () -> ExecutionPatternResolvers.JOIN.apply(pattern("join",
                "participantCellIds", list("cell:leg"),
                "join", obj("policy", "all-required", "requiredSlotIds", list("a", "b"), "joinCellId", "cell:join")),
                "input", context));
            assertJson(list("cell:leg"), context.cells(), "cells");
        });

        suite.run("join returns a non-completed leg outcome", () -> {
            Map<String, Object> rejected = out(obj(), "INPUT_REJECTED", "rejected");
            FakeContext context = new FakeContext(handlers(
                "cell:leg", (Behavior) (value, options) -> rejected,
                "cell:join", (Behavior) (value, options) -> out("unreached")));
            Map<String, Object> result = ExecutionPatternResolvers.JOIN.apply(pattern("join",
                "participantCellIds", list("cell:leg"),
                "join", obj("policy", "all-required", "requiredSlotIds", list("a"), "joinCellId", "cell:join")),
                "input", context);
            check(result == rejected, "the leg outcome is returned as is");
            assertJson(list("cell:leg"), context.cells(), "cells");
        });

        suite.run("recurrence loops on the continuation variant until the stop variant", () -> {
            FakeContext context = new FakeContext(handlers("cell:loop", (Behavior) (value, options) -> {
                long count = number(object(value).get("count"));
                return out(obj("count", count + 1), count < 2 ? "CONTINUE" : "STOP");
            }));
            Map<String, Object> result = ExecutionPatternResolvers.RECURRENCE.apply(pattern("recurrence",
                "participantCellIds", list("cell:loop"),
                "recurrence", recurrence(list("CONTINUE"), 3, "immediate")), obj("count", 0), context);
            assertJson(out(obj("count", 3), "STOP"), result, "outcome");
            List<Object> counts = new ArrayList<>();
            for (Object input : context.inputs()) counts.add(object(input).get("count"));
            assertJson(list(0, 1, 2), counts, "iteration inputs");
        });

        suite.run("recurrence continues on every declared continuation variant", () -> {
            List<String> variants = List.of("RETRY", "REGENERATE", "STOP");
            FakeContext context = new FakeContext(handlers("cell:loop", (Behavior) (value, options) -> {
                int index = (int) number(object(value).get("step"));
                return out(obj("step", index + 1), variants.get(index));
            }));
            Map<String, Object> result = ExecutionPatternResolvers.RECURRENCE.apply(pattern("recurrence",
                "participantCellIds", list("cell:loop"),
                "recurrence", recurrence(list("RETRY", "REGENERATE"), 5, "immediate")), obj("step", 0), context);
            assertJson(out(obj("step", 3), "STOP"), result, "outcome");
            assertEquals(3, context.calls.size(), "calls");
        });

        suite.run("recurrence throws RECURRENCE_BOUND_EXCEEDED past the declared maximum", () -> {
            FakeContext context = new FakeContext(handlers("cell:loop", (Behavior) (value, options) ->
                out(obj("count", number(object(value).get("count")) + 1), "CONTINUE")));
            refuses("RECURRENCE_BOUND_EXCEEDED", () -> ExecutionPatternResolvers.RECURRENCE.apply(pattern("recurrence",
                "participantCellIds", list("cell:loop"),
                "recurrence", recurrence(list("CONTINUE"), 3, "immediate")), obj("count", 0), context));
            assertEquals(4, context.calls.size(), "calls");
        });

        for (String policy : List.of("immediate", "route-cancelled")) {
            suite.run("recurrence " + policy + " cancellation stops at the iteration boundary", () -> {
                AtomicBoolean cancelled = new AtomicBoolean(false);
                FakeContext context = new FakeContext(handlers("cell:loop", (Behavior) (value, options) -> {
                    cancelled.set(true);
                    return out(obj("count", 1), "CONTINUE");
                }), cancelled::get);
                Map<String, Object> result = ExecutionPatternResolvers.RECURRENCE.apply(pattern("recurrence",
                    "participantCellIds", list("cell:loop"),
                    "recurrence", recurrence(list("CONTINUE"), 3, policy)), obj("count", 0), context);
                assertJson(out(obj("count", 1), "CANCELLED", "cancelled"), result, "outcome");
                assertEquals(1, context.calls.size(), "calls");
            });
        }

        suite.run("recurrence complete-current finishes the current iteration before cancelling", () -> {
            FakeContext context = new FakeContext(handlers("cell:loop", (Behavior) (value, options) ->
                out(obj("count", 9), "STOP")), () -> true);
            Map<String, Object> result = ExecutionPatternResolvers.RECURRENCE.apply(pattern("recurrence",
                "participantCellIds", list("cell:loop"),
                "recurrence", recurrence(list("CONTINUE"), 3, "complete-current")), obj("count", 0), context);
            assertJson(out(obj("count", 9), "CANCELLED", "cancelled"), result, "outcome");
            assertEquals(1, context.calls.size(), "calls");
        });

        suite.run("return propagates a stepped outcome to the parent scope", () -> {
            FakeContext context = new FakeContext(handlers("cell:exit", (Behavior) (value, options) ->
                out(obj("done", true), "STOP", "completed", List.of("route:exit"))));
            Map<String, Object> result = ExecutionPatternResolvers.RETURN.apply(
                pattern("return", "participantCellIds", list("cell:exit")), "child", context);
            assertJson(out(obj("done", true), "STOP", "completed", List.of("route:exit")), result, "outcome");
            assertEquals(1, context.calls.size(), "calls");
        });

        suite.run("return propagates an already resolved outcome without stepping", () -> {
            FakeContext context = new FakeContext(handlers());
            Map<String, Object> source = out(obj("done", true), "STOP", "completed", List.of("route:exit"));
            Map<String, Object> result = ExecutionPatternResolvers.RETURN.apply(
                pattern("return", "participantCellIds", list("cell:exit")), source, context);
            assertJson(out(obj("done", true), "STOP", "completed", List.of("route:exit")), result, "outcome");
            assertEquals(0, context.calls.size(), "calls");
        });

        suite.run("failure disposes the source outcome as failed with its value and variant", () -> {
            FakeContext context = new FakeContext(handlers("cell:source", (Behavior) (value, options) ->
                out(obj("code", "CELL_EXECUTION_FAILED"), "FAILURE", "rejected", List.of("route:failure"))));
            Map<String, Object> result = ExecutionPatternResolvers.FAILURE.apply(
                pattern("failure", "participantCellIds", list("cell:source")), "input", context);
            assertJson(out(obj("code", "CELL_EXECUTION_FAILED"), "FAILURE", "failed", List.of("route:failure")), result, "outcome");
        });

        suite.run("cancellation produces a cancelled outcome carrying the source value", () -> {
            FakeContext context = new FakeContext(handlers("cell:source", (Behavior) (value, options) ->
                out(obj("work", "stopped"), "STOP", "completed", List.of("route:cancel"))));
            Map<String, Object> result = ExecutionPatternResolvers.CANCELLATION.apply(
                pattern("cancellation", "participantCellIds", list("cell:source")), "input", context);
            assertJson(out(obj("work", "stopped"), "CANCELLED", "cancelled", List.of("route:cancel")), result, "outcome");
        });

        suite.run("decomposition steps the exit cells and propagates the return outcome", () -> {
            FakeContext context = new FakeContext(handlers("cell:exit", (Behavior) (value, options) ->
                out(obj("done", true), "STOP", "completed", List.of("route:exit"))));
            Map<String, Object> result = ExecutionPatternResolvers.DECOMPOSITION.apply(pattern("decomposition",
                "participantCellIds", list("cell:exit"), "decomposition", decomposition()), "child", context);
            assertJson(out(obj("done", true), "STOP", "completed", List.of("route:exit")), result, "outcome");
            assertJson(list("cell:exit"), context.cells(), "cells");
        });

        suite.run("decomposition propagates an already resolved outcome without stepping", () -> {
            FakeContext context = new FakeContext(handlers());
            Map<String, Object> source = out(obj("done", true), "STOP", "completed", List.of("route:exit"));
            Map<String, Object> result = ExecutionPatternResolvers.DECOMPOSITION.apply(pattern("decomposition",
                "participantCellIds", list("cell:exit"), "decomposition", decomposition()), source, context);
            assertJson(out(obj("done", true), "STOP", "completed", List.of("route:exit")), result, "outcome");
            assertEquals(0, context.calls.size(), "calls");
        });

        suite.run("decomposition returns a non-completed exit outcome", () -> {
            Map<String, Object> rejected = out(obj("code", "NO"), "INPUT_REJECTED", "rejected");
            FakeContext context = new FakeContext(handlers("cell:exit", (Behavior) (value, options) -> rejected));
            Map<String, Object> result = ExecutionPatternResolvers.DECOMPOSITION.apply(pattern("decomposition",
                "participantCellIds", list("cell:exit"), "decomposition", decomposition()), "child", context);
            assertJson(rejected, result, "outcome");
            assertJson(list("cell:exit"), context.cells(), "cells");
        });

        suite.run("decomposition refuses a missing binding", () -> {
            FakeContext context = new FakeContext(handlers());
            refuses("DECOMPOSITION_BINDING_MISSING", () ->
                ExecutionPatternResolvers.DECOMPOSITION.apply(pattern("decomposition"), "child", context));
            assertEquals(0, context.calls.size(), "calls");
        });

        suite.run("recurrence refuses a missing recurrence declaration", () -> {
            FakeContext context = new FakeContext(handlers());
            refuses("RECURRENCE_BOUND_EXCEEDED", () -> ExecutionPatternResolvers.RECURRENCE.apply(
                pattern("recurrence", "participantCellIds", list("cell:loop")), "input", context));
            assertEquals(0, context.calls.size(), "calls");
        });

        suite.run("for-each refuses a missing for-each declaration", () -> {
            FakeContext context = new FakeContext(handlers());
            refuses("FOR_EACH_BOUND_EXCEEDED", () -> ExecutionPatternResolvers.FOR_EACH.apply(
                pattern("for-each", "participantCellIds", list("cell:body")), "input", context));
            assertEquals(0, context.calls.size(), "calls");
        });

        suite.run("for-each folds a declared collection with its fold index per element", () -> {
            FakeContext context = new FakeContext(handlers("cell:body", (Behavior) (element, options) ->
                out(obj("doubled", number(object(element).get("value")) * 2, "step", options.get("iterationId")))));
            Map<String, Object> result = ExecutionPatternResolvers.FOR_EACH.apply(pattern("for-each",
                "participantCellIds", list("cell:body"), "forEach", forEach("/nested/cases", 4)),
                obj("nested", obj("cases", list(obj("value", 1), obj("value", 2)))), context);
            assertJson(out(list(obj("doubled", 2, "step", "fold:0"), obj("doubled", 4, "step", "fold:1")), "SUCCESS"),
                result, "outcome");
            assertJson(list(obj("value", 1), obj("value", 2)), context.inputs(), "inputs");
            List<Object> options = new ArrayList<>();
            for (Map<String, Object> call : context.calls) options.add(call.get("options"));
            assertJson(list(obj("iterationId", "fold:0"), obj("iterationId", "fold:1")), options, "options");
        });

        suite.run("for-each uses the structured collection path over declared data refs", () -> {
            FakeContext context = new FakeContext(handlers("cell:body", (Behavior) (element, options) -> out(number(element) * 2)));
            Map<String, Object> result = ExecutionPatternResolvers.FOR_EACH.apply(pattern("for-each",
                "participantCellIds", list("cell:body"), "dataRefs", list("/other"), "forEach", forEach("/cases", 2)),
                obj("cases", list(1L, 2L), "other", list(9L)), context);
            assertJson(out(list(2, 4), "SUCCESS"), result, "outcome");
        });

        suite.run("for-each reads escaped JSON pointer segments like the scheduler", () -> {
            FakeContext context = new FakeContext(handlers("cell:body", (Behavior) (element, options) -> out(number(element) * 10)));
            Map<String, Object> result = ExecutionPatternResolvers.FOR_EACH.apply(pattern("for-each",
                "participantCellIds", list("cell:body"), "forEach", forEach("/a~1b/cases", 2)),
                obj("a/b", obj("cases", list(1L, 2L))), context);
            assertJson(out(list(10, 20), "SUCCESS"), result, "outcome");
        });

        suite.run("for-each refuses a collection that is not an array", () -> {
            FakeContext context = new FakeContext(handlers("cell:body", (Behavior) (element, options) -> out("unreached")));
            Map<String, Object> result = ExecutionPatternResolvers.FOR_EACH.apply(pattern("for-each",
                "participantCellIds", list("cell:body"), "forEach", forEach("/cases", 4)),
                obj("cases", "not-an-array"), context);
            assertJson(out(obj("code", "FOR_EACH_COLLECTION_REJECTED", "path", "/cases"), "FAILURE", "failed"), result, "outcome");
            assertEquals(0, context.calls.size(), "calls");
        });

        suite.run("for-each throws FOR_EACH_BOUND_EXCEEDED when the collection exceeds the declared bound", () -> {
            FakeContext context = new FakeContext(handlers("cell:body", (Behavior) (element, options) -> out("unreached")));
            refuses("FOR_EACH_BOUND_EXCEEDED", () -> ExecutionPatternResolvers.FOR_EACH.apply(pattern("for-each",
                "participantCellIds", list("cell:body"), "forEach", forEach("/cases", 2)),
                obj("cases", list(1L, 2L, 3L)), context));
            assertEquals(0, context.calls.size(), "calls");
        });

        suite.run("executePattern dispatches and refuses undeclared pattern types", () -> {
            FakeContext context = new FakeContext(handlers("cell:a", (Behavior) (value, options) -> out(value)));
            Map<String, Object> result = ExecutionPatternResolvers.executePattern(
                pattern("sequence", "participantCellIds", list("cell:a")), 2L, context);
            assertJson(out(2), result, "outcome");
            refuses("UNDECLARED_EXECUTION_PATTERN", () -> ExecutionPatternResolvers.executePattern(
                pattern("teleport", "participantCellIds", list("cell:a")), 2L, context));
        });
    }

    // ------------------------------------------------------------------ codegen cases

    private static final CodegenContext JAVA = new CodegenContext("java",
        cellId -> "operations.get(" + ExecutionPatternResolvers.literal(cellId) + ")");

    private static Map<String, Function<Object, Map<String, Object>>> operations(Object... pairs) {
        Map<String, Function<Object, Map<String, Object>>> result = new LinkedHashMap<>();
        for (int index = 0; index < pairs.length; index += 2) {
            @SuppressWarnings("unchecked")
            Function<Object, Map<String, Object>> operation = (Function<Object, Map<String, Object>>) pairs[index + 1];
            result.put((String) pairs[index], operation);
        }
        return result;
    }

    private static Function<Object, Map<String, Object>> op(Function<Object, Map<String, Object>> operation) {
        return operation;
    }

    private static void codegenResolvers(Conformance suite) {
        suite.run("registers one codegen resolver for sequence, selection and recurrence", () -> {
            List<Object> types = new ArrayList<>();
            for (ExecutionPatternResolvers.CodegenResolver resolver : ExecutionPatternResolvers.CODEGEN_EXECUTION_PATTERN_RESOLVERS) {
                types.add(resolver.patternType());
                assertEquals("codegen", resolver.mode(), resolver.patternType() + " mode");
                check(resolver.emit() != null, resolver.patternType() + " emit");
            }
            assertJson(list("sequence", "selection", "recurrence"), types, "codegen order");
        });

        suite.run("sequence codegen emits a chain that runs to the execute outcome", () -> {
            Map<String, Object> instance = pattern("sequence", "participantCellIds", list("cell:first", "cell:second"));
            String emitted = ExecutionPatternResolvers.CODEGEN_SEQUENCE.apply(instance, JAVA);
            check(emitted.contains("outcome = operations.get(\"cell:first\").apply(current);"), "first step emitted");
            check(emitted.contains("outcome = operations.get(\"cell:second\").apply(current);"), "second step emitted");
            Map<String, Object> executed = ExecutionPatternResolvers.SEQUENCE.apply(instance, 1L, new FakeContext(handlers(
                "cell:first", (Behavior) (value, options) -> out(number(value) + 1, "NEXT", "completed", List.of("route:first")),
                "cell:second", (Behavior) (value, options) -> out(number(value) * 2, "NEXT"))));
            Object compiled = EmittedPattern.compile(emitted).run(1L, operations(
                "cell:first", op(value -> out(number(value) + 1, "NEXT", "completed", List.of("route:first"))),
                "cell:second", op(value -> out(number(value) * 2, "NEXT"))), null);
            assertJson(executed, compiled, "compiled equals executed");
            assertJson(out(4, "NEXT"), compiled, "outcome");
        });

        suite.run("selection codegen emits a branch chain with the declared default and matches execute", () -> {
            Map<String, Object> instance = pattern("selection",
                "participantCellIds", list("cell:route", "cell:admit", "cell:hold"),
                "decisions", list(obj("field", "cell:admit", "values", list("ADMIT")),
                    obj("field", "cell:hold", "values", list("HOLD"))),
                "selection", obj("defaultDecisionId", "cell:hold"));
            String emitted = ExecutionPatternResolvers.CODEGEN_SELECTION.apply(instance, JAVA);
            check(emitted.contains("if (\"ADMIT\".equals(routedVariant)) {"), "admit arm emitted");
            check(emitted.contains("} else {"), "default arm emitted");
            EmittedPattern run = EmittedPattern.compile(emitted);
            Map<String, Object> executed = ExecutionPatternResolvers.SELECTION.apply(instance, obj("request", "x"), new FakeContext(handlers(
                "cell:route", (Behavior) (value, options) -> out(value, "ADMIT"),
                "cell:admit", (Behavior) (value, options) -> out(obj("admitted", true), "SUCCESS"),
                "cell:hold", (Behavior) (value, options) -> out(obj("held", true), "SUCCESS"))));
            Object compiled = run.run(obj("request", "x"), operations(
                "cell:route", op(value -> out(value, "ADMIT")),
                "cell:admit", op(value -> out(obj("admitted", true), "SUCCESS")),
                "cell:hold", op(value -> out(obj("held", true), "SUCCESS"))), null);
            assertJson(executed, compiled, "compiled equals executed");
            assertJson(out(obj("admitted", true), "SUCCESS", "completed", List.of("cell:admit")), compiled, "outcome");
            Object defaulted = run.run(obj("request", "x"), operations(
                "cell:route", op(value -> out(value, "OTHER")),
                "cell:hold", op(value -> out(obj("held", true), "SUCCESS"))), null);
            Map<String, Object> executedDefault = ExecutionPatternResolvers.SELECTION.apply(instance, obj("request", "x"), new FakeContext(handlers(
                "cell:route", (Behavior) (value, options) -> out(value, "OTHER"),
                "cell:hold", (Behavior) (value, options) -> out(obj("held", true), "SUCCESS"))));
            assertJson(executedDefault, defaulted, "defaulted equals executed");
            assertJson(out(obj("held", true), "SUCCESS", "completed", List.of("cell:hold")), defaulted, "default outcome");
        });

        suite.run("selection codegen routes a non-participant decision to the routed outcome", () -> {
            Map<String, Object> instance = pattern("selection",
                "participantCellIds", list("cell:route"),
                "decisions", list(obj("field", "route:right", "values", list("RIGHT"), "default", true)));
            String emitted = ExecutionPatternResolvers.CODEGEN_SELECTION.apply(instance, JAVA);
            Object compiled = EmittedPattern.compile(emitted).run(obj(), operations(
                "cell:route", op(value -> out(obj(), "OTHER"))), null);
            Map<String, Object> executed = ExecutionPatternResolvers.SELECTION.apply(instance, obj(),
                new FakeContext(handlers("cell:route", (Behavior) (value, options) -> out(obj(), "OTHER"))));
            assertJson(executed, compiled, "compiled equals executed");
            assertJson(out(obj(), "OTHER", "completed", List.of("route:right")), compiled, "outcome");
        });

        suite.run("selection codegen refuses emit without a routing participant and raises without a default", () -> {
            refuses("SELECTION_BRANCH_UNMATCHED", () -> ExecutionPatternResolvers.CODEGEN_SELECTION.apply(
                pattern("selection", "participantCellIds", list()), JAVA));
            Map<String, Object> instance = pattern("selection",
                "participantCellIds", list("cell:route"),
                "decisions", list(obj("field", "cell:admit", "values", list("ADMIT"))));
            EmittedPattern run = EmittedPattern.compile(ExecutionPatternResolvers.CODEGEN_SELECTION.apply(instance, JAVA));
            refuses("SELECTION_BRANCH_UNMATCHED", () -> run.run(obj(), operations(
                "cell:route", op(value -> out(obj(), "OTHER"))), null));
        });

        suite.run("recurrence codegen emits a bounded loop and matches execute", () -> {
            Map<String, Object> instance = pattern("recurrence",
                "participantCellIds", list("cell:loop"), "recurrence", recurrence(list("CONTINUE"), 3, "immediate"));
            String emitted = ExecutionPatternResolvers.CODEGEN_RECURRENCE.apply(instance, JAVA);
            check(emitted.contains("while (true) {"), "loop emitted");
            check(emitted.contains("RECURRENCE_BOUND_EXCEEDED"), "bound emitted");
            Function<Object, Map<String, Object>> loop = value -> {
                long count = number(object(value).get("count"));
                return out(obj("count", count + 1), count < 2 ? "CONTINUE" : "STOP");
            };
            Map<String, Object> executed = ExecutionPatternResolvers.RECURRENCE.apply(instance, obj("count", 0L),
                new FakeContext(handlers("cell:loop", (Behavior) (value, options) -> loop.apply(value))));
            EmittedPattern run = EmittedPattern.compile(emitted);
            Object compiled = run.run(obj("count", 0L), operations("cell:loop", loop), null);
            assertJson(executed, compiled, "compiled equals executed");
            assertJson(out(obj("count", 3), "STOP"), compiled, "outcome");
            refuses("RECURRENCE_BOUND_EXCEEDED", () -> run.run(obj("count", 0L), operations("cell:loop",
                op(value -> out(obj("count", number(object(value).get("count")) + 1), "CONTINUE"))), null));
        });

        suite.run("recurrence codegen honours immediate and complete-current cancellation", () -> {
            Map<String, Object> instance = pattern("recurrence",
                "participantCellIds", list("cell:loop"), "recurrence", recurrence(list("CONTINUE"), 3, "immediate"));
            AtomicBoolean executedState = new AtomicBoolean(false);
            Map<String, Object> executed = ExecutionPatternResolvers.RECURRENCE.apply(instance, obj("count", 0L),
                new FakeContext(handlers("cell:loop", (Behavior) (value, options) -> {
                    executedState.set(true);
                    return out(obj("count", 1), "CONTINUE");
                }), executedState::get));
            AtomicBoolean compiledState = new AtomicBoolean(false);
            Object compiled = EmittedPattern.compile(ExecutionPatternResolvers.CODEGEN_RECURRENCE.apply(instance, JAVA))
                .run(obj("count", 0L), operations("cell:loop", op(value -> {
                    compiledState.set(true);
                    return out(obj("count", 1), "CONTINUE");
                })), compiledState::get);
            assertJson(executed, compiled, "compiled equals executed");
            assertJson(out(obj("count", 1), "CANCELLED", "cancelled"), compiled, "immediate outcome");

            Map<String, Object> current = pattern("recurrence",
                "participantCellIds", list("cell:loop"), "recurrence", recurrence(list("CONTINUE"), 3, "complete-current"));
            Map<String, Object> executedCurrent = ExecutionPatternResolvers.RECURRENCE.apply(current, obj("count", 0L),
                new FakeContext(handlers("cell:loop", (Behavior) (value, options) -> out(obj("count", 9), "STOP")), () -> true));
            Object compiledCurrent = EmittedPattern.compile(ExecutionPatternResolvers.CODEGEN_RECURRENCE.apply(current, JAVA))
                .run(obj("count", 0L), operations("cell:loop", op(value -> out(obj("count", 9), "STOP"))), () -> true);
            assertJson(executedCurrent, compiledCurrent, "compiled equals executed");
            assertJson(out(obj("count", 9), "CANCELLED", "cancelled"), compiledCurrent, "complete-current outcome");
        });

        suite.run("codegen refuses malformed instances and unresolved operation references", () -> {
            refuses("RECURRENCE_BOUND_EXCEEDED", () -> ExecutionPatternResolvers.CODEGEN_RECURRENCE.apply(
                pattern("recurrence", "participantCellIds", list("cell:loop")), JAVA));
            refuses("CODEGEN_OPERATION_REFERENCE_MISSING", () -> ExecutionPatternResolvers.CODEGEN_SEQUENCE.apply(
                pattern("sequence", "participantCellIds", list("cell:first")), new CodegenContext("java", cellId -> "")));
        });
    }

    /** Compiles emitted pattern members into a class with the platform compiler and runs them. */
    private static final class EmittedPattern {
        private static final AtomicInteger SEQUENCE = new AtomicInteger();
        private final Method run;

        private EmittedPattern(Method run) {
            this.run = run;
        }

        static EmittedPattern compile(String emitted) throws Exception {
            String className = "EmittedPattern" + SEQUENCE.incrementAndGet();
            String source = "import java.util.*;\nimport java.util.function.*;\n\npublic final class " + className + " {\n"
                + emitted + "\n}\n";
            JavaCompiler compiler = ToolProvider.getSystemJavaCompiler();
            check(compiler != null, "the platform Java compiler is available (a JDK, not a JRE)");
            Map<String, ByteArrayOutputStream> classes = new HashMap<>();
            StandardJavaFileManager standard = compiler.getStandardFileManager(null, null, null);
            JavaFileManager manager = new ForwardingJavaFileManager<>(standard) {
                @Override
                public JavaFileObject getJavaFileForOutput(Location location, String name, JavaFileObject.Kind kind, FileObject sibling) {
                    return new SimpleJavaFileObject(URI.create("mem:///" + name.replace('.', '/') + kind.extension), kind) {
                        @Override
                        public OutputStream openOutputStream() {
                            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                            classes.put(name, bytes);
                            return bytes;
                        }
                    };
                }
            };
            JavaFileObject unit = new SimpleJavaFileObject(URI.create("string:///" + className + ".java"), JavaFileObject.Kind.SOURCE) {
                @Override
                public CharSequence getCharContent(boolean ignoreEncodingErrors) {
                    return source;
                }
            };
            java.io.StringWriter diagnostics = new java.io.StringWriter();
            boolean compiled = compiler.getTask(diagnostics, manager, null, List.of("--release", "17", "-proc:none"), null, List.of(unit)).call();
            check(compiled, "the emitted pattern compiles: " + diagnostics + "\n" + source);
            ClassLoader loader = new ClassLoader(EmittedPattern.class.getClassLoader()) {
                @Override
                protected Class<?> findClass(String name) throws ClassNotFoundException {
                    ByteArrayOutputStream bytes = classes.get(name);
                    if (bytes == null) throw new ClassNotFoundException(name);
                    byte[] data = bytes.toByteArray();
                    return defineClass(name, data, 0, data.length);
                }
            };
            Class<?> type = loader.loadClass(className);
            return new EmittedPattern(type.getDeclaredMethod("runPattern", Object.class, Map.class, BooleanSupplier.class));
        }

        Object run(Object input, Map<String, Function<Object, Map<String, Object>>> operations, BooleanSupplier cancelled) throws Exception {
            try {
                return run.invoke(null, input, operations, cancelled);
            } catch (InvocationTargetException error) {
                if (error.getCause() instanceof Exception cause) throw cause;
                throw error;
            }
        }
    }

    // ------------------------------------------------------------------ in-memory vectors

    /** The python suite's in-memory vectors (test_execution_pattern_vectors.py IN_MEMORY_VECTORS), verbatim. */
    private static final String IN_MEMORY_VECTORS = """
        [
          {"vectorId": "sequence-threads-every-participant", "pattern": {"patternId": "pattern:sequence", "patternType": "sequence", "participantCellIds": ["cell:first", "cell:second"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": []}, "input": 1, "stepsByCell": {"cell:first": [{"value": 2, "variant": "NEXT"}], "cell:second": [{"value": 4, "variant": "NEXT"}]}, "expected": {"value": 4, "variant": "NEXT", "disposition": "completed", "routes": []}},
          {"vectorId": "selection-dispatches-on-variant", "pattern": {"patternId": "pattern:selection", "patternType": "selection", "participantCellIds": ["cell:route", "cell:admit", "cell:hold"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [{"field": "cell:admit", "values": ["ADMIT"]}, {"field": "cell:hold", "values": ["HOLD"]}], "invariants": [], "dataRefs": []}, "input": {"request": "x"}, "stepsByCell": {"cell:route": [{"value": {"request": "x"}, "variant": "ADMIT"}], "cell:admit": [{"value": {"admitted": true}, "variant": "SUCCESS"}]}, "expected": {"value": {"admitted": true}, "variant": "SUCCESS", "disposition": "completed", "routes": ["cell:admit"]}},
          {"vectorId": "selection-uses-structured-default-decision", "pattern": {"patternId": "pattern:selection", "patternType": "selection", "participantCellIds": ["cell:route"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [{"field": "route:left", "values": ["LEFT"]}, {"field": "route:right", "values": ["RIGHT"]}], "invariants": [], "dataRefs": [], "selection": {"defaultDecisionId": "route:right"}}, "input": {}, "stepsByCell": {"cell:route": [{"value": {}, "variant": "OTHER"}]}, "expected": {"value": {}, "variant": "OTHER", "disposition": "completed", "routes": ["route:right"]}},
          {"vectorId": "selection-refuses-unmatched-decision", "pattern": {"patternId": "pattern:selection", "patternType": "selection", "participantCellIds": ["cell:route"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [{"field": "cell:admit", "values": ["ADMIT"]}], "invariants": [], "dataRefs": []}, "input": {}, "stepsByCell": {"cell:route": [{"value": {}, "variant": "OTHER"}]}, "expected": {"refused": "SELECTION_BRANCH_UNMATCHED"}},
          {"vectorId": "selection-returns-non-completed-router", "pattern": {"patternId": "pattern:selection", "patternType": "selection", "participantCellIds": ["cell:route"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": []}, "input": {}, "stepsByCell": {"cell:route": [{"value": {"code": "NO"}, "variant": "INPUT_REJECTED", "disposition": "rejected"}]}, "expected": {"value": {"code": "NO"}, "variant": "INPUT_REJECTED", "disposition": "rejected", "routes": []}},
          {"vectorId": "broadcast-folds-values", "pattern": {"patternId": "pattern:broadcast", "patternType": "broadcast", "participantCellIds": ["cell:a", "cell:b"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": []}, "input": {"seed": 0}, "stepsByCell": {"cell:a": [{"value": 1}], "cell:b": [{"value": 2}]}, "expected": {"value": [1, 2], "disposition": "completed", "routes": []}},
          {"vectorId": "join-all-required-buffers-slots", "pattern": {"patternId": "pattern:join", "patternType": "join", "participantCellIds": ["cell:leg-b", "cell:leg-a"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": [], "join": {"policy": "all-required", "requiredSlotIds": ["b", "a"], "joinCellId": "cell:join"}}, "input": "input", "stepsByCell": {"cell:leg-b": [{"value": 2}], "cell:leg-a": [{"value": 1}], "cell:join": [{"value": {"joined": true}}]}, "expected": {"value": {"joined": true}, "disposition": "completed", "routes": []}},
          {"vectorId": "join-excludes-the-declared-join-cell-from-its-legs", "pattern": {"patternId": "pattern:join", "patternType": "join", "participantCellIds": ["cell:leg-a", "cell:join"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": [], "join": {"policy": "all-required", "requiredSlotIds": ["a"], "joinCellId": "cell:join"}}, "input": "input", "stepsByCell": {"cell:leg-a": [{"value": 1}], "cell:join": [{"value": {"a": 1}}]}, "expected": {"value": {"a": 1}, "disposition": "completed", "routes": []}},
          {"vectorId": "join-first-admitted-follows-declared-order", "pattern": {"patternId": "pattern:join", "patternType": "join", "participantCellIds": ["cell:first", "cell:second"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": [], "join": {"policy": "first-admitted", "requiredSlotIds": ["first", "second"], "joinCellId": "cell:join"}}, "input": "input", "stepsByCell": {"cell:first": [{"value": "first"}], "cell:second": [{"value": "second"}], "cell:join": [{"value": {"first": "first"}}]}, "expected": {"value": {"first": "first"}, "disposition": "completed", "routes": []}},
          {"vectorId": "join-refuses-an-unsatisfied-required-slot", "pattern": {"patternId": "pattern:join", "patternType": "join", "participantCellIds": ["cell:leg"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": [], "join": {"policy": "all-required", "requiredSlotIds": ["a", "b"], "joinCellId": "cell:join"}}, "input": "input", "stepsByCell": {"cell:leg": [{"value": 1}]}, "expected": {"refused": "JOIN_INPUT_UNSATISFIED"}},
          {"vectorId": "join-steps-the-join-cell-with-walker-buffered-slots", "pattern": {"patternId": "pattern:join", "patternType": "join", "participantCellIds": [], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": [], "join": {"policy": "all-required", "requiredSlotIds": ["a", "b"], "joinCellId": "cell:join", "slotValues": {"b": 2, "a": 1}}}, "input": {"a": 1, "b": 2}, "stepsByCell": {"cell:join": [{"value": {"joined": true}}]}, "expected": {"value": {"joined": true}, "disposition": "completed", "routes": []}},
          {"vectorId": "recurrence-loops-until-the-stop-variant", "pattern": {"patternId": "pattern:recurrence", "patternType": "recurrence", "participantCellIds": ["cell:loop"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": [], "recurrence": {"continuationVariants": ["CONTINUE"], "stopVariant": "STOP", "maximumIterations": 3, "cancellationPolicy": "immediate"}}, "input": {"count": 0}, "stepsByCell": {"cell:loop": [{"value": {"count": 1}, "variant": "CONTINUE"}, {"value": {"count": 2}, "variant": "STOP"}]}, "expected": {"value": {"count": 2}, "variant": "STOP", "disposition": "completed", "routes": []}},
          {"vectorId": "recurrence-refuses-past-the-declared-bound", "pattern": {"patternId": "pattern:recurrence", "patternType": "recurrence", "participantCellIds": ["cell:loop"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": [], "recurrence": {"continuationVariants": ["CONTINUE"], "stopVariant": "STOP", "maximumIterations": 3, "cancellationPolicy": "immediate"}}, "input": {"count": 0}, "stepsByCell": {"cell:loop": [{"value": {"count": 1}, "variant": "CONTINUE"}, {"value": {"count": 2}, "variant": "CONTINUE"}, {"value": {"count": 3}, "variant": "CONTINUE"}, {"value": {"count": 4}, "variant": "CONTINUE"}]}, "expected": {"refused": "RECURRENCE_BOUND_EXCEEDED"}},
          {"vectorId": "recurrence-cancellation-immediate-returns-the-carried-input", "pattern": {"patternId": "pattern:recurrence", "patternType": "recurrence", "participantCellIds": ["cell:loop"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": [], "recurrence": {"continuationVariants": ["CONTINUE"], "stopVariant": "STOP", "maximumIterations": 3, "cancellationPolicy": "immediate"}}, "input": {"cancelled": true, "count": 0}, "stepsByCell": {}, "expected": {"value": {"cancelled": true, "count": 0}, "variant": "CANCELLED", "disposition": "cancelled", "routes": []}},
          {"vectorId": "recurrence-cancellation-complete-current-finishes-the-body", "pattern": {"patternId": "pattern:recurrence", "patternType": "recurrence", "participantCellIds": ["cell:loop"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": [], "recurrence": {"continuationVariants": ["CONTINUE"], "stopVariant": "STOP", "maximumIterations": 3, "cancellationPolicy": "complete-current"}}, "input": {"cancelled": true, "count": 0}, "stepsByCell": {"cell:loop": [{"value": {"count": 1}, "variant": "STOP"}]}, "expected": {"value": {"count": 1}, "variant": "CANCELLED", "disposition": "cancelled", "routes": []}},
          {"vectorId": "return-propagates-the-exit-outcome", "pattern": {"patternId": "pattern:return", "patternType": "return", "participantCellIds": ["cell:exit"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": []}, "input": "child", "stepsByCell": {"cell:exit": [{"value": {"done": true}, "variant": "STOP"}]}, "expected": {"value": {"done": true}, "variant": "STOP", "disposition": "completed", "routes": []}},
          {"vectorId": "failure-disposes-the-source-as-failed", "pattern": {"patternId": "pattern:failure", "patternType": "failure", "participantCellIds": ["cell:source"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": []}, "input": "input", "stepsByCell": {"cell:source": [{"value": {"code": "CELL_EXECUTION_FAILED"}, "variant": "FAILURE", "disposition": "rejected"}]}, "expected": {"value": {"code": "CELL_EXECUTION_FAILED"}, "variant": "FAILURE", "disposition": "failed", "routes": []}},
          {"vectorId": "cancellation-disposes-the-source-as-cancelled", "pattern": {"patternId": "pattern:cancellation", "patternType": "cancellation", "participantCellIds": ["cell:source"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": []}, "input": "input", "stepsByCell": {"cell:source": [{"value": {"work": "stopped"}, "variant": "STOP"}]}, "expected": {"value": {"work": "stopped"}, "variant": "CANCELLED", "disposition": "cancelled", "routes": []}},
          {"vectorId": "decomposition-steps-the-exit-cells-and-propagates-the-return-outcome", "pattern": {"patternId": "pattern:decomposition", "patternType": "decomposition", "participantCellIds": ["cell:exit"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": [], "decomposition": {"entryCellIds": ["cell:enter"], "exitCellIds": ["cell:exit"], "returnBindingAuthorityId": "binding:return:parent"}}, "input": "child", "stepsByCell": {"cell:exit": [{"value": {"done": true}, "variant": "STOP"}]}, "expected": {"value": {"done": true}, "variant": "STOP", "disposition": "completed", "routes": []}},
          {"vectorId": "decomposition-propagates-an-already-resolved-outcome", "pattern": {"patternId": "pattern:decomposition", "patternType": "decomposition", "participantCellIds": ["cell:exit"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": [], "decomposition": {"entryCellIds": ["cell:enter"], "exitCellIds": ["cell:exit"], "returnBindingAuthorityId": "binding:return:parent"}}, "input": {"value": {"done": true}, "variant": "STOP", "disposition": "completed", "routes": ["route:exit"]}, "stepsByCell": {}, "expected": {"value": {"done": true}, "variant": "STOP", "disposition": "completed", "routes": ["route:exit"]}},
          {"vectorId": "decomposition-refuses-a-missing-binding", "pattern": {"patternId": "pattern:decomposition", "patternType": "decomposition", "participantCellIds": [], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": []}, "input": "child", "stepsByCell": {}, "expected": {"refused": "DECOMPOSITION_BINDING_MISSING"}},
          {"vectorId": "for-each-folds-the-declared-collection", "pattern": {"patternId": "pattern:for-each", "patternType": "for-each", "participantCellIds": ["cell:body"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": [], "forEach": {"collectionValuePath": "/cases", "elementContractId": "case.v1", "maximumIterations": 4, "bodyCellId": "cell:body"}}, "input": {"cases": [1, 2]}, "stepsByCell": {"cell:body": [{"value": 2}, {"value": 4}]}, "expected": {"value": [2, 4], "variant": "SUCCESS", "disposition": "completed", "routes": []}},
          {"vectorId": "for-each-refuses-a-non-array-collection", "pattern": {"patternId": "pattern:for-each", "patternType": "for-each", "participantCellIds": ["cell:body"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": [], "forEach": {"collectionValuePath": "/cases", "elementContractId": "case.v1", "maximumIterations": 4, "bodyCellId": "cell:body"}}, "input": {"cases": "not-an-array"}, "stepsByCell": {}, "expected": {"value": {"code": "FOR_EACH_COLLECTION_REJECTED", "path": "/cases"}, "variant": "FAILURE", "disposition": "failed", "routes": []}},
          {"vectorId": "for-each-refuses-a-collection-over-the-declared-bound", "pattern": {"patternId": "pattern:for-each", "patternType": "for-each", "participantCellIds": ["cell:body"], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": [], "forEach": {"collectionValuePath": "/cases", "elementContractId": "case.v1", "maximumIterations": 2, "bodyCellId": "cell:body"}}, "input": {"cases": [1, 2, 3]}, "stepsByCell": {}, "expected": {"refused": "FOR_EACH_BOUND_EXCEEDED"}},
          {"vectorId": "undeclared-pattern-type-is-refused", "pattern": {"patternId": "pattern:teleport", "patternType": "teleport", "participantCellIds": [], "inputContractId": "input.v1", "outputContractId": "output.v1", "decisions": [], "invariants": [], "dataRefs": []}, "input": null, "stepsByCell": {}, "expected": {"refused": "UNDECLARED_EXECUTION_PATTERN"}}
        ]
        """;
}
