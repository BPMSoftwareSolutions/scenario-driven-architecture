package scenario.kernel.conformance;

import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import javax.tools.JavaCompiler;
import javax.tools.ToolProvider;

/**
 * Compiles a host provider module into its own class directory, outside the
 * kernel's class path, so a suite resolves it the way a host's provider
 * authority declares it: a binary class name and a {@code providerAssembly}.
 */
public final class HostModules {
    private HostModules() {}

    /** A fresh temporary class directory holding the compiled host class. */
    public static Path compile(String binaryName, String source) throws Exception {
        Path root = Files.createTempDirectory("sda-java-host-module");
        Path sources = Files.createDirectories(root.resolve("src"));
        Path classes = Files.createDirectories(root.resolve("classes"));
        String simple = binaryName.substring(binaryName.lastIndexOf('.') + 1);
        Path file = Files.createDirectories(sources.resolve(binaryName.contains(".")
            ? binaryName.substring(0, binaryName.lastIndexOf('.')).replace('.', '/') : ""))
            .resolve(simple + ".java");
        Files.writeString(file, source, StandardCharsets.UTF_8);
        JavaCompiler compiler = ToolProvider.getSystemJavaCompiler();
        if (compiler == null) throw new IllegalStateException("a JDK compiler is required to compile a host module");
        ByteArrayOutputStream errors = new ByteArrayOutputStream();
        int status = compiler.run(null, null, new PrintStream(errors, true, StandardCharsets.UTF_8),
            "--release", "17", "-encoding", "UTF-8",
            "-cp", System.getProperty("java.class.path"),
            "-d", classes.toString(), file.toString());
        if (status != 0) throw new IllegalStateException("host module did not compile: " + errors.toString(StandardCharsets.UTF_8));
        return classes;
    }
}
