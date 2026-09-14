package scenario.kernel.platform;

import scenario.kernel.adapters.JsonDocuments;

import java.io.File;
import java.io.IOException;
import java.net.URI;
import java.net.URISyntaxException;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class SemanticExecutionGraphArtifactStoreProvider {
    private SemanticExecutionGraphArtifactStoreProvider() {}

    public static Object storeArtifact(Map<String, Object> configuration, Object input, Map<String, Object> context) {
        return storeArtifact(configuration, input, context, null, null);
    }

    public static Object storeArtifact(
        Map<String, Object> configuration,
        Object input,
        Map<String, Object> context,
        Object bindingUrl
    ) {
        return storeArtifact(configuration, input, context, bindingUrl, null);
    }

    public static Object storeArtifact(
        Map<String, Object> configuration,
        Object input,
        Map<String, Object> context,
        Object bindingUrl,
        Map<String, Object> testArtifactContext
    ) {
        Map<String, Object> declaredConfiguration = configuration == null ? Map.of() : configuration;
        Object content = valueAtPath(input, stringValue(declaredConfiguration.get("contentPath"), ""));
        if (!(content instanceof String contentText)) throw new IllegalStateException("ARTIFACT_CONTENT_MISSING");
        Object encodingValue = declaredConfiguration.get("encoding");
        String encoding = encodingValue == null || String.valueOf(encodingValue).isEmpty()
            ? "utf-8" : String.valueOf(encodingValue);
        byte[] contentBytes = contentText.getBytes(Charset.forName(encoding));
        String contentByteDigest = sha256Hex(contentBytes);
        Map<String, Object> resolvedTestArtifactContext = testArtifactContext;
        if (resolvedTestArtifactContext == null && context != null
            && context.get("testArtifactContext") instanceof Map<?, ?> rawTestArtifactContext) {
            resolvedTestArtifactContext = cast(rawTestArtifactContext);
        }
        Path projectedRoot = resolvedTestArtifactContext == null
            ? parentOf(bindingUrl)
            : resolveTestArtifactRoot(resolvedTestArtifactContext);
        Object dynamicDirectory = declaredConfiguration.get("directoryPath") == null
            ? null
            : valueAtPath(input, String.valueOf(declaredConfiguration.get("directoryPath")));
        Object declaredDirectoryValue = declaredConfiguration.get("directory") != null
            ? declaredConfiguration.get("directory") : dynamicDirectory;
        if (!(declaredDirectoryValue instanceof String declaredDirectory)
            || declaredDirectory.isEmpty()
            || isAbsolutePath(declaredDirectory)) {
            throw new IllegalStateException("ARTIFACT_DIRECTORY_INVALID");
        }
        Path directory = projectedRoot.resolve(declaredDirectory);
        if (!(directory + File.separator).startsWith(projectedRoot + File.separator)) {
            throw new IllegalStateException(
                "MISSING_SDA_PLATFORM_CAPABILITY: artifact directory escapes the projected workspace.");
        }
        List<String> segments = new ArrayList<>();
        for (String segment : declaredDirectory.split("[\\\\/]+", -1)) {
            if (segment.equals(".") || segment.equals("..")) throw new IllegalStateException("ARTIFACT_DIRECTORY_INVALID");
            if (!segment.isEmpty()) segments.add(segment);
        }
        if (Files.isSymbolicLink(directory)) {
            throw new IllegalStateException("ARTIFACT_DIRECTORY_SYMLINK_REJECTED");
        }
        Path cursor = projectedRoot;
        for (String segment : segments) {
            cursor = cursor.resolve(segment);
            if (Files.isSymbolicLink(cursor)) {
                throw new IllegalStateException("ARTIFACT_DIRECTORY_SYMBOLIC_LINK_REJECTED");
            }
        }
        try {
            Files.createDirectories(directory);
        } catch (IOException error) {
            throw new IllegalStateException(error);
        }
        Object dynamicName = declaredConfiguration.get("logicalNamePath") == null
            ? null
            : valueAtPath(input, String.valueOf(declaredConfiguration.get("logicalNamePath")));
        Object logicalNameValue;
        if (Boolean.TRUE.equals(declaredConfiguration.get("logicalNameFromContentSha256"))) {
            logicalNameValue = contentByteDigest + suffix(declaredConfiguration);
        } else if (declaredConfiguration.get("logicalName") != null) {
            logicalNameValue = declaredConfiguration.get("logicalName");
        } else if (dynamicName instanceof String dynamicNameText) {
            logicalNameValue = dynamicNameText + suffix(declaredConfiguration);
        } else {
            logicalNameValue = null;
        }
        String logicalName = logicalNameValue instanceof String name ? name : null;
        if (logicalName == null || logicalName.isEmpty() || !logicalName.equals(basename(logicalName))) {
            throw new IllegalStateException("ARTIFACT_LOGICAL_NAME_INVALID");
        }
        Path destination = directory.resolve(logicalName);
        if (Files.isSymbolicLink(destination)) {
            throw new IllegalStateException("ARTIFACT_DESTINATION_SYMBOLIC_LINK_REJECTED");
        }
        if ("reject".equals(declaredConfiguration.get("existingDestinationPolicy")) && Files.exists(destination)) {
            throw new IllegalStateException("ARTIFACT_DESTINATION_EXISTS");
        }
        Path temporary = null;
        try {
            temporary = Files.createTempFile(directory, logicalName + ".", ".tmp");
            Files.write(temporary, contentBytes);
            try {
                Files.move(temporary, destination, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } catch (AtomicMoveNotSupportedException unsupported) {
                throw new IllegalStateException(
                    "MISSING_SDA_PLATFORM_CAPABILITY: atomic artifact replacement is not supported.", unsupported);
            }
        } catch (IOException error) {
            throw new IllegalStateException(error);
        } finally {
            if (temporary != null) {
                try {
                    Files.deleteIfExists(temporary);
                } catch (IOException ignored) {
                }
            }
        }
        Object result = deepCopy(input);
        Object target = valueAtPath(result, stringValue(declaredConfiguration.get("targetPath"), ""));
        if (!(target instanceof Map<?, ?> rawTarget)) {
            throw new IllegalStateException("ARTIFACT_REFERENCE_TARGET_MISSING");
        }
        Map<String, Object> boundReference = cast(rawTarget);
        boundReference.put("path", destination.toString());
        boundReference.put("sha256", sha256Hex(contentText.getBytes(StandardCharsets.UTF_8)));
        boundReference.put("byteSha256", "sha256:" + contentByteDigest);
        boundReference.put("byteLength", (long) contentBytes.length);
        boundReference.put("rootExecutionId", context == null ? null : context.get("rootExecutionId"));
        return result;
    }

    private static Path resolveTestArtifactRoot(Map<String, Object> testArtifactContext) {
        if (!Boolean.TRUE.equals(testArtifactContext.get("testExecution"))) {
            throw new IllegalStateException("TEST_ARTIFACT_ROOT_CONTEXT_INVALID");
        }
        Object rootValue = testArtifactContext.get("testArtifactRoot");
        Object markerValue = testArtifactContext.get("testArtifactRootMarker");
        if (!(rootValue instanceof String root) || !(markerValue instanceof String marker)) {
            throw new IllegalStateException("TEST_ARTIFACT_ROOT_INVALID");
        }
        Path rootPath = Path.of(root);
        if (!rootPath.isAbsolute() || !Files.isDirectory(rootPath) || Files.isSymbolicLink(rootPath)) {
            throw new IllegalStateException("TEST_ARTIFACT_ROOT_INVALID");
        }
        Path markerPath = rootPath.resolve(".sda-test-artifact-root.json");
        if (!Files.isRegularFile(markerPath) || Files.isSymbolicLink(markerPath)) {
            throw new IllegalStateException("TEST_ARTIFACT_ROOT_NOT_OWNED");
        }
        Map<String, Object> document;
        try {
            document = cast(JsonDocuments.parse(Files.readString(markerPath, StandardCharsets.UTF_8)));
        } catch (IOException | RuntimeException error) {
            throw new IllegalStateException("TEST_ARTIFACT_ROOT_NOT_OWNED", error);
        }
        if (!marker.equals(document.get("marker")) || !root.equals(document.get("root"))) {
            throw new IllegalStateException("TEST_ARTIFACT_ROOT_NOT_OWNED");
        }
        try {
            return rootPath.toRealPath();
        } catch (IOException error) {
            throw new IllegalStateException("TEST_ARTIFACT_ROOT_NOT_OWNED", error);
        }
    }

    private static Path parentOf(Object bindingUrl) {
        Path parent = Path.of(filePath(bindingUrl)).getParent();
        return parent == null ? Path.of("") : parent;
    }

    private static String filePath(Object reference) {
        if (reference instanceof Path path) return path.toString();
        if (reference instanceof URI uri) {
            return "file".equals(uri.getScheme()) ? Path.of(uri).toString() : uri.toString();
        }
        String text = String.valueOf(reference);
        try {
            URI uri = new URI(text);
            if ("file".equals(uri.getScheme())) return Path.of(uri).toString();
        } catch (URISyntaxException ignored) {
        }
        return text;
    }

    private static Object valueAtPath(Object value, String declaredPath) {
        if (declaredPath == null || declaredPath.isEmpty()) return null;
        String[] segments = declaredPath.startsWith("/")
            ? declaredPath.substring(1).split("/", -1)
            : declaredPath.split("\\.", -1);
        Object current = value;
        for (String raw : segments) {
            if (raw.isEmpty()) continue;
            String segment = raw.replace("~1", "/").replace("~0", "~");
            boolean digit = !segment.isEmpty() && segment.chars().allMatch(Character::isDigit);
            if (current instanceof List<?> list && digit) {
                int index = Integer.parseInt(segment);
                if (index < 0 || index >= list.size()) return null;
                current = list.get(index);
            } else if (current instanceof Map<?, ?> map) {
                current = map.get(segment);
            } else {
                return null;
            }
        }
        return current;
    }

    private static Object deepCopy(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> copy = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                copy.put(String.valueOf(entry.getKey()), deepCopy(entry.getValue()));
            }
            return copy;
        }
        if (value instanceof List<?> list) {
            List<Object> copy = new ArrayList<>();
            for (Object item : list) copy.add(deepCopy(item));
            return copy;
        }
        return value;
    }

    private static String sha256Hex(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private static String suffix(Map<String, Object> configuration) {
        Object value = configuration.get("logicalNameSuffix");
        return value == null ? "" : String.valueOf(value);
    }

    private static String basename(String name) {
        try {
            return Path.of(name).getFileName().toString();
        } catch (RuntimeException error) {
            return name;
        }
    }

    private static boolean isAbsolutePath(String value) {
        try {
            if (Path.of(value).isAbsolute()) return true;
        } catch (RuntimeException error) {
            return true;
        }
        if (value.startsWith("/") || value.startsWith("\\")) return true;
        return value.length() >= 2 && Character.isLetter(value.charAt(0)) && value.charAt(1) == ':';
    }

    private static String stringValue(Object value, String fallback) {
        return value == null ? fallback : String.valueOf(value);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }
}
