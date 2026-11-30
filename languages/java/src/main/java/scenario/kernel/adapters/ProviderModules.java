package scenario.kernel.adapters;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.net.MalformedURLException;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * The generic resolver's module binding for the Java target: a provider entry's
 * declared module becomes a loaded class, and its declared export a public
 * static method (ADR-0016, ADR-0019 sections 1 and 3).
 *
 * <p>A Java provider entry binds its implementation as follows.
 * <ul>
 *   <li>{@code providerModule} (or {@code module}, or {@code type}) is either a
 *   {@code .java} path or a binary class name. A {@code .java} path names its
 *   class by the standard source layout: the segments after the last
 *   {@code java/} directory of the module root joined with the path itself
 *   ({@code platform/ExecutionPatternResolvers.java} under
 *   {@code languages/java/src/main/java/scenario/kernel} is
 *   {@code scenario.kernel.platform.ExecutionPatternResolvers}).</li>
 *   <li>{@code providerAssembly} (or {@code assembly}) optionally names a host
 *   jar or class directory, absolute or relative to the SDA root. It is the
 *   ADR-0019 assembly/type binding, as csharp uses it.</li>
 *   <li>{@code providerExport} (or {@code export}, or {@code method}) names a
 *   public static method of that class. A {@code factory: true} export is
 *   called with the context and returns the provider.</li>
 * </ul>
 *
 * <p>A module is loaded once per kernel process (resident delivery R1): a class
 * from the kernel's own class path is initialized once by the JVM, and a host
 * assembly is opened through one class loader per resolved path for the
 * process, so a provider's static state is the process's and is shared by every
 * envelope. The resolver never branches on a provider identity.
 */
public final class ProviderModules {
    private static final Map<Path, ClassLoader> ASSEMBLIES = new ConcurrentHashMap<>();

    private ProviderModules() {}

    /** The binary class name a declared module names under its module root. */
    public static String className(String module, String moduleRoot) {
        if (module == null || module.isEmpty()) {
            throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID");
        }
        if (!module.endsWith(".java")) return module;
        String relative = module.substring(0, module.length() - ".java".length()).replace('\\', '/');
        String root = moduleRoot == null ? "" : moduleRoot.replace('\\', '/');
        String joined = root.isEmpty() ? relative : root.endsWith("/") ? root + relative : root + "/" + relative;
        int layout = joined.lastIndexOf("java/");
        String packaged = layout < 0 ? joined : joined.substring(layout + "java/".length());
        while (packaged.startsWith("/")) packaged = packaged.substring(1);
        return packaged.replace('/', '.');
    }

    /** The class loader of a host assembly, opened once per resolved path for the process. */
    public static ClassLoader assembly(String declared, Path sdaRoot) {
        if (declared == null || declared.isEmpty()) return ProviderModules.class.getClassLoader();
        Path path = Path.of(declared);
        if (!path.isAbsolute() && sdaRoot != null) path = sdaRoot.resolve(path);
        Path resolved;
        try {
            resolved = path.toRealPath();
        } catch (Exception missing) {
            throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_MODULE_MISSING:" + declared);
        }
        return ASSEMBLIES.computeIfAbsent(resolved, key -> {
            try {
                // A directory URI ends with '/', which URLClassLoader reads as a class directory.
                return new URLClassLoader(new URL[] {key.toUri().toURL()}, ProviderModules.class.getClassLoader());
            } catch (MalformedURLException error) {
                throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_MODULE_MISSING:" + declared);
            }
        });
    }

    /** The class a declared module names, loaded once per process. */
    public static Class<?> load(String module, String moduleRoot, String assembly, Path sdaRoot) {
        String name = className(module, moduleRoot);
        try {
            return Class.forName(name, true, assembly(assembly, sdaRoot));
        } catch (ClassNotFoundException | LinkageError missing) {
            throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_MODULE_MISSING:" + module);
        }
    }

    /** The declared export of a provider entry, or null when the class declares no such public static method. */
    public static Export export(Map<String, Object> entry, String moduleRoot, Path sdaRoot) {
        String module = text(entry.get("providerModule"), text(entry.get("module"), text(entry.get("type"), null)));
        String name = text(entry.get("providerExport"), text(entry.get("export"), text(entry.get("method"), null)));
        if (module == null || name == null) {
            throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID");
        }
        String root = text(entry.get("providerModuleRoot"), moduleRoot);
        String assembly = text(entry.get("providerAssembly"), text(entry.get("assembly"), null));
        return Export.of(load(module, root, assembly, sdaRoot), name);
    }

    /**
     * A declared export: the public static methods of one class under one name.
     * The generic envelope binds by position, so an export declares the prefix
     * of the envelope it reads; the overload that reads the most of it whose
     * parameter types accept the arguments is invoked.
     */
    public static final class Export {
        private final Class<?> type;
        private final String name;
        private final List<Method> methods;

        private Export(Class<?> type, String name, List<Method> methods) {
            this.type = type;
            this.name = name;
            this.methods = methods;
        }

        /** The export, or null when the class has no public static method of that name. */
        public static Export of(Class<?> type, String name) {
            List<Method> methods = new ArrayList<>();
            if (Modifier.isPublic(type.getModifiers())) {
                for (Method method : type.getMethods()) {
                    if (method.getName().equals(name) && Modifier.isStatic(method.getModifiers())) methods.add(method);
                }
            }
            if (methods.isEmpty()) return null;
            methods.sort(Comparator.comparingInt(Method::getParameterCount).reversed());
            return new Export(type, name, List.copyOf(methods));
        }

        public Class<?> type() {
            return type;
        }

        public String name() {
            return name;
        }

        /** Invokes the export with the generic envelope; a provider failure is rethrown as itself. */
        public Object invoke(Object... envelope) throws Exception {
            Object[] arguments = envelope == null ? new Object[0] : envelope;
            for (Method method : methods) {
                if (method.getParameterCount() > arguments.length) continue;
                Object[] bound = new Object[method.getParameterCount()];
                System.arraycopy(arguments, 0, bound, 0, bound.length);
                if (!accepts(method.getParameterTypes(), bound)) continue;
                try {
                    return method.invoke(null, bound);
                } catch (InvocationTargetException failure) {
                    Throwable cause = failure.getCause();
                    if (cause instanceof Exception exception) throw exception;
                    if (cause instanceof Error error) throw error;
                    throw failure;
                }
            }
            throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_EXPORT_MISSING:" + name);
        }

        private static boolean accepts(Class<?>[] types, Object[] arguments) {
            for (int index = 0; index < types.length; index++) {
                Object argument = arguments[index];
                if (argument == null) {
                    if (types[index].isPrimitive()) return false;
                } else if (!box(types[index]).isInstance(argument)) {
                    return false;
                }
            }
            return true;
        }
    }

    static Class<?> box(Class<?> type) {
        if (!type.isPrimitive()) return type;
        if (type == boolean.class) return Boolean.class;
        if (type == int.class) return Integer.class;
        if (type == long.class) return Long.class;
        if (type == double.class) return Double.class;
        if (type == float.class) return Float.class;
        if (type == short.class) return Short.class;
        if (type == byte.class) return Byte.class;
        if (type == char.class) return Character.class;
        return Void.class;
    }

    private static String text(Object value, String fallback) {
        return value instanceof String text && !text.isEmpty() ? text : fallback;
    }
}
