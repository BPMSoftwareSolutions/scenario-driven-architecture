package scenario.kernel.kernel.bootstrap;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import java.util.regex.Pattern;

/**
 * The credentials this kernel process has released.
 *
 * <p>Rules C1-C7 of
 * {@code kernel/semantic-authority/execution/observation-credential-redaction.semantic-authority.json}.
 * A value is registered when a provider whose registry entry declares
 * {@code credentialPointers} returns it at a declared pointer, or when the
 * kernel's own credential boundary releases it; it stays registered for the life
 * of the process. Before a record reaches the observation channel, every string
 * that contains a registered credential, its JSON-escaped form or its base64 form
 * is replaced by the fixed marker. Redaction returns a redacted copy and never
 * touches execution state.
 */
public final class ReleasedCredentials {
    /** The fixed marker a redacted string becomes. */
    public static final Map<String, Object> MARKER = Map.of("redacted", "vault-credential");

    /** The kernel process's registry; every release and every observation uses it. */
    public static final ReleasedCredentials PROCESS_CREDENTIALS = new ReleasedCredentials();

    private static final Pattern INDEX = Pattern.compile("0|[1-9][0-9]*");
    private static final Object ABSENT = new Object();

    private final Set<String> registered = new HashSet<>();
    private volatile List<String> needles = List.of();

    public static Map<String, Object> marker() {
        Map<String, Object> marker = new LinkedHashMap<>();
        marker.put("redacted", "vault-credential");
        return marker;
    }

    /** Registers one released value; an empty or non-string value registers nothing. */
    public void register(Object value) {
        if (!(value instanceof String text) || text.isEmpty()) return;
        synchronized (this) {
            if (!registered.add(text)) return;
            Set<String> forms = new LinkedHashSet<>(needles);
            forms.add(text);
            forms.add(KernelObservation.escape(text, false));
            forms.add(KernelObservation.escape(text, true));
            forms.add(Base64.getEncoder().encodeToString(text.getBytes(StandardCharsets.UTF_8)));
            forms.remove("");
            needles = List.copyOf(forms);
        }
    }

    /**
     * Registers every non-empty string at, or nested under, each declared JSON
     * Pointer (RFC 6901) of a provider's result. A pointer the result does not
     * hold registers nothing.
     */
    public void registerAt(Object result, Iterable<?> pointers) {
        for (Object pointer : pointers) {
            Object node = resolve(result, pointer);
            if (node == ABSENT) continue;
            for (String text : strings(node)) register(text);
        }
    }

    /**
     * An observer that only ever sees redacted records: no record reaches it
     * while it carries a registered credential (C3).
     */
    public Consumer<Map<String, Object>> sink(Consumer<? super Map<String, Object>> onObservation) {
        return value -> onObservation.accept(redact(value));
    }

    /**
     * The record as it may be observed: the same object when it carries no
     * registered credential, otherwise a copy in which every string that carries
     * one is the marker.
     */
    @SuppressWarnings("unchecked")
    public Map<String, Object> redact(Map<String, Object> record) {
        List<String> current = needles;
        if (current.isEmpty() || !carries(record, current)) return record;
        return (Map<String, Object>) replace(record, current);
    }

    private static Object resolve(Object document, Object pointer) {
        if ("".equals(pointer)) return document;
        if (!(pointer instanceof String text) || !text.startsWith("/")) return ABSENT;
        Object node = document;
        for (String raw : text.substring(1).split("/", -1)) {
            String token = raw.replace("~1", "/").replace("~0", "~");
            if (node instanceof List<?> list) {
                if (!INDEX.matcher(token).matches()) return ABSENT;
                int index;
                try {
                    index = Integer.parseInt(token);
                } catch (NumberFormatException overflow) {
                    return ABSENT;
                }
                if (index >= list.size()) return ABSENT;
                node = list.get(index);
            } else if (node instanceof Map<?, ?> map) {
                if (!map.containsKey(token)) return ABSENT;
                node = map.get(token);
            } else {
                return ABSENT;
            }
        }
        return node;
    }

    private static List<String> strings(Object node) {
        List<String> found = new ArrayList<>();
        collect(node, found);
        return found;
    }

    private static void collect(Object node, List<String> found) {
        if (node instanceof String text) {
            found.add(text);
        } else if (node instanceof List<?> list) {
            for (Object item : list) collect(item, found);
        } else if (node instanceof Map<?, ?> map) {
            for (Object value : map.values()) collect(value, found);
        }
    }

    private static boolean matches(String text, List<String> needles) {
        for (String needle : needles) {
            if (text.contains(needle)) return true;
        }
        return false;
    }

    private static boolean carries(Object node, List<String> needles) {
        if (node instanceof String text) return matches(text, needles);
        if (node instanceof List<?> list) {
            for (Object item : list) if (carries(item, needles)) return true;
            return false;
        }
        if (node instanceof Map<?, ?> map) {
            for (Object value : map.values()) if (carries(value, needles)) return true;
            return false;
        }
        return false;
    }

    private static Object replace(Object node, List<String> needles) {
        if (node instanceof String text) return matches(text, needles) ? marker() : text;
        if (node instanceof List<?> list) {
            List<Object> copy = new ArrayList<>(list.size());
            for (Object item : list) copy.add(replace(item, needles));
            return copy;
        }
        if (node instanceof Map<?, ?> map) {
            Map<String, Object> copy = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                copy.put(String.valueOf(entry.getKey()), replace(entry.getValue(), needles));
            }
            return copy;
        }
        return node;
    }
}
