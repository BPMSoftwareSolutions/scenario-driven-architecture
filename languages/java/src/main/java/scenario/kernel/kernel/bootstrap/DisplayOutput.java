package scenario.kernel.kernel.bootstrap;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import scenario.kernel.adapters.JsonDocuments;

/**
 * The kernel carrier's declared-output mechanic for the Java target (python
 * {@code kernel/bootstrap/display_output.py}).
 *
 * <p>A generic emitter over the declared sfx-display-document.v1 block
 * vocabulary. The estate's display transformation carries every label, value,
 * status, note and timing; this class contributes characters, indentation and
 * the markdown heading style only. It holds no capability identity and no
 * command-specific string: an unrecognised block type is skipped, never invented
 * around. Which presentation a command gets is the shared command-output SEJ
 * program's ({@link CommandOutput}); the block bytes have no SEJ successor yet.
 */
public final class DisplayOutput {
    private static final Map<String, String> GLYPHS = Map.of(
        "completed", "\u2713", "failed", "\u00d7", "unobserved", "\u2013");
    private static final Pattern CONTROL = Pattern.compile("[\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f]");
    private static final Pattern INDEX = Pattern.compile("[0-9]+");

    private DisplayOutput() {}

    /** A capability that declares no display document for human output. */
    public static final class DisplayDocumentNotDeclared extends IllegalStateException {
        private static final long serialVersionUID = 1L;

        public DisplayDocumentNotDeclared(String message) {
            super(message);
        }
    }

    /** Indented JSON, two spaces per level, members in their own order. */
    public static String pretty(Object value) {
        StringBuilder output = new StringBuilder();
        writePretty(value, output, 0);
        return output.toString();
    }

    private static void writePretty(Object value, StringBuilder output, int depth) {
        if (value instanceof Map<?, ?> map && !map.isEmpty()) {
            output.append("{\n");
            int index = 0;
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                output.append("  ".repeat(depth + 1)).append(JsonDocuments.compact(String.valueOf(entry.getKey())))
                    .append(": ");
                writePretty(entry.getValue(), output, depth + 1);
                output.append(++index < map.size() ? ",\n" : "\n");
            }
            output.append("  ".repeat(depth)).append('}');
        } else if (value instanceof List<?> list && !list.isEmpty()) {
            output.append("[\n");
            for (int index = 0; index < list.size(); index++) {
                output.append("  ".repeat(depth + 1));
                writePretty(list.get(index), output, depth + 1);
                output.append(index + 1 < list.size() ? ",\n" : "\n");
            }
            output.append("  ".repeat(depth)).append(']');
        } else {
            output.append(JsonDocuments.compact(value));
        }
    }

    /** Terminal control characters are dropped; a declared value is never rewritten, only made safe to print. */
    public static String safe(Object value) {
        return CONTROL.matcher(value == null ? "" : text(value)).replaceAll("");
    }

    public static String glyphOf(Object status) {
        return status instanceof String name ? GLYPHS.getOrDefault(name, "") : "";
    }

    /** A dotted path selection over the delivered result. */
    public static Object select(Object value, String path) {
        Object current = value;
        for (String segment : String.valueOf(path).split("\\.", -1)) {
            if (current == null) return null;
            if (current instanceof Map<?, ?> map) {
                current = map.get(segment);
                continue;
            }
            if (current instanceof List<?> list && INDEX.matcher(segment).matches()
                && new BigInteger(segment).compareTo(BigInteger.valueOf(list.size())) < 0) {
                current = list.get(Integer.parseInt(segment));
                continue;
            }
            return null;
        }
        return current;
    }

    private static String scalar(Object value) {
        if (value == null) return "";
        if (value instanceof String || value instanceof Number || value instanceof Boolean) return text(value);
        return pretty(value);
    }

    private static String entryBody(Map<?, ?> entry) {
        StringBuilder body = new StringBuilder(safe(entry.get("text")));
        if (truthy(entry.get("note"))) body.append("  (").append(safe(entry.get("note"))).append(')');
        if (truthy(entry.get("admission"))) body.append(' ').append(safe(entry.get("admission")));
        if (truthy(entry.get("timing"))) body.append("  ").append(safe(entry.get("timing")));
        return body.toString();
    }

    private static String entryBytes(Map<?, ?> entry, int depth) {
        String glyph = glyphOf(entry.get("status"));
        return "  ".repeat(depth) + (glyph.isEmpty() ? "" : glyph + " ") + entryBody(entry);
    }

    private static void treeBytes(Object entries, int depth, List<String> lines) {
        if (!(entries instanceof List<?> list)) return;
        for (Object item : list) {
            if (!(item instanceof Map<?, ?> entry)) continue;
            lines.add(entryBytes(entry, depth));
            treeBytes(entry.get("children"), depth + 1, lines);
        }
    }

    private static String blockBytes(Map<?, ?> block, String format) {
        Object type = block.get("type");
        if ("heading".equals(type)) {
            String text = safe(block.get("text"));
            return "markdown".equals(format) ? "## " + text : text + "\n" + "-".repeat(text.codePointCount(0, text.length()));
        }
        if ("field".equals(type)) {
            String line = safe(block.get("label")) + " " + safe(block.get("value"));
            if (truthy(block.get("note"))) line += "  (" + safe(block.get("note")) + ")";
            return line;
        }
        if ("lane".equals(type)) {
            List<String> lines = new ArrayList<>();
            if (truthy(block.get("label"))) lines.add(safe(block.get("label")));
            if (block.get("entries") instanceof List<?> entries) {
                for (Object entry : entries) {
                    if (entry instanceof Map<?, ?> map) lines.add(entryBytes(map, 1));
                }
            }
            return String.join("\n", lines);
        }
        if ("tree".equals(type)) {
            List<String> lines = new ArrayList<>();
            if (truthy(block.get("label"))) lines.add(safe(block.get("label")));
            treeBytes(block.get("entries"), 0, lines);
            return String.join("\n", lines);
        }
        if ("list".equals(type)) {
            if (!truthy(block.get("items"))) return safe(block.get("emptyText"));
            List<String> lines = new ArrayList<>();
            if (block.get("items") instanceof List<?> items) {
                for (Object entry : items) {
                    if (entry instanceof Map<?, ?> map) lines.add(entryBytes(map, 0));
                }
            }
            return String.join("\n", lines);
        }
        if ("display".equals(type)) {
            return "json".equals(block.get("as")) ? pretty(block.get("value")) : safe(scalar(block.get("value")));
        }
        if ("line".equals(type)) return safe(block.get("text"));
        if ("blank".equals(type)) return "";
        return null;
    }

    /** The declared display document's bytes. */
    public static String emitDocument(Object document, String format) {
        Object blocks = document instanceof Map<?, ?> map ? map.get("blocks") : null;
        if (!(blocks instanceof List<?> list)) {
            throw new DisplayDocumentNotDeclared(
                "DISPLAY_DOCUMENT_MALFORMED: The declared display document carries no blocks.");
        }
        List<String> lines = new ArrayList<>();
        for (Object block : list) {
            if (!(block instanceof Map<?, ?> map)) continue;
            String emitted = blockBytes(map, format);
            if (emitted != null) lines.add(emitted);
        }
        return String.join("\n", lines);
    }

    /**
     * The whole human-mode dispatch: a declared document owns the reading; a
     * declared selection is applied read-side; a narrative is human language the
     * estate composed and is printed as delivered. Nothing else is printed.
     */
    public static String emitDisplay(Object outcome, String format) {
        Map<?, ?> delivered = outcome instanceof Map<?, ?> map ? map : Map.of();
        if (delivered.get("display") instanceof Map<?, ?> display) {
            if (display.get("document") instanceof Map<?, ?> document) return emitDocument(document, format);
            if (display.get("select") instanceof String path) {
                Object value = select(delivered.get("result"), path);
                return "json".equals(display.get("as")) ? pretty(value) : safe(scalar(value));
            }
        }
        if (delivered.get("narrative") instanceof List<?> narrative && allStrings(narrative)) {
            List<String> lines = new ArrayList<>();
            for (Object line : narrative) lines.add((String) line);
            return safe(String.join("\n", lines));
        }
        throw new DisplayDocumentNotDeclared(
            "DISPLAY_DOCUMENT_NOT_DECLARED: The capability declares no display document for human output; "
                + "use --json for the canonical result.");
    }

    public static String scale(double milliseconds) {
        if (Math.abs(milliseconds) >= 1000) {
            return new BigDecimal(milliseconds / 1000).setScale(2, RoundingMode.HALF_EVEN).toPlainString() + " s";
        }
        return number(milliseconds) + " ms";
    }

    private static String scale(Number milliseconds) {
        double value = milliseconds.doubleValue();
        if (Math.abs(value) >= 1000) return scale(value);
        return text(milliseconds) + " ms";
    }

    public static String duration(Object value) {
        if (!(value instanceof Number number) || !Double.isFinite(number.doubleValue())) return "";
        return scale(number);
    }

    public static String formatGap(double milliseconds) {
        return "(" + (milliseconds < 0 ? "-" : "+") + scale(Math.abs(milliseconds)) + ")";
    }

    private static Double eventTime(Map<?, ?> event) {
        for (String name : List.of("observedAt", "completedAt", "startedAt")) {
            Object value = event.get(name);
            if (value instanceof Number number && Double.isFinite(number.doubleValue())) return number.doubleValue();
            if (value instanceof String text) {
                Double parsed = instantMilliseconds(text);
                if (parsed != null) return parsed;
            }
        }
        return null;
    }

    private static Double instantMilliseconds(String text) {
        String value = text.replace("Z", "+00:00");
        try {
            OffsetDateTime instant = OffsetDateTime.parse(value);
            return (double) instant.toInstant().toEpochMilli() + (instant.getNano() % 1_000_000) / 1_000_000.0;
        } catch (DateTimeParseException offsetless) {
            // An ISO time without an offset is the host's local time.
        }
        try {
            LocalDateTime local = LocalDateTime.parse(value);
            return (double) local.atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()
                + (local.getNano() % 1_000_000) / 1_000_000.0;
        } catch (DateTimeParseException dateOnly) {
            // A bare date is its local midnight.
        }
        try {
            return (double) LocalDate.parse(value).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli();
        } catch (DateTimeParseException unreadable) {
            return null;
        }
    }

    /** The story stream's clock: consecutive entries inside one invocation. */
    public static final class StreamClock {
        private Double first;
        private Double previous;

        public synchronized String gap(Map<?, ?> event) {
            Double time = eventTime(event);
            if (time == null) return "";
            Double delta = previous == null ? null : time - previous;
            if (first == null) first = time;
            previous = time;
            return delta == null ? "" : formatGap(delta);
        }

        public synchronized String total() {
            if (first == null || previous == null || previous.equals(first)) return "";
            return scale(previous - first);
        }
    }

    private static String semanticLabel(Map<?, ?> event) {
        List<String> parts = new ArrayList<>();
        for (Object part : new Object[] {event.get("mechanicId"), event.get("mechanicPath")}) {
            if (truthy(part)) parts.add(text(part));
        }
        String mechanic = String.join(" ", parts);
        Object role = event.get("semanticRole");
        if ("SCENARIO_OUTCOME".equals(role)) return "scenario " + text(event.get("scenarioId"));
        if ("MECHANIC".equals(role)) return !mechanic.isEmpty() ? mechanic : orEmpty(event.get("cellId"));
        if ("invoke-scenario".equals(event.get("responsibilityKind"))) {
            Object child = truthy(event.get("childScenarioId")) ? event.get("childScenarioId") : event.get("responsibilityId");
            return "scenario " + text(child);
        }
        for (String name : List.of("responsibilityId", "cellId", "edgeId")) {
            if (truthy(event.get(name))) return text(event.get(name));
        }
        return "";
    }

    /**
     * The streamed observation's human line: the declared display entry owns the
     * bytes; this emitter renders the glyph, the observed time and the indent. An
     * event without a declared entry keeps a declared-field-only mechanical line.
     */
    public static String observationLine(Map<?, ?> event, String gap) {
        Object observedAt = event.get("observedAt");
        String when = observedAt instanceof String text && text.length() >= 23 ? text.substring(11, 23) : "";
        Object entry = event.get("display") instanceof Map<?, ?> display ? display.get("entry") : null;
        String line;
        if (entry instanceof Map<?, ?> declared) {
            line = joinTruthy(glyphOf(declared.get("status")), when, entryBody(declared));
        } else if (event.get("semanticRole") instanceof String role) {
            boolean isEdge = event.get("edgeId") instanceof String;
            String admission = isEdge && event.get("admissionDisposition") instanceof String disposition ? disposition : "";
            String mark = isEdge ? "\u21b3" : "MECHANIC".equals(role) ? "\u00b7" : "\u2713";
            line = joinTruthy(mark, when, semanticLabel(event), admission, duration(event.get("durationMilliseconds")));
        } else {
            Object subject = firstTruthy(event.get("phase"), event.get("scenarioId"), event.get("stepId"));
            line = joinTruthy(".", when, orEmpty(event.get("observationType")), orEmpty(subject),
                orEmpty(event.get("status")));
        }
        String text = safe(line);
        return gap == null || gap.isEmpty() ? text : text + " " + safe(gap);
    }

    // Every streamed line starts from a one-space part joined by spaces, so its
    // first mark is indented by two spaces; an empty part is left out.
    private static String joinTruthy(Object... parts) {
        StringBuilder line = new StringBuilder(" ");
        for (Object part : parts) {
            if (!truthy(part)) continue;
            line.append(' ').append(text(part));
        }
        return line.toString();
    }

    private static Object firstTruthy(Object... values) {
        for (Object value : values) {
            if (truthy(value)) return value;
        }
        return "";
    }

    private static String orEmpty(Object value) {
        return truthy(value) ? text(value) : "";
    }

    private static boolean allStrings(List<?> values) {
        for (Object value : values) {
            if (!(value instanceof String)) return false;
        }
        return true;
    }

    private static boolean truthy(Object value) {
        if (value == null || Boolean.FALSE.equals(value)) return false;
        if (value instanceof String text) return !text.isEmpty();
        if (value instanceof Number number) return number.doubleValue() != 0;
        if (value instanceof Map<?, ?> map) return !map.isEmpty();
        if (value instanceof List<?> list) return !list.isEmpty();
        return true;
    }

    /** A scalar's text: a string as itself, a number and a boolean as their JSON text. */
    private static String text(Object value) {
        if (value instanceof String text) return text;
        if (value instanceof Double || value instanceof Float || value instanceof BigDecimal) {
            return number(((Number) value).doubleValue());
        }
        if (value instanceof Number || value instanceof Boolean) return JsonDocuments.compact(value);
        return value == null ? "None" : value instanceof Map<?, ?> || value instanceof List<?> ? pretty(value)
            : String.valueOf(value);
    }

    /** A computed duration's shortest decimal text, with a fraction as a float carries one. */
    // A JSON number carries no native type: an integral value renders as an
    // integer, a fractional one as its shortest decimal.
    private static String number(double value) {
        if (!Double.isFinite(value)) return String.valueOf(value);
        return new BigDecimal(Double.toString(value)).stripTrailingZeros().toPlainString();
    }
}
