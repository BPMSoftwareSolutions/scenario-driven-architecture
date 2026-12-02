package scenario.kernel.adapters;

import java.lang.reflect.Array;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.math.BigDecimal;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Future;
import scenario.kernel.platform.SemanticExecutionGraphScheduler;

/**
 * Generic declared-provider resolution and operation-program execution for the
 * Java target (python {@code adapters/declared_provider_operation.py}, csharp
 * {@code Graph/DeclaredProviderResolver.cs}).
 *
 * <p>A graph runner's {@code configuration.providers} entries are provider
 * profiles. Java resolves an entry whose {@code language} is {@code java}, or a
 * language-less entry whose module is a {@code .java} path or whose assembly is
 * a {@code .jar}; the module binding is {@link ProviderModules}'s. An entry for
 * another language is a host configuration failure only when the plan binds its
 * profile ({@code PROVIDER_LANGUAGE_UNAVAILABLE}, ADR-0019 section 4a). A
 * profile declared twice, or declared beside a provider the host already
 * supplies, is a conflict ({@code PROVIDER_AUTHORITY_DUPLICATE}).
 *
 * <p>An entry with {@code operations} runs its first operation's program: each
 * instruction invokes {@code new <Type>}, a public static method of the entry's
 * class by bare name, a public static method of a named class
 * ({@code static <binary class name>.<method>}), or a member chain of a scope
 * value ({@code a.b.method}, {@code a.field.$write}, {@code a.$computed.$read}
 * with a selector), binds the result, and releases what it bound in reverse
 * order. A method is resolved on the value's class when that class is
 * accessible, and otherwise among its accessible public supertypes: public, and
 * in a package its module exports. So a program reaches the JDK as the other
 * interpreters reach their standard libraries, through the public types a
 * factory's non-public implementation stands for. A credential parameter is
 * read from the input's data source or from a resolver the context supplies;
 * the kernel holds no credential store (KV-005).
 */
public final class DeclaredProviderOperation {
    public static final String TARGET_LANGUAGE = "java";
    private static final Object NO_CONVERSION = new Object();

    /** Resolves a credential parameter the input's data source does not carry. */
    @FunctionalInterface
    public interface CredentialResolver {
        String resolve(Map<String, Object> parameter, Object input) throws Exception;
    }

    private DeclaredProviderOperation() {}

    /** The base providers joined by every Java provider the configuration declares. */
    public static Map<String, SemanticExecutionGraphScheduler.Provider> resolveDeclaredProviders(
        Map<String, Object> configuration,
        Map<String, Object> context,
        Map<String, SemanticExecutionGraphScheduler.Provider> baseProviders,
        Set<String> requiredProfiles
    ) throws Exception {
        Map<String, SemanticExecutionGraphScheduler.Provider> providers =
            new LinkedHashMap<>(baseProviders == null ? Map.of() : baseProviders);
        Object declared = configuration == null ? null : configuration.get("providers");
        Set<String> declaredIds = new LinkedHashSet<>();
        Map<String, String> unavailable = new LinkedHashMap<>();
        for (Object item : declared instanceof List<?> list ? list : List.of()) {
            if (!(item instanceof Map<?, ?> raw)) continue;
            Map<String, Object> entry = cast(raw);
            String profileId = text(entry.get("providerProfileId"));
            if (entry.get("language") instanceof String language && !TARGET_LANGUAGE.equals(language)) {
                if (profileId != null) unavailable.put(profileId, language);
                continue;
            }
            if (!(entry.get("language") instanceof String) && !javaShaped(entry)) continue;
            if (profileId == null) throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID");
            if (!declaredIds.add(profileId) || providers.containsKey(profileId)) {
                throw new IllegalStateException("PROVIDER_AUTHORITY_DUPLICATE:" + profileId);
            }
            providers.put(profileId, resolveDeclaredProvider(entry, configuration, context));
        }
        for (Map.Entry<String, String> entry : unavailable.entrySet()) {
            if (providers.containsKey(entry.getKey())) continue;
            if (requiredProfiles != null && !requiredProfiles.contains(entry.getKey())) continue;
            throw new IllegalStateException("PROVIDER_LANGUAGE_UNAVAILABLE: '" + entry.getKey() + "' is declared for '"
                + entry.getValue() + "', not '" + TARGET_LANGUAGE + "'.");
        }
        return providers;
    }

    /** One declared Java provider: its operation program, its factory's provider, or its static export. */
    public static SemanticExecutionGraphScheduler.Provider resolveDeclaredProvider(
        Map<String, Object> entry,
        Map<String, Object> configuration,
        Map<String, Object> context
    ) throws Exception {
        Map<String, Object> resolvedContext = context == null ? Map.of() : context;
        Path sdaRoot = sdaRoot(resolvedContext);
        if (entry.get("operations") instanceof List<?> operations && !operations.isEmpty()
            && operations.get(0) instanceof Map<?, ?> operation) {
            Class<?> type = ProviderModules.load(module(entry), text(entry.get("providerModuleRoot")),
                assembly(entry), sdaRoot);
            return operationProvider(type, cast(operation), resolvedContext);
        }
        ProviderModules.Export export = ProviderModules.export(entry, null, sdaRoot);
        if (export == null) {
            throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_EXPORT_MISSING:" + exportName(entry));
        }
        if (Boolean.TRUE.equals(entry.get("factory"))) {
            Object created = export.invoke(resolvedContext);
            if (created instanceof SemanticExecutionGraphScheduler.Provider provider) return provider;
            throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_FACTORY_INVALID:" + entry.get("providerProfileId"));
        }
        return (input, graphContext) -> outcome(export.invoke(input, graphContext));
    }

    static SemanticExecutionGraphScheduler.ProviderOutcome outcome(Object result) {
        return result instanceof SemanticExecutionGraphScheduler.ProviderOutcome outcome
            ? outcome : new SemanticExecutionGraphScheduler.ProviderOutcome(result);
    }

    // ------------------------------------------------------------------ operation program

    private static SemanticExecutionGraphScheduler.Provider operationProvider(
        Class<?> type, Map<String, Object> operation, Map<String, Object> context
    ) {
        return (input, graphContext) -> {
            Map<String, Object> scope = new LinkedHashMap<>();
            for (Object rawParameter : list(operation.get("parameters"))) {
                if (!(rawParameter instanceof Map<?, ?> raw) || !(raw.get("name") instanceof String)) {
                    throw new IllegalStateException("DECLARED_PROVIDER_PARAMETER_NAME_MISSING");
                }
                Map<String, Object> parameter = cast(raw);
                String name = (String) parameter.get("name");
                Object source = parameter.get("source");
                if ("input".equals(source) || "configuration".equals(source)) {
                    String path = parameter.get("path") instanceof String declared ? declared : name;
                    Object value = "input".equals(source) ? select(input, path)
                        : bindingConfiguration(graphContext, path, name);
                    if ("json-text".equals(parameter.get("encoding")) && !(value instanceof String)) {
                        value = JsonDocuments.compact(value);
                    }
                    scope.put(name, value);
                } else if ("credential".equals(source)) {
                    scope.put(name, credential(parameter, input, context));
                } else {
                    throw new IllegalStateException("DECLARED_PROVIDER_PARAMETER_SOURCE_UNSUPPORTED:" + source);
                }
            }

            // Every bound resource is released, in reverse order, whether the
            // program completes or refuses part way through.
            List<Map.Entry<String, Map<String, Object>>> releases = new ArrayList<>();
            try {
                for (Object rawInstruction : list(operation.get("program"))) {
                    if (!(rawInstruction instanceof Map<?, ?> raw) || !(raw.get("invocation") instanceof String)) {
                        throw new IllegalStateException("DECLARED_PROVIDER_INVOCATION_MISSING");
                    }
                    Map<String, Object> instruction = cast(raw);
                    String invocation = (String) instruction.get("invocation");
                    List<Object> arguments = new ArrayList<>();
                    for (Object argument : list(instruction.get("arguments"))) arguments.add(evaluate(argument, scope, input));
                    Object value = invoke(type, invocation, arguments, scope, instruction, input);
                    if (instruction.get("bind") instanceof String bind && !bind.isEmpty()) {
                        scope.put(bind, value);
                        if (instruction.get("release") instanceof Map<?, ?> release) releases.add(Map.entry(bind, cast(release)));
                    }
                }
            } finally {
                for (int index = releases.size() - 1; index >= 0; index--) {
                    release(releases.get(index).getKey(), releases.get(index).getValue(), scope);
                }
            }

            Map<String, Object> result = operation.get("result") instanceof Map<?, ?> raw ? cast(raw) : Map.of();
            Object value = scope.get(result.get("from") instanceof String from ? from : "value");
            if ("json-text".equals(result.get("encoding")) && value instanceof String encoded) {
                value = JsonDocuments.parse(encoded);
            }
            return new SemanticExecutionGraphScheduler.ProviderOutcome(value);
        };
    }

    private static Object invoke(
        Class<?> type, String invocation, List<Object> arguments, Map<String, Object> scope,
        Map<String, Object> instruction, Object input
    ) throws Exception {
        boolean await = Boolean.TRUE.equals(instruction.get("await"));
        if (invocation.startsWith("new ")) {
            String declaredName = invocation.substring(4).trim();
            Class<?> constructed = declaredName.equals(type.getSimpleName()) || declaredName.equals(type.getName())
                ? type : loadSibling(type, declaredName, "DECLARED_PROVIDER_CONSTRUCTOR_MISSING:");
            return construct(constructed, declaredName, arguments);
        }
        if (invocation.startsWith("static ")) {
            String declared = invocation.substring(7).trim();
            int split = declared.lastIndexOf('.');
            if (split <= 0 || split == declared.length() - 1) {
                throw new IllegalStateException("DECLARED_PROVIDER_INVOCATION_INVALID:" + invocation);
            }
            Class<?> owner = loadSibling(type, declared.substring(0, split), "DECLARED_PROVIDER_CLASS_MISSING:");
            return settle(invokeMethod(null, owner, declared.substring(split + 1), arguments), await);
        }
        if (!invocation.contains(".")) {
            return settle(invokeMethod(null, type, invocation, arguments), await);
        }
        String[] segments = invocation.split("\\.", -1);
        Object current = scope.get(segments[0]);
        if (current == null) throw new IllegalStateException("DECLARED_PROVIDER_TARGET_MISSING:" + segments[0]);
        for (int index = 1; index < segments.length; index++) {
            String segment = segments[index];
            if (index + 1 < segments.length && "$write".equals(segments[index + 1])) {
                Object written = arguments.isEmpty() ? null : arguments.get(0);
                writeMember(current, segment, written);
                return written;
            }
            if ("$computed".equals(segment)) {
                if (index + 1 >= segments.length || !"$read".equals(segments[index + 1])) {
                    throw new IllegalStateException("DECLARED_PROVIDER_COMPUTED_INVOCATION_INVALID:" + invocation);
                }
                return readComputed(current, evaluate(instruction.get("selector"), scope, input));
            }
            if (index == segments.length - 1) {
                return settle(invokeMethod(current, current.getClass(), segment, arguments), await);
            }
            current = readMember(current, segment);
            if (current == null) throw new IllegalStateException("DECLARED_PROVIDER_MEMBER_MISSING:" + segment);
        }
        return current;
    }

    private static void release(String name, Map<String, Object> release, Map<String, Object> scope) throws Exception {
        String[] segments = String.valueOf(release.get("invocation") == null ? "" : release.get("invocation")).split("\\.", -1);
        Object current = segments.length >= 2 ? scope.get(segments[0]) : scope.get(name);
        for (int index = 1; index < segments.length && current != null; index++) {
            if (index == segments.length - 1) {
                Method method = publicMethod(current.getClass(), segments[index], List.of());
                if (method != null) settle(call(method, current, new Object[0]), Boolean.TRUE.equals(release.get("await")));
            } else {
                current = readMember(current, segments[index]);
            }
        }
    }

    // ------------------------------------------------------------------ expressions and parameters

    private static Object evaluate(Object expression, Map<String, Object> scope, Object input) {
        if (!(expression instanceof Map<?, ?> raw)) return copy(expression);
        Map<String, Object> declared = cast(raw);
        Object op = declared.get("op");
        if ("path".equals(op)) {
            Object source = "input".equals(declared.get("from")) ? input : scope;
            return select(source, declared.get("path") instanceof String path ? path : "");
        }
        if ("literal".equals(op)) return copy(declared.get("value"));
        if ("array".equals(op)) {
            List<Object> items = new ArrayList<>();
            for (Object item : list(declared.get("items"))) items.add(evaluate(item, scope, input));
            return items;
        }
        if ("join".equals(op)) {
            Object values = evaluate(declared.get("value"), scope, input);
            String separator = declared.get("separator") instanceof String text ? text : "";
            List<String> parts = new ArrayList<>();
            for (Object item : values instanceof List<?> items ? items : List.of()) parts.add(String.valueOf(item));
            return String.join(separator, parts);
        }
        throw new IllegalStateException("DECLARED_PROVIDER_EXPRESSION_UNSUPPORTED:" + op);
    }

    private static Object select(Object value, String path) {
        if (value == null || path == null || path.isEmpty()) return value;
        Object current = value;
        for (String segment : path.split("\\.", -1)) {
            if (current == null) return null;
            if (current instanceof Map<?, ?> map) {
                current = map.get(segment);
            } else if (current instanceof List<?> items && isIndex(segment)) {
                int index = Integer.parseInt(segment);
                current = index < items.size() ? items.get(index) : null;
            } else {
                current = memberOrNull(current, segment);
            }
        }
        return current;
    }

    private static Object bindingConfiguration(SemanticExecutionGraphScheduler.ExecutionContext context, String path, String name) {
        // The configuration source reads only the invoking cell's port binding configuration.
        Map<String, Object> cell = context == null ? null : context.configuration();
        Object binding = cell == null ? null : cell.get("binding");
        Object configuration = binding instanceof Map<?, ?> map ? map.get("configuration") : null;
        if (!(configuration instanceof Map<?, ?>)) throw new IllegalStateException("DECLARED_PROVIDER_CONFIGURATION_ABSENT:" + name);
        Object value = select(configuration, path);
        if (value == null) throw new IllegalStateException("DECLARED_PROVIDER_CONFIGURATION_VALUE_MISSING:" + name);
        return value;
    }

    private static String credential(Map<String, Object> parameter, Object input, Map<String, Object> context) throws Exception {
        Object dataSourceSpec = parameter.get("dataSource");
        Object idPath = dataSourceSpec instanceof Map<?, ?> spec ? spec.get("idPath") : null;
        Object dataSource = idPath instanceof String path ? select(input, path) : input;
        if (dataSource instanceof Map<?, ?> source && parameter.get("connectionPath") instanceof String connectionPath
            && source.get(connectionPath) instanceof String connection && !connection.isEmpty()) {
            return connection;
        }
        Object resolver = context.get("resolveProviderCredential");
        if (!(resolver instanceof CredentialResolver credentials)) {
            throw new IllegalStateException("DECLARED_PROVIDER_CREDENTIAL_RESOLVER_MISSING:" + parameter.get("name"));
        }
        String value = credentials.resolve(parameter, input);
        if (value == null || value.isEmpty()) {
            throw new IllegalStateException("DECLARED_PROVIDER_CREDENTIAL_NOT_RESOLVED:" + parameter.get("name"));
        }
        return value;
    }

    // ------------------------------------------------------------------ reflection

    /** A named class: a binary name, or a simple name in the entry's own package. */
    private static Class<?> loadSibling(Class<?> type, String name, String refusal) {
        String qualified = name.contains(".") ? name
            : type.getPackageName().isEmpty() ? name : type.getPackageName() + "." + name;
        try {
            return Class.forName(qualified, true, type.getClassLoader());
        } catch (ClassNotFoundException missing) {
            throw new IllegalStateException(refusal + name);
        }
    }

    private static Object construct(Class<?> type, String declaredName, List<Object> arguments) throws Exception {
        for (Constructor<?> constructor : type.getConstructors()) {
            Object[] converted = bind(constructor.getParameterTypes(), arguments);
            if (converted == null) continue;
            try {
                return constructor.newInstance(converted);
            } catch (InvocationTargetException failure) {
                throw unwrap(failure);
            }
        }
        throw new IllegalStateException("DECLARED_PROVIDER_CONSTRUCTOR_MISSING:" + declaredName);
    }

    private static Object invokeMethod(Object target, Class<?> type, String name, List<Object> arguments) throws Exception {
        Method method = publicMethod(type, name, arguments);
        if (method == null || (target == null) != Modifier.isStatic(method.getModifiers())) {
            throw new IllegalStateException("DECLARED_PROVIDER_METHOD_MISSING:" + name);
        }
        return call(method, target, bind(method.getParameterTypes(), arguments));
    }

    /**
     * The public method of that name whose parameters accept the arguments: on
     * the class itself when it is accessible, and otherwise on its nearest
     * accessible supertypes, superclass before interfaces.
     */
    private static Method publicMethod(Class<?> type, String name, List<Object> arguments) {
        java.util.ArrayDeque<Class<?>> pending = new java.util.ArrayDeque<>();
        pending.add(type);
        Set<Class<?>> seen = new LinkedHashSet<>();
        while (!pending.isEmpty()) {
            Class<?> candidate = pending.removeFirst();
            if (!seen.add(candidate)) continue;
            if (accessible(candidate)) {
                for (Method method : candidate.getMethods()) {
                    if (method.getName().equals(name) && bind(method.getParameterTypes(), arguments) != null) return method;
                }
                continue;
            }
            if (candidate.getSuperclass() != null) pending.addLast(candidate.getSuperclass());
            pending.addAll(List.of(candidate.getInterfaces()));
        }
        return null;
    }

    /** Public, enclosed only by public classes, and in a package its module exports. */
    private static boolean accessible(Class<?> type) {
        return Modifier.isPublic(type.getModifiers())
            && (type.getEnclosingClass() == null || accessible(type.getEnclosingClass()))
            && type.getModule().isExported(type.getPackageName());
    }

    private static Object call(Method method, Object target, Object[] arguments) throws Exception {
        try {
            return method.invoke(target, arguments);
        } catch (InvocationTargetException failure) {
            throw unwrap(failure);
        }
    }

    private static Exception unwrap(InvocationTargetException failure) {
        Throwable cause = failure.getCause();
        if (cause instanceof Exception exception) return exception;
        if (cause instanceof Error error) throw error;
        return failure;
    }

    private static Object settle(Object value, boolean await) throws Exception {
        if (!await) return value;
        try {
            if (value instanceof CompletionStage<?> stage) return stage.toCompletableFuture().get();
            if (value instanceof Future<?> future) return future.get();
        } catch (ExecutionException failure) {
            if (failure.getCause() instanceof Exception exception) throw exception;
            throw failure;
        }
        return value;
    }

    private static Object[] bind(Class<?>[] types, List<Object> arguments) {
        if (types.length != arguments.size()) return null;
        Object[] converted = new Object[types.length];
        for (int index = 0; index < types.length; index++) {
            Object value = convert(arguments.get(index), types[index]);
            if (value == NO_CONVERSION) return null;
            converted[index] = value;
        }
        return converted;
    }

    /** A JSON argument as the declared parameter type, or NO_CONVERSION when it does not fit. */
    private static Object convert(Object value, Class<?> type) {
        if (value == null) return type.isPrimitive() ? NO_CONVERSION : null;
        Class<?> boxed = ProviderModules.box(type);
        if (boxed.isInstance(value)) return value;
        if (value instanceof Number number && !(value instanceof BigDecimal && (boxed == Integer.class || boxed == Long.class))) {
            if (boxed == Integer.class && number.longValue() == number.intValue()) return number.intValue();
            if (boxed == Long.class) return number.longValue();
            if (boxed == Double.class) return number.doubleValue();
            if (boxed == Float.class) return number.floatValue();
            if (boxed == BigDecimal.class) return new BigDecimal(number.toString());
        }
        return NO_CONVERSION;
    }

    private static Object readMember(Object target, String name) throws Exception {
        if (target instanceof Map<?, ?> map) return map.get(name);
        Object value = memberOrNull(target, name);
        if (value == null && !hasMember(target.getClass(), name)) {
            throw new IllegalStateException("DECLARED_PROVIDER_MEMBER_MISSING:" + name);
        }
        return value;
    }

    private static Object memberOrNull(Object target, String name) {
        try {
            Field field = target.getClass().getField(name);
            if (!Modifier.isStatic(field.getModifiers())) return field.get(target);
        } catch (ReflectiveOperationException absent) {
            // Not a public field; a getter may answer.
        }
        for (String getter : List.of(name, "get" + capitalized(name), "is" + capitalized(name))) {
            Method method = publicMethod(target.getClass(), getter, List.of());
            if (method != null && !Modifier.isStatic(method.getModifiers())) {
                try {
                    return method.invoke(target);
                } catch (ReflectiveOperationException failure) {
                    return null;
                }
            }
        }
        return null;
    }

    private static boolean hasMember(Class<?> type, String name) {
        try {
            type.getField(name);
            return true;
        } catch (NoSuchFieldException absent) {
            for (Method method : type.getMethods()) {
                String declared = method.getName();
                if (method.getParameterCount() == 0
                    && (declared.equals(name) || declared.equals("get" + capitalized(name)) || declared.equals("is" + capitalized(name)))) {
                    return true;
                }
            }
            return false;
        }
    }

    @SuppressWarnings("unchecked")
    private static void writeMember(Object target, String name, Object value) throws Exception {
        if (target instanceof Map<?, ?> map) {
            ((Map<String, Object>) map).put(name, value);
            return;
        }
        try {
            Field field = target.getClass().getField(name);
            Object converted = convert(value, field.getType());
            if (!Modifier.isStatic(field.getModifiers()) && !Modifier.isFinal(field.getModifiers()) && converted != NO_CONVERSION) {
                field.set(target, converted);
                return;
            }
        } catch (NoSuchFieldException absent) {
            // A setter may accept it.
        }
        Method setter = publicMethod(target.getClass(), "set" + capitalized(name), java.util.Collections.singletonList(value));
        if (setter == null) throw new IllegalStateException("DECLARED_PROVIDER_WRITE_MEMBER_MISSING:" + name);
        call(setter, target, bind(setter.getParameterTypes(), java.util.Collections.singletonList(value)));
    }

    private static Object readComputed(Object target, Object selector) {
        if (target == null) return null;
        if (selector instanceof Number number && !(selector instanceof BigDecimal)) {
            int index = number.intValue();
            if (target instanceof List<?> items) return index >= 0 && index < items.size() ? items.get(index) : null;
            if (target.getClass().isArray()) return index >= 0 && index < Array.getLength(target) ? Array.get(target, index) : null;
            return null;
        }
        if (selector instanceof String key) {
            if (target instanceof Map<?, ?> map) return map.get(key);
            return memberOrNull(target, key);
        }
        return null;
    }

    // ------------------------------------------------------------------ helpers

    private static boolean javaShaped(Map<String, Object> entry) {
        String module = module(entry);
        String assembly = assembly(entry);
        return (module != null && module.endsWith(".java")) || (assembly != null && assembly.endsWith(".jar"));
    }

    private static String module(Map<String, Object> entry) {
        return text(entry.get("providerModule")) != null ? text(entry.get("providerModule"))
            : text(entry.get("module")) != null ? text(entry.get("module")) : text(entry.get("type"));
    }

    private static String assembly(Map<String, Object> entry) {
        return text(entry.get("providerAssembly")) != null ? text(entry.get("providerAssembly")) : text(entry.get("assembly"));
    }

    private static String exportName(Map<String, Object> entry) {
        return text(entry.get("providerExport")) != null ? text(entry.get("providerExport"))
            : text(entry.get("export")) != null ? text(entry.get("export")) : text(entry.get("method"));
    }

    private static Path sdaRoot(Map<String, Object> context) {
        Object root = context.get("sdaRoot");
        if (root instanceof Path path) return path;
        return root instanceof String text && !text.isEmpty() ? Path.of(text) : null;
    }

    private static boolean isIndex(String segment) {
        if (segment.isEmpty()) return false;
        for (int index = 0; index < segment.length(); index++) {
            if (!Character.isDigit(segment.charAt(index))) return false;
        }
        return true;
    }

    private static String capitalized(String name) {
        return name.isEmpty() ? name : Character.toUpperCase(name.charAt(0)) + name.substring(1);
    }

    private static Object copy(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> result = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) result.put(String.valueOf(entry.getKey()), copy(entry.getValue()));
            return result;
        }
        if (value instanceof List<?> items) {
            List<Object> result = new ArrayList<>(items.size());
            for (Object item : items) result.add(copy(item));
            return result;
        }
        return value;
    }

    private static List<?> list(Object value) {
        return value instanceof List<?> items ? items : List.of();
    }

    private static String text(Object value) {
        return value instanceof String text && !text.isEmpty() ? text : null;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }
}
