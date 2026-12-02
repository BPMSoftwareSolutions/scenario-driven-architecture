// The java target's conformance bridge: a resolver body. It reads
// conformance-bridge-request.v1 lines on stdin, resolves each operation from the
// target's conformance bindings (a class and a method or constructor, by
// reflection), invokes it, and answers conformance-bridge-answer.v1 lines on
// stdout. It holds no comparison, no schema knowledge, no suite and no
// operation identity: everything it resolves is declared in the bindings
// document. JSON values cross in the kernel's own representation
// (scenario.kernel.adapters.JsonDocuments).
import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.io.PrintWriter;
import java.io.StringReader;
import java.io.StringWriter;
import java.lang.reflect.Array;
import java.lang.reflect.Constructor;
import java.lang.reflect.Executable;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.lang.reflect.Proxy;
import java.lang.reflect.RecordComponent;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Future;
import java.util.function.BiFunction;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import scenario.kernel.adapters.JsonDocuments;

public final class ConformanceBridge {
    private static final Pattern LEADING_CODE = Pattern.compile("^([A-Z][A-Z0-9_]*[A-Z0-9])(?![a-z])");
    private static final Path ROOT = Path.of(System.getenv().getOrDefault("SDA_CONFORMANCE_ROOT", ".")).toAbsolutePath().normalize();
    // Every stub call and observer emission, in order, since the last answer.
    private static final List<String> SEQUENCE = new ArrayList<>();
    private final Map<String, Map<String, Object>> operations = new HashMap<>();
    private final Map<String, Object> instances = new HashMap<>();
    // The collaborators that live as long as an instance (declared in its factory or initialize arguments).
    private final Map<String, List<Collaborator>> instanceCollaborators = new HashMap<>();

    private static final class Fault extends Exception {
        private static final long serialVersionUID = 1L;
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

    /** A declared collaborator of a step or an instance: a stub, an observer or a captured stream. */
    private abstract static class Collaborator {
        final String kind;
        final String id;
        final List<Object> received = new ArrayList<>();
        Map<String, Collaborator> members;
        Collaborator(String kind, String id) { this.kind = kind; this.id = id; }
        abstract Object answer(Object[] arguments, Class<?> returnType);
    }

    /** A declared stub: answers from its table and records every call. */
    private static final class StubSpec extends Collaborator {
        final List<Object> answers;
        int count;
        StubSpec(String id, List<Object> answers) {
            super("stub", id);
            this.answers = answers == null ? List.of() : answers;
        }

        @SuppressWarnings("unchecked")
        Object respond(Object[] arguments) {
            List<Object> call = new ArrayList<>();
            for (Object argument : arguments) call.add(recorded(argument));
            int index = count++;
            received.add(call);
            SEQUENCE.add(id);
            String key = JsonDocuments.canonicalize(call);
            Map<String, Object> byCallAndMatch = null;
            Map<String, Object> byCall = null;
            Map<String, Object> byMatch = null;
            Map<String, Object> unconditional = null;
            for (Object candidate : answers) {
                Map<String, Object> declared = (Map<String, Object>) candidate;
                boolean matches = declared.containsKey("match") && JsonDocuments.canonicalize(declared.get("match")).equals(key);
                boolean hasCall = declared.containsKey("call");
                boolean atCall = hasCall && ((Number) declared.get("call")).intValue() == index;
                if (atCall && matches && byCallAndMatch == null) byCallAndMatch = declared;
                if (atCall && !declared.containsKey("match") && byCall == null) byCall = declared;
                if (!hasCall && matches && byMatch == null) byMatch = declared;
                if (!hasCall && !declared.containsKey("match")) unconditional = declared;
            }
            Map<String, Object> entry = byCallAndMatch != null ? byCallAndMatch : byCall != null ? byCall : byMatch != null ? byMatch : unconditional;
            if (entry == null) throw new StubRefusal("STUB_UNANSWERED: " + id + " " + key);
            if (entry.get("refusal") instanceof String refusal) throw new StubRefusal(refusal);
            return copy(entry.get("value"));
        }

        // A refusal fails a returned future, or throws.
        @Override
        Object answer(Object[] arguments, Class<?> returnType) {
            Object value = null;
            StubRefusal refusal = null;
            try { value = respond(arguments); } catch (StubRefusal refused) { refusal = refused; }
            return returned(id, value, refusal, returnType);
        }
    }

    /** A declared observer: records each emission and answers nothing. */
    private static final class ObserverSpec extends Collaborator {
        ObserverSpec(String id) { super("observer", id); }

        @Override
        Object answer(Object[] arguments, Class<?> returnType) {
            if (arguments.length == 1) received.add(recorded(arguments[0]));
            else {
                List<Object> emission = new ArrayList<>();
                for (Object argument : arguments) emission.add(recorded(argument));
                received.add(emission);
            }
            SEQUENCE.add(id);
            return returned(id, null, null, returnType);
        }
    }

    /** A captured text stream: a reader of declared text, or a writer whose text is captured. */
    private static final class StreamSpec extends Collaborator {
        final String text;
        Supplier<String> written;
        int taken;
        StreamSpec(String id, String text) { super("stream", id); this.text = text; }

        @Override
        Object answer(Object[] arguments, Class<?> returnType) { throw new IllegalStateException("a stream is not callable"); }
    }

    // An answer in the declared return type; a refusal fails a returned future, or throws.
    private static Object returned(String id, Object value, StubRefusal refusal, Class<?> returnType) {
        if (returnType != Object.class && returnType.isAssignableFrom(CompletableFuture.class)) {
            return refusal == null ? CompletableFuture.completedFuture(value) : CompletableFuture.failedFuture(refusal);
        }
        if (refusal != null) throw refusal;
        if (returnType == void.class) return null;
        Object converted = convert(value, returnType);
        if (converted == null) {
            if (!returnType.isPrimitive()) return null;
            if (returnType == boolean.class) return Boolean.FALSE;
            return convert(0L, returnType);
        }
        if (box(returnType).isInstance(converted)) return converted;
        throw new StubRefusal("STUB_ANSWER_NOT_CONVERTIBLE: " + id + " answers " + converted.getClass().getSimpleName() + " for " + returnType.getName());
    }

    // A stub or observer becomes a proxy of the parameter's interface: its functional method, or each member by name.
    private static Object proxyFor(Collaborator collaborator, Class<?> parameter) {
        if (!parameter.isInterface()) return null;
        ClassLoader loader = parameter.getClassLoader() != null ? parameter.getClassLoader() : ConformanceBridge.class.getClassLoader();
        InvocationHandler handler = (proxy, method, args) -> {
            if (method.getDeclaringClass() == Object.class) {
                return switch (method.getName()) {
                    case "equals" -> proxy == args[0];
                    case "hashCode" -> System.identityHashCode(proxy);
                    default -> collaborator.kind + " " + collaborator.id;
                };
            }
            if (method.isDefault()) return InvocationHandler.invokeDefault(proxy, method, args);
            Collaborator answering = collaborator.members == null ? collaborator : collaborator.members.get(method.getName());
            if (answering == null) throw new StubRefusal("STUB_UNANSWERED: " + collaborator.id + "." + method.getName());
            return answering.answer(args == null ? new Object[0] : args, method.getReturnType());
        };
        return Proxy.newProxyInstance(loader, new Class<?>[] { parameter }, handler);
    }

    // A stream becomes the reader or writer kind the parameter takes.
    private static Object streamFor(StreamSpec stream, Class<?> parameter) {
        if (stream.text != null) {
            if (parameter.isAssignableFrom(BufferedReader.class)) return new BufferedReader(new StringReader(stream.text));
            if (parameter.isAssignableFrom(ByteArrayInputStream.class)) return new ByteArrayInputStream(stream.text.getBytes(StandardCharsets.UTF_8));
            return null;
        }
        if (parameter.isAssignableFrom(PrintWriter.class)) {
            StringWriter text = new StringWriter();
            PrintWriter writer = new PrintWriter(text, true);
            stream.written = () -> { writer.flush(); return text.toString(); };
            return writer;
        }
        if (parameter.isAssignableFrom(PrintStream.class)) {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            PrintStream printer = new PrintStream(bytes, true, StandardCharsets.UTF_8);
            stream.written = () -> { printer.flush(); return bytes.toString(StandardCharsets.UTF_8); };
            return printer;
        }
        return null;
    }

    // A value as JSON by the bridges' one rule: a record as its components, a plain object
    // as its public fields, a path as its string with / separators, a pattern as its
    // pattern, an enum as its name, an optional as its value or null. A value without a
    // JSON form is {"$native": true} when recorded, and a fault when answered.
    private static Object jsonForm(Object value, boolean recording) throws Fault {
        if (value == null || value instanceof String || value instanceof Boolean || value instanceof Number) return value;
        if (value instanceof Character character) return character.toString();
        if (value instanceof Enum<?> constant) return constant.name();
        if (value instanceof Path path) return path.toString().replace('\\', '/');
        if (value instanceof Pattern pattern) return pattern.pattern();
        if (value instanceof Optional<?> optional) return jsonForm(optional.orElse(null), recording);
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> members = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                if (!(entry.getKey() instanceof String key)) return noForm(value, recording);
                members.put(key, jsonForm(entry.getValue(), recording));
            }
            return members;
        }
        if (value instanceof Iterable<?> items) {
            List<Object> list = new ArrayList<>();
            for (Object item : items) list.add(jsonForm(item, recording));
            return list;
        }
        if (value.getClass().isArray()) {
            List<Object> list = new ArrayList<>();
            for (int index = 0; index < Array.getLength(value); index++) list.add(jsonForm(Array.get(value, index), recording));
            return list;
        }
        if (value.getClass().isRecord()) {
            Map<String, Object> members = new LinkedHashMap<>();
            for (RecordComponent component : value.getClass().getRecordComponents()) {
                try {
                    Method accessor = component.getAccessor();
                    accessor.setAccessible(true);
                    members.put(component.getName(), jsonForm(accessor.invoke(value), recording));
                } catch (ReflectiveOperationException | RuntimeException inaccessible) {
                    return noForm(value, recording);
                }
            }
            return members;
        }
        if (!(value instanceof Proxy) && !(value instanceof Runnable)) {
            Map<String, Object> members = new LinkedHashMap<>();
            for (Field field : value.getClass().getFields()) {
                if (Modifier.isStatic(field.getModifiers())) continue;
                try {
                    members.put(field.getName(), jsonForm(field.get(value), recording));
                } catch (IllegalAccessException inaccessible) {
                    return noForm(value, recording);
                }
            }
            if (!members.isEmpty()) return members;
        }
        return noForm(value, recording);
    }

    private static Object noForm(Object value, boolean recording) throws Fault {
        if (recording) return Map.of("$native", Boolean.TRUE);
        throw new Fault("VALUE_NOT_JSON", value.getClass().getName() + " has no JSON form");
    }

    // The JSON a collaborator records for a value; a value without a JSON form is {"$native": true}.
    private static Object recorded(Object value) {
        try {
            return jsonForm(value, true);
        } catch (Fault impossible) {
            return Map.of("$native", Boolean.TRUE);
        }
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
            instanceCollaborators.remove((String) request.get("release"));
            Map<String, Object> released = new LinkedHashMap<>();
            released.put("requestId", requestId);
            released.put("released", Boolean.TRUE);
            return released;
        }
        Object value;
        List<Collaborator> collaborators = new ArrayList<>();
        List<Collaborator> every = new ArrayList<>();
        try {
            value = invoke(request, collaborators);
        } catch (Fault fault) {
            SEQUENCE.clear();
            return report(requestId, "fault", fault.code, fault.getMessage());
        } catch (Throwable error) {
            Throwable refusal = error;
            while (refusal instanceof InvocationTargetException && refusal.getCause() != null) refusal = refusal.getCause();
            every.addAll(instanceCollaborators.getOrDefault((String) request.get("instance"), List.of()));
            every.addAll(collaborators);
            return drained(report(requestId, "refusal", codeOf(refusal), String.valueOf(refusal.getMessage())), every);
        }
        every.addAll(instanceCollaborators.getOrDefault((String) request.get("instance"), List.of()));
        every.addAll(collaborators);
        Map<String, Object> answered = new LinkedHashMap<>();
        answered.put("requestId", requestId);
        try {
            answered.put("value", jsonForm(value, false));
            JsonDocuments.canonicalize(answered);
        } catch (Fault fault) {
            SEQUENCE.clear();
            return report(requestId, "fault", fault.code, fault.getMessage());
        } catch (RuntimeException unencodable) {
            SEQUENCE.clear();
            return report(requestId, "fault", "VALUE_NOT_JSON", String.valueOf(unencodable.getMessage()));
        }
        return drained(answered, every);
    }

    // What the step's collaborators received while it was answered: calls of its stubs,
    // emissions of its observers, the order of both, and the text of its out streams;
    // nothing for a kind the step does not have.
    private static Map<String, Object> drained(Map<String, Object> answer, List<Collaborator> collaborators) {
        List<Object> order = new ArrayList<>(SEQUENCE);
        SEQUENCE.clear();
        Map<String, Object> calls = received(collaborators, "stub");
        Map<String, Object> observed = received(collaborators, "observer");
        if (calls != null) answer.put("calls", calls);
        if (observed != null) answer.put("observed", observed);
        if (calls != null || observed != null) answer.put("sequence", order);
        List<StreamSpec> streams = new ArrayList<>();
        for (Collaborator collaborator : collaborators) if (collaborator instanceof StreamSpec stream && stream.text == null) streams.add(stream);
        if (!streams.isEmpty()) {
            Map<String, Object> texts = new LinkedHashMap<>();
            for (StreamSpec stream : streams) {
                if (stream.written == null) continue;
                String text = stream.written.get();
                if (text.length() <= stream.taken) continue;
                texts.put(stream.id, (texts.get(stream.id) instanceof String before ? before : "") + text.substring(stream.taken));
                stream.taken = text.length();
            }
            answer.put("streams", texts);
        }
        return answer;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> received(List<Collaborator> collaborators, String kind) {
        Map<String, Object> byId = null;
        for (Collaborator collaborator : collaborators) {
            if (!collaborator.kind.equals(kind)) continue;
            if (byId == null) byId = new LinkedHashMap<>();
            if (collaborator.received.isEmpty()) continue;
            ((List<Object>) byId.computeIfAbsent(collaborator.id, id -> new ArrayList<>())).addAll(collaborator.received);
            collaborator.received.clear();
        }
        return byId;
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
    private Object invoke(Map<String, Object> request, List<Collaborator> collaborators) throws Throwable {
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
        boolean construct = Boolean.TRUE.equals(operation.get("construct"));
        if (Boolean.TRUE.equals(operation.get("factory"))) {
            if (!instances.containsKey(instance)) {
                List<Collaborator> lasting = new ArrayList<>();
                instanceCollaborators.put(instance, lasting);
                List<Object> factoryArguments = argumentsOf((List<Object>) operation.get("factoryArguments"), request, "configuration", operation, lasting);
                Object created = construct
                    ? call(type, null, null, factoryArguments, operationId, pure)
                    : call(type, null, export, factoryArguments, operationId, pure);
                if (operation.get("initialize") instanceof Map<?, ?> initialize) {
                    List<Object> initializeArguments = argumentsOf((List<Object>) initialize.get("arguments"), request, null, operation, lasting);
                    call(created.getClass(), created, (String) initialize.get("member"), initializeArguments, operationId, pure);
                }
                instances.put(instance, created);
            }
            Object created = instances.get(instance);
            List<Object> arguments = argumentsOf((List<Object>) operation.get("arguments"), request, "input", operation, collaborators);
            if (operation.get("invoke") instanceof String member) return decoded(operation, call(created.getClass(), created, member, arguments, operationId, pure));
            if (created instanceof Function<?, ?> function && arguments.size() == 1)
                return unchanged(pure, arguments, operationId, () -> settle(((Function<Object, Object>) function).apply(arguments.get(0))));
            if (created instanceof BiFunction<?, ?, ?> function && arguments.size() == 2)
                return unchanged(pure, arguments, operationId, () -> settle(((BiFunction<Object, Object, Object>) function).apply(arguments.get(0), arguments.get(1))));
            throw new Fault("FACTORY_RESULT_NOT_CALLABLE", operationId);
        }
        List<Object> arguments = argumentsOf((List<Object>) operation.get("arguments"), request, "input", operation, collaborators);
        // Without factory, construct makes each step's result a constructed value.
        if (construct) return decoded(operation, call(type, null, null, arguments, operationId, pure));
        if (!instances.containsKey(instance)) instances.put(instance, staticTarget(type, export) ? null : type.getDeclaredConstructor().newInstance());
        return decoded(operation, call(type, instances.get(instance), export, arguments, operationId, pure));
    }

    // A type is called statically when the export has a static overload or the type cannot be created.
    private static boolean staticTarget(Class<?> type, String export) {
        return methods(type, export).stream().anyMatch(method -> Modifier.isStatic(method.getModifiers()))
            || type.isInterface() || Modifier.isAbstract(type.getModifiers());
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

    // A variable-arity executable takes its trailing arguments as one declared list, or none.
    private static List<Object> arityOf(Executable executable, List<Object> arguments) {
        int count = executable.getParameterCount();
        if (!executable.isVarArgs()) return arguments;
        if (arguments.size() == count - 1) {
            List<Object> padded = new ArrayList<>(arguments);
            padded.add(List.of());
            return padded;
        }
        return arguments;
    }

    // Calls the named method of the type (or of the target), or its constructor when no name is given.
    private static Object call(Class<?> type, Object target, String export, List<Object> declared, String operationId, boolean pure) throws Throwable {
        List<Executable> candidates = new ArrayList<>();
        if (export == null) for (Constructor<?> constructor : type.getConstructors()) candidates.add(constructor);
        else candidates.addAll(methods(type, export));
        Fault last = new Fault("PROVIDER_NOT_RESOLVED", operationId + ": no " + (export == null ? "constructor of " + type.getName() : "method " + type.getName() + "." + export) + " takes " + declared.size() + " arguments");
        for (Executable executable : candidates) {
            List<Object> arguments = arityOf(executable, declared);
            if (executable.getParameterCount() != arguments.size()) continue;
            boolean isStatic = Modifier.isStatic(executable.getModifiers());
            if (executable instanceof Method && !isStatic && target == null) continue;
            Object[] converted = new Object[arguments.size()];
            boolean fits = true;
            for (int index = 0; index < converted.length; index++) {
                Class<?> parameter = executable.getParameterTypes()[index];
                Object given = arguments.get(index);
                Object argument = given instanceof StreamSpec stream ? streamFor(stream, parameter)
                    : given instanceof Collaborator collaborator ? proxyFor(collaborator, parameter)
                    : convert(given, parameter);
                if (given instanceof Collaborator collaborator && argument == null) {
                    fits = false;
                    last = new Fault("ARGUMENT_NOT_CONVERTIBLE", operationId + ": " + collaborator.kind + " " + collaborator.id + " as argument " + index + " to " + parameter.getSimpleName());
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

    // A JSON number crosses into an integral or floating parameter when it fits exactly, a
    // string into an enum parameter by name, a path into a string parameter as its text,
    // and a declared list into an array parameter item by item.
    @SuppressWarnings({ "unchecked", "rawtypes" })
    private static Object convert(Object argument, Class<?> parameter) {
        if (argument instanceof Path path && parameter == String.class) return path.toString();
        if (argument instanceof String name && parameter.isEnum()) {
            try {
                return Enum.valueOf((Class) parameter, name);
            } catch (IllegalArgumentException unknown) {
                return argument;
            }
        }
        if (argument instanceof List<?> items && parameter.isArray()) {
            Object array = Array.newInstance(parameter.getComponentType(), items.size());
            for (int index = 0; index < items.size(); index++) {
                Object item = convert(items.get(index), parameter.getComponentType());
                if (item != null && !box(parameter.getComponentType()).isInstance(item)) return argument;
                Array.set(array, index, item);
            }
            return array;
        }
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
    private static List<Object> argumentsOf(List<Object> declared, Map<String, Object> request, String fallback, Map<String, Object> operation, List<Collaborator> collaborators) throws Throwable {
        List<Object> specs = declared != null ? declared : fallback == null ? List.of() : List.of(Map.of("from", fallback));
        List<Object> values = new ArrayList<>();
        for (Object item : specs) {
            Map<String, Object> spec = (Map<String, Object>) item;
            if (spec.get("stub") instanceof Map<?, ?> stub) {
                values.add(stubOf((Map<String, Object>) stub, request, collaborators));
                continue;
            }
            if (spec.get("observer") instanceof Map<?, ?> observer) {
                values.add(observerOf((Map<String, Object>) observer, collaborators));
                continue;
            }
            if (spec.get("stream") instanceof Map<?, ?> stream) {
                values.add(streamOf((Map<String, Object>) stream, request, collaborators));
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
                List<Object> nestedArguments = argumentsOf(nested.get("arguments") == null ? List.of() : (List<Object>) nested.get("arguments"), request, null, operation, collaborators);
                values.add(call(type, null, (String) nested.get("providerExport"), nestedArguments, operationId, false));
                continue;
            }
            if ("directory".equals(spec.get("from"))) {
                values.add(directoryPath(request, (String) spec.get("path")));
                continue;
            }
            Object value;
            if (spec.containsKey("literal")) value = copy(spec.get("literal"));
            else value = copy(select(request.get((String) spec.get("from")), (String) spec.get("path")));
            values.add(encoded(value, (String) spec.get("encoding")));
        }
        return values;
    }

    private static Object select(Object source, String path) {
        if (path != null) for (String member : path.split("[.]")) source = source instanceof Map<?, ?> node ? node.get(member) : null;
        return source;
    }

    // A fresh directory of the vector, or a file inside it: <name> or <name>/<relative path>.
    private static Path directoryPath(Map<String, Object> request, String declared) throws Fault {
        String[] segments = declared.split("/");
        if (!(request.get("directories") instanceof Map<?, ?> directories) || !(directories.get(segments[0]) instanceof String directory)) {
            throw new Fault("DIRECTORY_NOT_DECLARED", segments[0]);
        }
        Path located = Path.of(directory);
        for (int index = 1; index < segments.length; index++) located = located.resolve(segments[index]);
        return located;
    }

    @SuppressWarnings("unchecked")
    private static StubSpec stubOf(Map<String, Object> declared, Map<String, Object> request, List<Collaborator> collaborators) {
        String id = (String) declared.get("id");
        if (declared.get("members") instanceof Map<?, ?> members) {
            Map<String, Collaborator> answering = new LinkedHashMap<>();
            for (Map.Entry<?, ?> member : members.entrySet()) {
                StubSpec memberStub = new StubSpec(id + "." + member.getKey(), answersOf(((Map<String, Object>) member.getValue()).get("answers"), request));
                collaborators.add(memberStub);
                answering.put((String) member.getKey(), memberStub);
            }
            StubSpec stub = new StubSpec(id, null);
            stub.members = answering;
            return stub;
        }
        StubSpec stub = new StubSpec(id, answersOf(declared.get("answers"), request));
        collaborators.add(stub);
        return stub;
    }

    private static ObserverSpec observerOf(Map<String, Object> declared, List<Collaborator> collaborators) {
        String id = (String) declared.get("id");
        if (declared.get("members") instanceof List<?> members) {
            Map<String, Collaborator> sinks = new LinkedHashMap<>();
            for (Object member : members) {
                ObserverSpec memberObserver = new ObserverSpec(id + "." + member);
                collaborators.add(memberObserver);
                sinks.put((String) member, memberObserver);
            }
            ObserverSpec observer = new ObserverSpec(id);
            observer.members = sinks;
            return observer;
        }
        ObserverSpec observer = new ObserverSpec(id);
        collaborators.add(observer);
        return observer;
    }

    private static StreamSpec streamOf(Map<String, Object> declared, Map<String, Object> request, List<Collaborator> collaborators) {
        if (declared.get("out") instanceof String name) {
            StreamSpec written = new StreamSpec(name, null);
            collaborators.add(written);
            return written;
        }
        Object text = declared.get("in") instanceof Map<?, ?> selected
            ? select(request.get((String) selected.get("from")), (String) selected.get("path"))
            : declared.get("in");
        return new StreamSpec("in", text == null ? "" : String.valueOf(text));
    }

    @SuppressWarnings("unchecked")
    private static List<Object> answersOf(Object answers, Map<String, Object> request) {
        if (answers instanceof List<?> table) return (List<Object>) table;
        if (!(answers instanceof Map<?, ?> selected)) return List.of();
        Object source = select(request.get((String) selected.get("from")), (String) selected.get("path"));
        return source instanceof List<?> table ? (List<Object>) copy(table) : List.of();
    }

    // A declared encoding turns the selected value into bytes, or a repository path into an absolute one.
    private static Object encoded(Object value, String encoding) {
        if ("utf-8".equals(encoding)) return String.valueOf(value).getBytes(StandardCharsets.UTF_8);
        if ("json-text".equals(encoding)) return JsonDocuments.canonicalize(value).getBytes(StandardCharsets.UTF_8);
        if ("base64".equals(encoding)) return java.util.Base64.getDecoder().decode(String.valueOf(value));
        if ("hex".equals(encoding)) return HexFormat.of().parseHex(String.valueOf(value));
        if ("path".equals(encoding)) return ROOT.resolve(String.valueOf(value)).normalize();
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
