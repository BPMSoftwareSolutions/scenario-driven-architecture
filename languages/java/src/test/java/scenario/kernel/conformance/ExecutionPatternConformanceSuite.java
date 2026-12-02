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
 * The execution-pattern cases that are not yet vectors. Every other rule of the
 * execute-mode and codegen-mode resolvers is a vector of
 * conformance/suites/execution-pattern*.v1.json, held on every kernel through
 * its bridge. What stays: a walker cancelled after the first iteration (a
 * declared stub cannot answer cancelled() false and then true until stub
 * answers can be selected by call index), and codegen emit-and-run, which
 * compiles the emitted Java with the platform compiler and proves it runs to the
 * execute outcome.
 */
public final class ExecutionPatternConformanceSuite {

    private ExecutionPatternConformanceSuite() {}

    public static void main(String[] args) {
        Conformance suite = new Conformance("EXECUTION PATTERN");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) {
        midRunCancellation(suite);
        codegenResolvers(suite);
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

    private static void midRunCancellation(Conformance suite) {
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

        suite.run("selection codegen raises at runtime without a default", () -> {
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

}
