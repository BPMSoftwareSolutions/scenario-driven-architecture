package scenario.kernel.adapters;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/** Durably materializes an artifact using same-volume atomic replacement. */
public final class AtomicFilesystemArtifactStore {
    public record ArtifactReference(Path path, String sha256) {}

    public ArtifactReference store(String content, Path rootDirectory, String directory, String logicalName)
        throws IOException {
        Path root = rootDirectory.toAbsolutePath().normalize();
        Path targetDirectory = root.resolve(directory).normalize();
        if (!targetDirectory.startsWith(root)) throw new IllegalStateException(
            "MISSING_SDA_PLATFORM_CAPABILITY: artifact directory escapes the projected workspace.");

        Files.createDirectories(targetDirectory);
        Path destination = targetDirectory.resolve(logicalName).normalize();
        if (!destination.getParent().equals(targetDirectory)) throw new IllegalStateException(
            "MISSING_SDA_PLATFORM_CAPABILITY: artifact logical name escapes its delivery binding.");
        Path temporary = Files.createTempFile(targetDirectory, logicalName + ".", ".tmp");
        try {
            Files.writeString(temporary, content, StandardCharsets.UTF_8);
            try {
                Files.move(temporary, destination, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } catch (AtomicMoveNotSupportedException unsupported) {
                throw new IllegalStateException(
                    "MISSING_SDA_PLATFORM_CAPABILITY: atomic artifact replacement is not supported.", unsupported);
            }
        } finally {
            Files.deleteIfExists(temporary);
        }
        return new ArtifactReference(destination, sha256(content));
    }

    private static String sha256(String content) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(content.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
