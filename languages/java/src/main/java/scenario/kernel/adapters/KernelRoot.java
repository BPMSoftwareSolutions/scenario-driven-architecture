package scenario.kernel.adapters;

import java.net.URISyntaxException;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * The kernel's own root: the nearest ancestor of its code location that holds
 * kernel/ and languages/. A checkout and an installed kernel both have one.
 */
public final class KernelRoot {
    private static volatile Path located;

    private KernelRoot() {}

    public static Path locate() {
        Path root = located;
        if (root != null) return root;
        Path current;
        try {
            current = Path.of(KernelRoot.class.getProtectionDomain().getCodeSource().getLocation().toURI())
                .toAbsolutePath();
        } catch (URISyntaxException | SecurityException | NullPointerException error) {
            throw new IllegalStateException("SDA_KERNEL_ROOT_NOT_FOUND", error);
        }
        while (current != null) {
            if (Files.isDirectory(current.resolve("kernel")) && Files.isDirectory(current.resolve("languages"))) {
                located = current;
                return current;
            }
            current = current.getParent();
        }
        throw new IllegalStateException("SDA_KERNEL_ROOT_NOT_FOUND");
    }
}
