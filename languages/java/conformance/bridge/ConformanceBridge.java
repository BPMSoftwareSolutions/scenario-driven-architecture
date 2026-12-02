// The java target's conformance bridge: a resolver body. It reads
// conformance-bridge-request.v1 lines on stdin, resolves each operation from the
// target's conformance bindings (a class and a method or constructor, by
// reflection), invokes it, and answers conformance-bridge-answer.v1 lines on
// stdout. It holds no comparison, no schema knowledge, no suite and no
// operation identity: everything it resolves is declared in the bindings
// document. JSON values cross in the kernel's own representation
// (scenario.kernel.adapters.JsonDocuments).
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.lang.reflect.Constructor;
import java.lang.reflect.Executable;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.lang.reflect.Proxy;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Future;
import java.util.function.BiFunction;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import scenario.kernel.adapters.JsonDocuments;

public final class ConformanceBridge {
    private static final Pattern LEADING_CODE = Pattern.compile("^([A-Z][A-Z0-9_]*[A-Z0-9])(?![a-z])");
    private final Map<String, Map<String, Object>> operations = new HashMap<>();
    private final Map<String, Object> instances = new HashMap<>();
    // The stubs that live as long as an instance (declared in its factory or initialize arguments).
    private final Map<String, List<StubSpec>> instanceStubs = new HashMap<>();

    private static final class Fault extends Exception {
        final String code;
        Fault(String code, String message) { super(message); this.code = code; }
    }

    @FunctionalInterface
    private interface Call { Object call() throws Throwable; }

    /** A declared stub collaborator's refusal; its code is the message's leading code. */
    public static final class StubRefusal extends RuntimeException {
        private static final long serialVersionUID = 1L;
        private final String code;
        StubRefusal(String message) {
            super(message);
            Matcher leading = Pattern.compile("^[A-Z][A-Z0-9_]*").matcher(message);
            this.code = leading.find() ? leading.group() : "STUB_REFUSAL";
        }
        public String code() { return code; }
    }

    /** A declared stub collaborator: answers from its table and records every call. */
    private static final class StubSpec {
        final String id;
        final List<Object> answers;
        final Map<String, StubSpec> members;
        final List<Object> calls = new ArrayList<>();
        StubSpec(String id, List<Object> answers, Map<String, StubSpec> members) {
            this.id = id;
            this.answers = answers == null ? List.of() : answers;
            this.members = members;
        }

        @SuppressWarnings("unchecked")
        Object respond(Object[] arguments) {
            List<Object> call = new ArrayList<>();
            for (Object argument : arguments) call.add(recorded(argument));
            calls.add(call);
            String key = JsonDocuments.canonicalize(call);
            Map<String, Object> entry = null;
            for (Object candidate : answers) {
                Map<String, Object> declared = (Map<String, Object>) candidate;
                if (declared.containsKey("match") && JsonDocuments.canonicalize(declared.get("match")).equals(key)) { entry = declared; break; }
            }
            if (entry == null) {
                for (Object candidate : answers) if (!((Map<String, Object>) candidate).containsKey("match")) entry = (Map<String, Object>) candidate;
            }
            if (entry == null) throw new StubRefusal("STUB_UNANSWERED: " + id + " " + key);
            if (entry.get("refusal") instanceof String refusal) throw new StubRefusal(refusal);
            return copy(entry.get("value"));
        }
    }

    // The JSON a stub records for an argument; a value without a JSON form is {"$native": true}.
    private static Object recorded(Object value) {
        if (value == null || value instanceof String || value instanceof Boolean || value instanceof Number) return value;
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> copied = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                if (!(entry.getKey() instanceof String key)) return Map.of("$native", Boolean.TRUE);
                copied.put(key, recorded(entry.getValue()));
            }
            return copied;
        }
        if (value instanceof List<?> list) {
            List<Object> copied = new ArrayList<>();
            for (Object item : list) copied.add(recorded(item));
            return copied;
        }
        return Map.of("$native", Boolean.TRUE);
    }

    // A stub becomes a proxy of the parameter's interface: its functional method, or each member by name.
    private static Object stubFor(StubSpec stub, Class<?> parameter) {
        if (!parameter.isInterface()) return null;
        ClassLoader loader = parameter.getClassLoader() != null ? parameter.getClassLoader() : ConformanceBridge.class.getClassLoader();
        InvocationHandler handler = (proxy, method, args) -> {
            if (method.getDeclaringClass() == Object.class) {
                return switch (method.getName()) {
                    case "equals" -> proxy == args[0];
                    case "hashCode" -> System.identityHashCode(proxy);
                    default -> "stub " + stub.id;
                };
            }
            if (method.isDefault()) return InvocationHandler.invokeDefault(proxy, method, args);
            StubSpec answering = stub.members == null ? stub : stub.members.get(method.getName());
            if (answering == null) throw new StubRefusal("STUB_UNANSWERED: " + stub.id + "." + method.getName());
            return stubAnswer(answering, args == null ? new Object[0] : args, method.getReturnType());
        };
        return Proxy.newProxyInstance(loader, new Class<?>[] { parameter }, handler);
    }

    // A stub's answer in the declared return type; a refusal fails a returned future, or throws.
    private static Object stubAnswer(StubSpec stub, Object[] arguments, Class<?> returnType) {
        Object value = null;
        StubRefusal refusal = null;
        try { value = stub.respond(arguments); } catch (StubRefusal refused) { refusal = refused; }
        if (returnType != Object.class && returnType.isAssignableFrom(CompletableFuture.class)) {
            return refusal == null ? CompletableFuture.completedFuture(value) : CompletableFuture.failedFuture(refusal);
        }
        if (refusal != null) throw refusal;
        if (returnType == void.class) return null;
        Object converted = convert(value, returnType);
        if (converted == null) {
            if (!returnType.isPrimitive()) return null;
            throw new StubRefusal("STUB_ANSWER_NOT_CONVERTIBLE: " + stub.id + " answers null for " + returnType.getName());
        }
        if (box(returnType).isInstance(converted)) return converted;
        throw new StubRefusal("STUB_ANSWER_NOT_CONVERTIBLE: " + stub.id + " answers " + converted.getClass().getSimpleName() + " for " + returnType.getName());
    }

    @SuppressWarnings("unchecked")
    private ConformanceBridge(Map<String, Object> bindings) {
        for (Object operation : (List<Object>) bindings.get("operations")) {
            Map<String, Object> declared = (Map<String, Object>) operation;
            operations.put((String) declared.get("providerProfileId"), declared);
        }
    }

    @SuppressWarnings("unchecked")
    public static void main(String[] args) throws Exception {
        Map<String, Object> bindings = (Map<String, Object>) JsonDocuments.parse(
            Files.readString(Path.of(System.getenv("SDA_CONFORMANCE_BINDINGS")), StandardCharsets.UTF_8));
        ConformanceBridge bridge = new ConformanceBridge(bindings);
        BufferedReader input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        PrintStream output = new PrintStream(System.out, false, StandardCharsets.UTF_8);
        String line;
        while ((line = input.readLine()) != null) {
            if (line.isBlank()) continue;
            Map<String, Object> answer;
            try {
                answer = bridge.answer((Map<String, Object>) JsonDocuments.parse(line));
            } catch (RuntimeException malformed) {
                answer = report(1L, "fault", "REQUEST_NOT_JSON", String.valueOf(malformed.getMessage()));
            }
            output.print(JsonDocuments.canonicalize(answer));
            output.print('\n');
            output.flush();
        }
    }

    private Map<String, Object> answer(Map<String, Object> request) {
        Object requestId = request.get("requestId");
        if (request.containsKey("release")) {
            instances.remove((String) request.get("release"));
            instanceStubs.remove((String) request.get("release"));
            Map<String, Object> released = new LinkedHashMap<>();
            released.put("requestId", requestId);
            released.put("released", Boolean.TRUE);
            return released;
        }
        Object value;
        List<StubSpec> stubs = new ArrayList<>();
        List<StubSpec> every = new ArrayList<>();
        try {
            value = invoke(request, stubs);
        } catch (Fault fault) {
            return report(requestId, "fault", fault.code, fault.getMessage());
        } catch (Throwable error) {
            Throwable refusal = error;
            while (refusal instanceof InvocationTargetException && refusal.getCause() != null) refusal = refusal.getCause();
            every.addAll(instanceStubs.getOrDefault((String) request.get("instance"), List.of()));
            every.addAll(stubs);
            return withCalls(report(requestId, "refusal", codeOf(refusal), String.valueOf(refusal.getMessage())), every);
        }
        every.addAll(instanceStubs.getOrDefault((String) request.get("instance"), List.of()));
        every.addAll(stubs);
        Map<String, Object> answered = new LinkedHashMap<>();
        answered.put("requestId", requestId);
        answered.put("value", value);
        withCalls(answered, every);
        try {
            JsonDocuments.canonicalize(answered);
        } catch (RuntimeException unencodable) {
            return report(requestId, "fault", "VALUE_NOT_JSON", String.valueOf(unencodable.getMessage()));
        }
        return answered;
    }

    // The calls the step's stubs received while it was answered; nothing when it has none.
    private static Map<String, Object> withCalls(Map<String, Object> answer, List<StubSpec> stubs) {
        if (stubs.isEmpty()) return answer;
        Map<String, Object> calls = new LinkedHashMap<>();
        for (StubSpec stub : stubs) {
            if (stub.calls.isEmpty()) continue;
            @SuppressWarnings("unchecked")
            List<Object> received = (List<Object>) calls.computeIfAbsent(stub.id, id -> new ArrayList<>());
            received.addAll(stub.calls);
            stub.calls.clear();
        }
        answer.put("calls", calls);
        return answer;
    }

    private static Map<String, Object> report(Object requestId, String kind, String code, String message) {
        Map<String, Object> detail = new LinkedHashMap<>();
        detail.put("code", code);
        detail.put("message", message);
        Map<String, Object> answer = new LinkedHashMap<>();
        answer.put("requestId", requestId);
        answer.put(kind, detail);
        return answer;
    }

    @SuppressWarnings("unchecked")
    private Object invoke(Map<String, Object> request, List<StubSpec> stubs) throws Throwable {
        String operationId = (String) request.get("operation");
        Map<String, Object> operation = operations.get(operationId);
        if (operation == null) throw new Fault("OPERATION_NOT_BOUND", operationId);
        Class<?> type;
        try {
            type = Class.forName((String) operation.get("providerModule"));
        } catch (ClassNotFoundException missing) {
            throw new Fault("PROVIDER_NOT_RESOLVED", operationId + ": class " + operation.get("providerModule"));
        }
        String export = (String) operation.get("providerExport");
        String instance = (String) request.get("instance");
        boolean pure = "pure".equals(operation.get("effectClassification"));
        if (Boolean.TRUE.equals(operation.get("factory"))) {
            if (!instances.containsKey(instance)) {
                List<StubSpec> lasting = new ArrayList<>();
                instanceStubs.put(instance, lasting);
                List<Object> factoryArguments = argumentsOf((List<Object>) operation.get("factoryArguments"), request, "configuration", operation, lasting);
                Object created = Boolean.TRUE.equals(operation.get("construct"))
                    ? call(type, null, null, factoryArguments, operationId, pure)
                    : call(type, null, export, factoryArguments, operationId, pure);
                if (operation.get("initialize") instanceof Map<?, ?> initialize) {
                    List<Object> initializeArguments = argumentsOf((List<Object>) initialize.get("arguments"), request, null, operation, lasting);
                    call(created.getClass(), created, (String) initialize.get("member"), initializeArguments, operationId, pure);
                }
                instances.put(instance, created);
            }
            Object created = instances.get(instance);
            List<Object> arguments = argumentsOf((List<Object>) operation.get("arguments"), request, "input", operation, stubs);
            if (operation.get("invoke") instanceof String member) return decoded(operation, call(created.getClass(), created, member, arguments, operationId, pure));
            if (created instanceof Function<?, ?> function && arguments.size() == 1)
                return unchanged(pure, arguments, operationId, () -> settle(((Function<Object, Object>) function).apply(arguments.get(0))));
            if (created instanceof BiFunction<?, ?, ?> function && arguments.size() == 2)
                return unchanged(pure, arguments, operationId, () -> settle(((BiFunction<Object, Object, Object>) function).apply(arguments.get(0), arguments.get(1))));
            throw new Fault("FACTORY_RESULT_NOT_CALLABLE", operationId);
        }
        boolean allStatic = methods(type, export).stream().allMatch(method -> Modifier.isStatic(method.getModifiers()));
        if (!instances.containsKey(instance)) instances.put(instance, allStatic ? null : type.getDeclaredConstructor().newInstance());
        List<Object> arguments = argumentsOf((List<Object>) operation.get("arguments"), request, "input", operation, stubs);
        return decoded(operation, call(type, instances.get(instance), export, arguments, operationId, pure));
    }

    // A declared result decoding turns a byte result into text.
    private static Object decoded(Map<String, Object> operation, Object result) throws Fault {
        Object decoding = operation.get("result");
        if (decoding == null) return result;
        String operationId = (String) operation.get("providerProfileId");
        if (!(result instanceof byte[] bytes)) throw new Fault("RESULT_NOT_BYTES", operationId + " declares a " + decoding + " result");
        if ("hex".equals(decoding)) return HexFormat.of().formatHex(bytes);
        try {
            return StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(bytes)).toString();
        } catch (CharacterCodingException malformed) {
            throw new Fault("RESULT_NOT_UTF8", operationId + ": " + malformed);
        }
    }

    // A provider declared pure may not change what it was given.
    private static Object unchanged(boolean pure, List<Object> arguments, String operationId, Call call) throws Throwable {
        String before = pure ? snapshot(arguments) : null;
        Object result = call.call();
        if (before != null && !before.equals(snapshot(arguments)))
            throw new Fault("ARGUMENT_MUTATED", operationId + " is declared pure but changed its arguments");
        return result;
    }

    private static String snapshot(List<Object> arguments) {
        List<Object> comparable = new ArrayList<>();
        for (Object argument : arguments) comparable.add(argument instanceof byte[] bytes ? new String(bytes, StandardCharsets.UTF_8) : argument);
        try {
            return JsonDocuments.canonicalize(comparable);
        } catch (RuntimeException notJson) {
            return String.valueOf(comparable);
        }
    }

    private static List<Method> methods(Class<?> type, String name) {
        List<Method> found = new ArrayList<>();
        for (Method method : type.getMethods()) if (method.getName().equals(name)) found.add(accessible(method));
        return found;
    }

    // A public method of a class that is not public (a lambda, a private implementation) is
    // called through the public interface that declares it.
    private static Method accessible(Method method) {
        if (Modifier.isPublic(method.getDeclaringClass().getModifiers())) return method;
        List<Class<?>> pending = new ArrayList<>(List.of(method.getDeclaringClass().getInterfaces()));
        for (Class<?> superclass = method.getDeclaringClass().getSuperclass(); superclass != null; superclass = superclass.getSuperclass()) {
            pending.addAll(List.of(superclass.getInterfaces()));
        }
        while (!pending.isEmpty()) {
            Class<?> face = pending.remove(0);
            if (Modifier.isPublic(face.getModifiers())) {
                try {
                    return face.getMethod(method.getName(), method.getParameterTypes());
                } catch (NoSuchMethodException undeclared) {
                    // not declared by this interface
                }
            }
            pending.addAll(List.of(face.getInterfaces()));
        }
        return method;
    }

    // Calls the named method of the type (or of the target), or its constructor when no name is given.
    private static Object call(Class<?> type, Object target, String export, List<Object> arguments, String operationId, boolean pure) throws Throwable {
        List<Executable> candidates = new ArrayList<>();
        if (export == null) for (Constructor<?> constructor : type.getConstructors()) candidates.add(constructor);
        else candidates.addAll(methods(type, export));
        Fault last = new Fault("PROVIDER_NOT_RESOLVED", operationId + ": no " + (export == null ? "constructor of " + type.getName() : "method " + type.getName() + "." + export) + " takes " + arguments.size() + " arguments");
        for (Executable executable : candidates) {
            if (executable.getParameterCount() != arguments.size()) continue;
            boolean isStatic = Modifier.isStatic(executable.getModifiers());
            if (executable instanceof Method && !isStatic && target == null) continue;
            Object[] converted = new Object[arguments.size()];
            boolean fits = true;
            for (int index = 0; index < converted.length; index++) {
                Class<?> parameter = executable.getParameterTypes()[index];
                Object argument = arguments.get(index) instanceof StubSpec stub ? stubFor(stub, parameter) : convert(arguments.get(index), parameter);
                if (arguments.get(index) instanceof StubSpec && argument == null) {
                    fits = false;
                    last = new Fault("ARGUMENT_NOT_CONVERTIBLE", operationId + ": stub as argument " + index + " to " + parameter.getSimpleName());
                    break;
                }
                if (argument == null && !parameter.isPrimitive()) { converted[index] = null; continue; }
                if (argument != null && box(parameter).isInstance(argument)) { converted[index] = argument; continue; }
                fits = false;
                last = new Fault("ARGUMENT_NOT_CONVERTIBLE", operationId + ": argument " + index + " to " + parameter.getSimpleName());
                break;
            }
            if (!fits) continue;
            return unchanged(pure, arguments, operationId, () -> {
                try {
                    return settle(executable instanceof Constructor<?> constructor
                        ? constructor.newInstance(converted)
                        : ((Method) executable).invoke(isStatic ? null : target, converted));
                } catch (InvocationTargetException invocation) {
                    throw invocation.getCause() == null ? invocation : invocation.getCause();
                }
            });
        }
        throw last;
    }

    // A JSON number crosses into an integral or floating parameter when it fits exactly.
    private static Object convert(Object argument, Class<?> parameter) {
        if (!(argument instanceof Number number)) return argument;
        Class<?> boxed = box(parameter);
        if (boxed == Integer.class && number.doubleValue() == number.intValue()) return number.intValue();
        if (boxed == Long.class && number.doubleValue() == number.longValue()) return number.longValue();
        if (boxed == Double.class) return number.doubleValue();
        return argument;
    }

    private static Class<?> box(Class<?> type) {
        if (!type.isPrimitive()) return type;
        if (type == int.class) return Integer.class;
        if (type == long.class) return Long.class;
        if (type == double.class) return Double.class;
        if (type == boolean.class) return Boolean.class;
        return type;
    }

    private static Object settle(Object value) throws Exception {
        return value instanceof Future<?> future ? future.get() : value;
    }

    @SuppressWarnings("unchecked")
    private static List<Object> argumentsOf(List<Object> declared, Map<String, Object> request, String fallback, Map<String, Object> operation, List<StubSpec> stubs) throws Throwable {
        List<Object> specs = declared != null ? declared : fallback == null ? List.of() : List.of(Map.of("from", fallback));
        List<Object> values = new ArrayList<>();
        for (Object item : specs) {
            Map<String, Object> spec = (Map<String, Object>) item;
            if (spec.get("stub") instanceof Map<?, ?> stub) {
                values.add(stubOf((Map<String, Object>) stub, request, stubs));
                continue;
            }
            if (spec.get("call") instanceof Map<?, ?> nested) {
                // The native result of another export of the same language; a throw inside it is the step's refusal.
                String operationId = (String) operation.get("providerProfileId");
                Object module = nested.get("providerModule") != null ? nested.get("providerModule") : operation.get("providerModule");
                Class<?> type;
                try {
                    type = Class.forName((String) module);
                } catch (ClassNotFoundException missing) {
                    throw new Fault("PROVIDER_NOT_RESOLVED", operationId + ": class " + module);
                }
                List<Object> nestedArguments = argumentsOf(nested.get("arguments") == null ? List.of() : (List<Object>) nested.get("arguments"), request, null, operation, stubs);
                values.add(call(type, null, (String) nested.get("providerExport"), nestedArguments, operationId, false));
                continue;
            }
            Object value;
            if (spec.containsKey("literal")) value = copy(spec.get("literal"));
            else {
                Object source = request.get((String) spec.get("from"));
                String path = (String) spec.get("path");
                if (path != null) {
                    for (String member : path.split("\\.")) source = source instanceof Map<?, ?> node ? node.get(member) : null;
                }
                value = copy(source);
            }
            values.add(encoded(value, (String) spec.get("encoding")));
        }
        return values;
    }

    @SuppressWarnings("unchecked")
    private static StubSpec stubOf(Map<String, Object> declared, Map<String, Object> request, List<StubSpec> stubs) {
        String id = (String) declared.get("id");
        if (declared.get("members") instanceof Map<?, ?> members) {
            Map<String, StubSpec> answering = new LinkedHashMap<>();
            for (Map.Entry<?, ?> member : members.entrySet()) {
                StubSpec memberStub = new StubSpec(id + "." + member.getKey(), answersOf(((Map<String, Object>) member.getValue()).get("answers"), request), null);
                stubs.add(memberStub);
                answering.put((String) member.getKey(), memberStub);
            }
            return new StubSpec(id, null, answering);
        }
        StubSpec stub = new StubSpec(id, answersOf(declared.get("answers"), request), null);
        stubs.add(stub);
        return stub;
    }

    @SuppressWarnings("unchecked")
    private static List<Object> answersOf(Object answers, Map<String, Object> request) {
        if (answers instanceof List<?> table) return (List<Object>) table;
        if (!(answers instanceof Map<?, ?> selected)) return List.of();
        Object source = request.get((String) selected.get("from"));
        String path = (String) selected.get("path");
        if (path != null) for (String member : path.split("[.]")) source = source instanceof Map<?, ?> node ? node.get(member) : null;
        return source instanceof List<?> table ? (List<Object>) copy(table) : List.of();
    }

    // A declared encoding turns the selected value into bytes.
    private static Object encoded(Object value, String encoding) {
        if ("utf-8".equals(encoding)) return String.valueOf(value).getBytes(StandardCharsets.UTF_8);
        if ("json-text".equals(encoding)) return JsonDocuments.canonicalize(value).getBytes(StandardCharsets.UTF_8);
        if ("base64".equals(encoding)) return java.util.Base64.getDecoder().decode(String.valueOf(value));
        if ("hex".equals(encoding)) return HexFormat.of().parseHex(String.valueOf(value));
        return value;
    }

    // A member-order-preserving deep copy, so a provider never mutates the request.
    private static Object copy(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> copied = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) copied.put((String) entry.getKey(), copy(entry.getValue()));
            return copied;
        }
        if (value instanceof List<?> list) {
            List<Object> copied = new ArrayList<>();
            for (Object item : list) copied.add(copy(item));
            return copied;
        }
        return value;
    }

    private static String codeOf(Throwable error) {
        for (String accessor : new String[] { "getCode", "code" }) {
            try {
                Object code = error.getClass().getMethod(accessor).invoke(error);
                if (code instanceof String text && !text.isEmpty()) return text;
            } catch (ReflectiveOperationException absent) {
                // no declared code member of this name
            }
        }
        Matcher leading = LEADING_CODE.matcher(String.valueOf(error.getMessage()));
        return leading.find() ? leading.group(1) : error.getClass().getSimpleName();
    }
}
