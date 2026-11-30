package scenario.kernel.conformance;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import scenario.kernel.adapters.JsonDocuments;

/**
 * Shared, dependency-free harness for the Java kernel conformance suites. Every
 * suite replays a shared corpus under {@code conformance/}; the corpus is the
 * specification and this harness only loads it, compares JSON values and counts
 * outcomes. A suite fails the process when any case fails.
 */
public final class Conformance {
    private final String label;
    private int tests;
    private int passed;
    private final List<String> failures = new ArrayList<>();

    public Conformance(String label) {
        this.label = label;
    }

    @FunctionalInterface
    public interface Case {
        void run() throws Exception;
    }

    /** Runs one named case; any thrown error or failed check is a failure. */
    public void run(String name, Case body) {
        tests++;
        try {
            body.run();
            passed++;
        } catch (Throwable error) {
            String detail = error.getMessage() == null ? error.getClass().getName() : error.getMessage();
            failures.add(name + ": " + detail);
            System.out.println("FAIL " + name + ": " + detail);
        }
    }

    /** Prints the summary and returns whether every case passed. */
    public boolean report() {
        System.out.printf("JAVA %s CONFORMANCE: tests %d, pass %d, fail %d%n", label, tests, passed, tests - passed);
        return passed == tests && tests > 0;
    }

    /** Prints the summary and exits non-zero when any case failed. */
    public void finish() {
        if (!report()) System.exit(1);
    }

    public int tests() {
        return tests;
    }

    public int passed() {
        return passed;
    }

    // ---------------------------------------------------------------- checks

    public static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }

    public static void assertJson(Object expected, Object actual, String message) {
        if (!jsonEquals(expected, actual)) {
            throw new AssertionError(message + ": expected " + render(expected) + ", got " + render(actual));
        }
    }

    public static void assertEquals(Object expected, Object actual, String message) {
        if (!Objects.equals(expected, actual)) {
            throw new AssertionError(message + ": expected " + expected + ", got " + actual);
        }
    }

    /** Runs the body and returns what it threw; fails when it does not throw the type. */
    public static <T extends Throwable> T expectThrows(Class<T> type, Case body, String message) {
        try {
            body.run();
        } catch (Throwable error) {
            if (type.isInstance(error)) return type.cast(error);
            throw new AssertionError(message + ": expected " + type.getSimpleName() + ", got "
                + error.getClass().getSimpleName() + ": " + error.getMessage(), error);
        }
        throw new AssertionError(message + ": expected " + type.getSimpleName() + ", nothing was thrown");
    }

    // ---------------------------------------------------------------- JSON values

    /**
     * JSON value equality: objects compare as unordered member sets, arrays in
     * order, numbers by numeric value whatever their Java carrier.
     */
    public static boolean jsonEquals(Object left, Object right) {
        if (left == null || right == null) return left == right;
        if (isNumber(left) && isNumber(right)) return decimal(left).compareTo(decimal(right)) == 0;
        if (left instanceof Map<?, ?> a && right instanceof Map<?, ?> b) {
            if (a.size() != b.size()) return false;
            for (Map.Entry<?, ?> entry : a.entrySet()) {
                if (!b.containsKey(entry.getKey())) return false;
                if (!jsonEquals(entry.getValue(), b.get(entry.getKey()))) return false;
            }
            return true;
        }
        if (left instanceof List<?> a && right instanceof List<?> b) {
            if (a.size() != b.size()) return false;
            for (int index = 0; index < a.size(); index++) {
                if (!jsonEquals(a.get(index), b.get(index))) return false;
            }
            return true;
        }
        return left.equals(right);
    }

    private static boolean isNumber(Object value) {
        return value instanceof Number && !(value instanceof Boolean);
    }

    private static BigDecimal decimal(Object value) {
        if (value instanceof BigDecimal decimal) return decimal;
        if (value instanceof Double || value instanceof Float) return BigDecimal.valueOf(((Number) value).doubleValue());
        return BigDecimal.valueOf(((Number) value).longValue());
    }

    /** A deep copy of a parsed JSON value, so a case can prove its input was not mutated. */
    public static Object copy(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> result = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) result.put(String.valueOf(entry.getKey()), copy(entry.getValue()));
            return result;
        }
        if (value instanceof List<?> list) {
            List<Object> result = new ArrayList<>(list.size());
            for (Object item : list) result.add(copy(item));
            return result;
        }
        return value;
    }

    public static String render(Object value) {
        try {
            return JsonDocuments.canonicalize(value);
        } catch (RuntimeException error) {
            return String.valueOf(value);
        }
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> object(Object value) {
        if (!(value instanceof Map<?, ?>)) throw new AssertionError("expected a JSON object, got " + render(value));
        return (Map<String, Object>) value;
    }

    @SuppressWarnings("unchecked")
    public static List<Object> array(Object value) {
        if (!(value instanceof List<?>)) throw new AssertionError("expected a JSON array, got " + render(value));
        return (List<Object>) value;
    }

    public static String string(Object value) {
        if (!(value instanceof String text)) throw new AssertionError("expected a JSON string, got " + render(value));
        return text;
    }

    // ---------------------------------------------------------------- repository

    private static Path root;

    /** The repository root: the nearest ancestor of the working directory with conformance/ and kernel/. */
    public static synchronized Path root() {
        if (root != null) return root;
        Path current = Path.of("").toAbsolutePath();
        while (current != null) {
            if (Files.isDirectory(current.resolve("conformance")) && Files.isDirectory(current.resolve("kernel"))) {
                root = current;
                return root;
            }
            current = current.getParent();
        }
        throw new IllegalStateException("Could not locate the repository root (conformance/ and kernel/) from "
            + Path.of("").toAbsolutePath());
    }

    public static Path path(String relative) {
        return root().resolve(relative);
    }

    public static Object json(String relative) throws Exception {
        return JsonDocuments.read(path(relative));
    }

    public static byte[] bytes(String relative) throws Exception {
        return Files.readAllBytes(path(relative));
    }

    /** Loads a corpus file and checks its declared conformance type. */
    public static Map<String, Object> corpus(String relative, String conformanceType) throws Exception {
        Map<String, Object> corpus = object(json(relative));
        if (conformanceType != null) {
            check(conformanceType.equals(corpus.get("conformanceType")),
                relative + " must declare " + conformanceType + ", found " + corpus.get("conformanceType"));
        }
        return corpus;
    }

    public static String sha256Hex(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (Exception error) {
            throw new IllegalStateException(error);
        }
    }

    public static String sha256Hex(String text) {
        return sha256Hex(text.getBytes(StandardCharsets.UTF_8));
    }
}
