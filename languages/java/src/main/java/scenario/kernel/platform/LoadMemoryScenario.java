package scenario.kernel.platform;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.tools.Diagnostic;
import javax.tools.DiagnosticCollector;
import javax.tools.FileObject;
import javax.tools.ForwardingJavaFileManager;
import javax.tools.JavaCompiler;
import javax.tools.JavaFileObject;
import javax.tools.SimpleJavaFileObject;
import javax.tools.StandardJavaFileManager;
import javax.tools.ToolProvider;

public final class LoadMemoryScenario {
    public static final String ORIGIN = "sidefx-memory://body/";

    private static final Pattern DEPENDENCY_BLOCK =
        Pattern.compile("<dependency\\b[^>]*>(.*?)</dependency>", Pattern.DOTALL);
    private static final Pattern GROUP_ID = Pattern.compile("<groupId>\\s*([^<]+?)\\s*</groupId>");
    private static final Pattern ARTIFACT_ID = Pattern.compile("<artifactId>\\s*([^<]+?)\\s*</artifactId>");
    private static final Pattern VERSION = Pattern.compile("<version>\\s*([^<]+?)\\s*</version>");

    private LoadMemoryScenario() {}

    public static final class MemoryScenario {
        private final Function<Object, Object> invoker;
        private final List<Map<String, Object>> accesses;
        private final List<Map<String, Object>> modules;
        private final List<Map<String, Object>> externalDependencies;

        private MemoryScenario(
            Function<Object, Object> invoker,
            List<Map<String, Object>> accesses,
            List<Map<String, Object>> modules,
            List<Map<String, Object>> externalDependencies
        ) {
            this.invoker = invoker;
            this.accesses = List.copyOf(accesses);
            this.modules = List.copyOf(modules);
            this.externalDependencies = List.copyOf(externalDependencies);
        }

        public Object createScenario(Object argument) {
            return invoker.apply(argument);
        }

        public List<Map<String, Object>> accesses() {
            return accesses;
        }

        public List<Map<String, Object>> modules() {
            return modules;
        }

        public List<Map<String, Object>> externalDependencies() {
            return externalDependencies;
        }
    }

    public static MemoryScenario load(Map<String, Object> plan) {
        Map<String, Map<String, Object>> files = new LinkedHashMap<>();
        for (Object candidate : list(plan.get("files"))) {
            Map<String, Object> file = map(candidate);
            String relativePath = text(file.get("relativePath"));
            if (relativePath == null || !relativePath.contains("/body/")) continue;
            String id = resourceId(relativePath);
            if (files.containsKey(id)) throw new IllegalStateException("MEMORY_RESOURCE_COLLISION");
            String digest = text(file.get("digest"));
            if (!digest(text(file.get("content"))).equals(digest)) {
                throw new IllegalStateException("MEMORY_RESOURCE_DIGEST_MISMATCH:" + relativePath);
            }
            files.put(id, file);
        }

        List<Map<String, Object>> accesses = new ArrayList<>();
        Function<String, Map<String, Object>> resource = id -> {
            Map<String, Object> file = files.get(id);
            if (file == null) throw new IllegalStateException("MEMORY_RESOURCE_UNAVAILABLE:" + id);
            Map<String, Object> access = new LinkedHashMap<>();
            access.put("kind", "resource");
            access.put("id", id);
            access.put("digest", file.get("digest"));
            accesses.add(access);
            return file;
        };

        List<Map<String, Object>> externalDependencies = externalDependencies(files.values(), plan, accesses);

        // The plan is admitted whole (resources, dependencies, the selected
        // scenario) before any source is compiled, as every kernel's loader does.
        String selectedScenarioId = text(plan.get("selectedScenarioId"));
        boolean selected = false;
        for (Object candidate : list(plan.get("receipts"))) {
            Map<String, Object> receipt = map(candidate);
            Map<String, Object> receiptPlan = map(receipt.get("plan"));
            if (Objects.equals(text(receiptPlan.get("scenarioId")), selectedScenarioId)) {
                selected = true;
                break;
            }
        }
        if (!selected) throw new IllegalStateException("MEMORY_SELECTED_SCENARIO_MISSING");

        List<JavaFileObject> sources = new ArrayList<>();
        List<Map<String, Object>> modules = new ArrayList<>();
        for (Map.Entry<String, Map<String, Object>> entry : files.entrySet()) {
            String relativePath = text(entry.getValue().get("relativePath"));
            if (relativePath == null || !relativePath.endsWith(".java")) continue;
            Map<String, Object> loaded = resource.apply(entry.getKey());
            sources.add(new MemorySource(logicalPath(relativePath), text(loaded.get("content"))));
            Map<String, Object> module = new LinkedHashMap<>();
            module.put("id", entry.getKey());
            module.put("digest", loaded.get("digest"));
            modules.add(module);
        }
        if (sources.isEmpty()) throw new IllegalStateException("MEMORY_MODULE_TYPE_UNSUPPORTED");

        Map<String, byte[]> classes = compile(sources);

        return new MemoryScenario(compositionInvoker(classes), accesses, modules, externalDependencies);
    }

    private static String resourceId(String relativePath) {
        if (relativePath.startsWith("/") || relativePath.contains("?") || relativePath.contains("#")) {
            throw new IllegalStateException("MEMORY_RESOURCE_PATH_INVALID");
        }
        for (String segment : relativePath.split("/", -1)) {
            if (segment.equals("..")) throw new IllegalStateException("MEMORY_RESOURCE_PATH_INVALID");
        }
        return ORIGIN + relativePath;
    }

    private static String logicalPath(String relativePath) {
        int marker = relativePath.indexOf("/body/");
        return marker < 0 ? relativePath : relativePath.substring(marker + "/body/".length());
    }

    private static String digest(String content) {
        try {
            byte[] hashed = MessageDigest.getInstance("SHA-256").digest(content.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(hashed.length * 2);
            for (byte value : hashed) {
                hex.append(Character.forDigit((value >> 4) & 0xf, 16));
                hex.append(Character.forDigit(value & 0xf, 16));
            }
            return "sha256:" + hex;
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    private static List<Map<String, Object>> externalDependencies(
        Collection<Map<String, Object>> files,
        Map<String, Object> plan,
        List<Map<String, Object>> accesses
    ) {
        Map<String, String> admitted = new LinkedHashMap<>();
        for (Object candidate : list(plan.get("admittedExternalDependencies"))) {
            Map<String, Object> entry = map(candidate);
            admitted.put(text(entry.get("name")), text(entry.get("version")));
        }
        List<Map<String, Object>> evidence = new ArrayList<>();
        for (DeclaredDependency declared : declaredDependencies(files)) {
            if (!admitted.containsKey(declared.name())) {
                throw new IllegalStateException("MEMORY_EXTERNAL_DEPENDENCY_NOT_ADMITTED:" + declared.name());
            }
            String observed = resolveVersion(artifactId(declared.name()));
            if (observed == null) {
                throw new IllegalStateException("MEMORY_EXTERNAL_DEPENDENCY_VERSION_MISMATCH:" + declared.name());
            }
            String admittedVersion = admitted.get(declared.name());
            if ((declared.version() != null && !declared.version().equals(observed))
                || (admittedVersion != null && !admittedVersion.equals(observed))) {
                throw new IllegalStateException("MEMORY_EXTERNAL_DEPENDENCY_VERSION_MISMATCH:" + declared.name());
            }
            Map<String, Object> access = new LinkedHashMap<>();
            access.put("kind", "installed-dependency");
            access.put("specifier", declared.name());
            access.put("version", observed);
            accesses.add(access);
            Map<String, Object> dependency = new LinkedHashMap<>();
            dependency.put("name", declared.name());
            dependency.put("version", observed);
            evidence.add(dependency);
        }
        return evidence;
    }

    private record DeclaredDependency(String name, String version) {}

    private static List<DeclaredDependency> declaredDependencies(Collection<Map<String, Object>> files) {
        List<DeclaredDependency> declared = new ArrayList<>();
        for (Map<String, Object> file : files) {
            String relativePath = text(file.get("relativePath"));
            if (relativePath == null || !relativePath.endsWith("pom.xml")) continue;
            Matcher blocks = DEPENDENCY_BLOCK.matcher(text(file.get("content")));
            while (blocks.find()) {
                String block = blocks.group(1);
                String groupId = firstGroup(GROUP_ID, block);
                String artifactId = firstGroup(ARTIFACT_ID, block);
                if (groupId == null || artifactId == null) continue;
                declared.add(new DeclaredDependency(groupId + ":" + artifactId, firstGroup(VERSION, block)));
            }
        }
        return declared;
    }

    private static String artifactId(String name) {
        int separator = name.lastIndexOf(':');
        return separator < 0 ? name : name.substring(separator + 1);
    }

    private static String resolveVersion(String artifactId) {
        String classPath = System.getProperty("java.class.path", "");
        for (String entry : classPath.split(Pattern.quote(File.pathSeparator))) {
            if (!entry.endsWith(".jar")) continue;
            String fileName = Path.of(entry).getFileName().toString();
            if (fileName.startsWith(artifactId + "-") && fileName.endsWith(".jar")) {
                return fileName.substring(artifactId.length() + 1, fileName.length() - ".jar".length());
            }
        }
        return null;
    }

    private static Map<String, byte[]> compile(List<JavaFileObject> sources) {
        JavaCompiler compiler = ToolProvider.getSystemJavaCompiler();
        if (compiler == null) {
            throw new IllegalStateException("MEMORY_MODULE_COMPILATION_FAILED:no system Java compiler");
        }
        DiagnosticCollector<JavaFileObject> diagnostics = new DiagnosticCollector<>();
        try (StandardJavaFileManager standard = compiler.getStandardFileManager(diagnostics, null, StandardCharsets.UTF_8)) {
            MemoryFileManager manager = new MemoryFileManager(standard);
            List<String> options = List.of(
                "-classpath", System.getProperty("java.class.path", ""), "-proc:none");
            JavaCompiler.CompilationTask task = compiler.getTask(null, manager, diagnostics, options, null, sources);
            if (!Boolean.TRUE.equals(task.call())) {
                String message = diagnostics.getDiagnostics().stream()
                    .filter(diagnostic -> diagnostic.getKind() == Diagnostic.Kind.ERROR)
                    .map(Object::toString)
                    .findFirst()
                    .orElse("compilation failed");
                throw new IllegalStateException("MEMORY_MODULE_COMPILATION_FAILED:" + message);
            }
            return manager.classes();
        } catch (IOException error) {
            throw new IllegalStateException("MEMORY_MODULE_COMPILATION_FAILED:" + error, error);
        }
    }

    private static Function<Object, Object> compositionInvoker(Map<String, byte[]> classes) {
        MemoryClassLoader loader = new MemoryClassLoader(classes);
        for (String binaryName : classes.keySet()) {
            if (binaryName.contains("$")) continue;
            Class<?> candidate;
            try {
                candidate = loader.loadClass(binaryName);
            } catch (ClassNotFoundException | LinkageError error) {
                continue;
            }
            if (!candidate.getSimpleName().equals("Composition")) continue;
            if (!java.lang.reflect.Modifier.isPublic(candidate.getModifiers())) continue;
            java.lang.reflect.Method method = createScenarioMethod(candidate);
            if (method == null) throw new IllegalStateException("MEMORY_COMPOSITION_ENTRY_MISSING");
            boolean acceptsArgument = method.getParameterCount() == 1;
            return argument -> {
                try {
                    return acceptsArgument ? method.invoke(null, argument) : method.invoke(null);
                } catch (java.lang.reflect.InvocationTargetException error) {
                    Throwable cause = error.getCause();
                    if (cause instanceof RuntimeException runtime) throw runtime;
                    if (cause instanceof Error fatal) throw fatal;
                    throw new IllegalStateException(cause);
                } catch (ReflectiveOperationException error) {
                    throw new IllegalStateException(error);
                }
            };
        }
        throw new IllegalStateException("MEMORY_COMPOSITION_ENTRY_MISSING");
    }

    private static java.lang.reflect.Method createScenarioMethod(Class<?> composition) {
        java.lang.reflect.Method zeroArgument = null;
        for (java.lang.reflect.Method method : composition.getDeclaredMethods()) {
            if (!method.getName().equals("createScenario")) continue;
            if (!java.lang.reflect.Modifier.isStatic(method.getModifiers())) continue;
            if (!java.lang.reflect.Modifier.isPublic(method.getModifiers())) continue;
            if (method.getParameterCount() == 1) return method;
            if (method.getParameterCount() == 0) zeroArgument = method;
        }
        return zeroArgument;
    }

    @SuppressWarnings("unchecked")
    private static List<Object> list(Object value) {
        return value instanceof List<?> items ? (List<Object>) items : List.of();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object value) {
        if (value instanceof Map<?, ?> raw) return (Map<String, Object>) raw;
        throw new IllegalStateException("MEMORY_PLAN_INVALID");
    }

    private static String text(Object value) {
        return value instanceof String string ? string : null;
    }

    private static String firstGroup(Pattern pattern, String source) {
        Matcher matcher = pattern.matcher(source);
        return matcher.find() ? matcher.group(1) : null;
    }

    private static final class MemorySource extends SimpleJavaFileObject {
        private final String content;
        private final String binaryName;

        private MemorySource(String logicalPath, String content) {
            super(URI.create("string:///" + logicalPath), JavaFileObject.Kind.SOURCE);
            this.content = content;
            String stem = logicalPath.endsWith(".java")
                ? logicalPath.substring(0, logicalPath.length() - ".java".length())
                : logicalPath;
            this.binaryName = stem.replace('/', '.');
        }

        private String binaryName() {
            return binaryName;
        }

        @Override
        public CharSequence getCharContent(boolean ignoreEncodingErrors) {
            return content;
        }
    }

    private static final class MemoryByteCode extends SimpleJavaFileObject {
        private final ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        private final String binaryName;

        private MemoryByteCode(String binaryName, JavaFileObject.Kind kind) {
            super(URI.create("memory:///" + binaryName.replace('.', '/') + kind.extension), kind);
            this.binaryName = binaryName;
        }

        private String binaryName() {
            return binaryName;
        }

        private byte[] bytes() {
            return bytes.toByteArray();
        }

        @Override
        public OutputStream openOutputStream() {
            return bytes;
        }

        @Override
        public Writer openWriter() {
            return new OutputStreamWriter(bytes, StandardCharsets.UTF_8);
        }
    }

    private static final class MemoryFileManager extends ForwardingJavaFileManager<StandardJavaFileManager> {
        private final Map<String, MemoryByteCode> outputs = new LinkedHashMap<>();

        private MemoryFileManager(StandardJavaFileManager delegate) {
            super(delegate);
        }

        @Override
        public JavaFileObject getJavaFileForOutput(
            Location location,
            String className,
            JavaFileObject.Kind kind,
            FileObject sibling
        ) {
            MemoryByteCode code = new MemoryByteCode(className, kind);
            outputs.put(className, code);
            return code;
        }

        @Override
        public String inferBinaryName(Location location, JavaFileObject file) {
            if (file instanceof MemorySource source) return source.binaryName();
            if (file instanceof MemoryByteCode byteCode) return byteCode.binaryName();
            return super.inferBinaryName(location, file);
        }

        private Map<String, byte[]> classes() {
            Map<String, byte[]> result = new LinkedHashMap<>();
            for (Map.Entry<String, MemoryByteCode> entry : outputs.entrySet()) {
                result.put(entry.getKey(), entry.getValue().bytes());
            }
            return result;
        }
    }

    private static final class MemoryClassLoader extends ClassLoader {
        private final Map<String, byte[]> classes;

        private MemoryClassLoader(Map<String, byte[]> classes) {
            super(LoadMemoryScenario.class.getClassLoader());
            this.classes = classes;
        }

        @Override
        protected Class<?> findClass(String name) throws ClassNotFoundException {
            byte[] bytes = classes.get(name);
            if (bytes == null) throw new ClassNotFoundException(name);
            return defineClass(name, bytes, 0, bytes.length);
        }
    }
}
