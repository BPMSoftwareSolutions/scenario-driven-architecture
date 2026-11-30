package scenario.kernel.kernel.bootstrap;

import java.net.URISyntaxException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.adapters.SemanticTransformationProgram;

/** Loads the shared output policy; hosts supply facts and bind the resolved plan. */
public final class CommandOutput {
    private static final String CONSUMER_AUTHORITY = "kernel/semantic-authority/consumer";
    private static volatile SemanticTransformationProgram program;

    private CommandOutput() {}

    /** The pinned shared command-output program. */
    public static SemanticTransformationProgram program() {
        SemanticTransformationProgram loaded = program;
        if (loaded == null) {
            synchronized (CommandOutput.class) {
                if (program == null) program = load("command-output.sej.bundle.v1.json");
                loaded = program;
            }
        }
        return loaded;
    }

    public static Object resolveOutput(Object facts) {
        return program().execute("resolve", facts);
    }

    /** Loads one pinned shared SEJ program from the kernel's consumer authority by its bundle. */
    @SuppressWarnings("unchecked")
    static SemanticTransformationProgram load(String bundleName) {
        Path root = consumerAuthorityRoot();
        try {
            Map<String, Object> bundle = (Map<String, Object>) JsonDocuments.read(root.resolve(bundleName));
            return SemanticTransformationProgram.load(
                Files.readAllBytes(root.resolve(String.valueOf(bundle.get("authorityRef")))),
                Files.readAllBytes(root.resolve(String.valueOf(bundle.get("profileRef")))),
                bundle);
        } catch (java.io.IOException error) {
            throw new IllegalStateException("SEJ_AUTHORITY_UNAVAILABLE:" + bundleName, error);
        }
    }

    /** The kernel's consumer authority, located from this kernel's own code location. */
    static Path consumerAuthorityRoot() {
        Path current;
        try {
            current = Path.of(CommandOutput.class.getProtectionDomain().getCodeSource().getLocation().toURI())
                .toAbsolutePath();
        } catch (URISyntaxException | SecurityException | NullPointerException error) {
            throw new IllegalStateException("SEJ_AUTHORITY_UNAVAILABLE:" + CONSUMER_AUTHORITY, error);
        }
        while (current != null) {
            Path candidate = current.resolve(CONSUMER_AUTHORITY);
            if (Files.isDirectory(candidate)) return candidate;
            current = current.getParent();
        }
        throw new IllegalStateException("SEJ_AUTHORITY_UNAVAILABLE:" + CONSUMER_AUTHORITY);
    }
}
