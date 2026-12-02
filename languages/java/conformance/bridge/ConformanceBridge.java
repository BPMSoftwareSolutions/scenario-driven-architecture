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
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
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

    private static final class Fault extends Exception {
        final String code;
        Fault(String code, String message) { super(message); this.code = code; }
    }

    @FunctionalInterface
    private interface Call { Object call() throws Throwable; }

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
            Map<String, Object> released = new LinkedHashMap<>();
            released.put("requestId", requestId);
            released.put("released", Boolean.TRUE);
            return released;
        }
        Object value;
        try {
            value = invoke(request);
        } catch (Fault fault) {
            return report(requestId, "fault", fault.code, fault.getMessage());
        } catch (Throwable error) {
            Throwable refusal = error;
            while (refusal instanceof InvocationTargetException && refusal.getCause() != null) refusal = refusal.getCause();
            return report(requestId, "refusal", codeOf(refusal), String.valueOf(refusal.getMessage()));
        }
        Map<String, Object> answered = new LinkedHashMap<>();
        answered.put("requestId", requestId);
        answered.put("value", value);
        try {
            JsonDocuments.canonicalize(answered);
        } catch (RuntimeException unencodable) {
            return report(requestId, "fault", "VALUE_NOT_JSON", String.valueOf(unencodable.getMessage()));
        }
        return answered;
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
    private Object invoke(Map<String, Object> request) throws Throwable {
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
        List<Object> arguments = argumentsOf((List<Object>) operation.get("arguments"), request, "input");
        if (Boolean.TRUE.equals(operation.get("factory"))) {
            if (!instances.containsKey(instance)) {
                List<Object> factoryArguments = argumentsOf((List<Object>) operation.get("factoryArguments"), request, "configuration");
                Object created = Boolean.TRUE.equals(operation.get("construct"))
                    ? call(type, null, null, factoryArguments, operationId, pure)
                    : call(type, null, export, factoryArguments, operationId, pure);
                if (operation.get("initialize") instanceof Map<?, ?> initialize) {
                    List<Object> initializeArguments = argumentsOf((List<Object>) initialize.get("arguments"), request, null);
                    call(created.getClass(), created, (String) initialize.get("member"), initializeArguments, operationId, pure);
                }
                instances.put(instance, created);
            }
            Object created = instances.get(instance);
            if (operation.get("invoke") instanceof String member) return call(created.getClass(), created, member, arguments, operationId, pure);
            if (created instanceof Function<?, ?> function && arguments.size() == 1)
                return unchanged(pure, arguments, operationId, () -> settle(((Function<Object, Object>) function).apply(arguments.get(0))));
            if (created instanceof BiFunction<?, ?, ?> function && arguments.size() == 2)
                return unchanged(pure, arguments, operationId, () -> settle(((BiFunction<Object, Object, Object>) function).apply(arguments.get(0), arguments.get(1))));
            throw new Fault("FACTORY_RESULT_NOT_CALLABLE", operationId);
        }
        boolean allStatic = methods(type, export).stream().allMatch(method -> Modifier.isStatic(method.getModifiers()));
        if (!instances.containsKey(instance)) instances.put(instance, allStatic ? null : type.getDeclaredConstructor().newInstance());
        return call(type, instances.get(instance), export, arguments, operationId, pure);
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
        for (Method method : type.getMethods()) if (method.getName().equals(name)) found.add(method);
        return found;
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
                Object argument = convert(arguments.get(index), executable.getParameterTypes()[index]);
                Class<?> parameter = executable.getParameterTypes()[index];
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
    private static List<Object> argumentsOf(List<Object> declared, Map<String, Object> request, String fallback) {
        List<Object> specs = declared != null ? declared : fallback == null ? List.of() : List.of(Map.of("from", fallback));
        List<Object> values = new ArrayList<>();
        for (Object item : specs) {
            Map<String, Object> spec = (Map<String, Object>) item;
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

    // A declared encoding turns the selected value into bytes.
    private static Object encoded(Object value, String encoding) {
        if ("utf-8".equals(encoding)) return String.valueOf(value).getBytes(StandardCharsets.UTF_8);
        if ("json-text".equals(encoding)) return JsonDocuments.canonicalize(value).getBytes(StandardCharsets.UTF_8);
        if ("base64".equals(encoding)) return java.util.Base64.getDecoder().decode(String.valueOf(value));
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
