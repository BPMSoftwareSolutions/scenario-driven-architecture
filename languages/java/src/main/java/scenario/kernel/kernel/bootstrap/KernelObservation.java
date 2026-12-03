package scenario.kernel.kernel.bootstrap;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.UnaryOperator;

/**
 * The kernel's declared observation channel seam.
 *
 * <p>The observation channel carries declared telemetry only. The allowlist is
 * declared authority ({@code read-observation-telemetry-authority}); this seam
 * applies the declared selection to each observation and admits the declared
 * testimony altitudes. No field name of the execution testimony lives here, only
 * the declared members. The declared authority also names the bounded shape
 * fields, their payload byte bound and the per-event and per-invocation
 * observation budgets this seam enforces.
 */
public final class KernelObservation {
    /** The public circuit record: its own declared record, passed unmodified. */
    public static final String EXECUTION_GRAPH_CAPTURED_OBSERVATION_TYPE = "execution-graph-captured.v1";

    private static final DateTimeFormatter TIMESTAMP =
        DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC);

    private KernelObservation() {}

    /** The authority does not resolve to a declared selection; the code is the message. */
    public static final class AuthorityNotResolvedException extends IllegalStateException {
        private final String code;

        public AuthorityNotResolvedException(String code) {
            super(code);
            this.code = code;
        }

        public String code() {
            return code;
        }
    }

    /** The emission time in the kernel's canonical UTC millisecond form. */
    public static String timestamp() {
        return timestamp((java.time.Clock) null);
    }

    /**
     * The emission time read from the host's clock, or from the process's own wall
     * clock where the host supplied none (KV-006 debt), in the canonical form.
     */
    public static String timestamp(java.time.Clock clock) {
        return timestamp(clock == null ? Instant.now() : clock.instant());
    }

    /** One instant in the canonical UTC millisecond form. */
    public static String timestamp(Instant instant) {
        return TIMESTAMP.format(instant.truncatedTo(ChronoUnit.MILLIS));
    }

    // ------------------------------------------------------------------ filter

    private record Projection(String field, String idField, Map<?, ?> dictionary) {}

    private record Shape(String name, List<String> members) {}

    /**
     * The declared telemetry picker. Only the declared observation fields, the
     * declared display entry members, the declared provider-evidence members and
     * the declared shape members leave the channel. A shape is a closed object:
     * denied members are stripped at any depth and an over-bound payload is
     * replaced by its canonical digest and byte length. The declared value
     * projections derive the declared ID members from the declared dictionaries
     * after the scalar pick; the declared signal projections derive the declared
     * signal ID members after the value projections. The declared event and
     * invocation budgets drop shapes first, then provider evidence, and suppress
     * shapes permanently once the invocation budget is crossed.
     */
    public static UnaryOperator<Map<String, Object>> createObservationFilter(Object authority) {
        Map<?, ?> declared = authority instanceof Map<?, ?> map ? map : null;
        Object observationFields = declared == null ? null : declared.get("observationFields");
        Object entryFields = declared == null ? null : declared.get("entryFields");
        Map<?, ?> objectFields = declared != null && declared.get("objectFields") instanceof Map<?, ?> map ? map : null;
        Object displayMembers = objectFields == null ? null : objectFields.get("display");
        Object providerFields = objectFields == null ? null : objectFields.get("providerEvidence");
        if (!(observationFields instanceof List<?> observationList)
            || !(entryFields instanceof List<?> entryList)
            || !(displayMembers instanceof List<?> displayList)
            || displayList.isEmpty()
            || !(providerFields instanceof List<?> providerList)) {
            throw new AuthorityNotResolvedException("OBSERVATION_TELEMETRY_AUTHORITY_NOT_RESOLVED");
        }
        Map<?, ?> valueDictionaries = objectFields.get("valueDictionaries") instanceof Map<?, ?> map ? map : Map.of();
        List<Projection> projections = new ArrayList<>();
        if (objectFields.get("valueProjections") instanceof List<?> declaredProjections) {
            for (Object item : declaredProjections) {
                if (!(item instanceof Map<?, ?> projection)) continue;
                if (!(projection.get("field") instanceof String field)
                    || !(projection.get("idField") instanceof String idField)) continue;
                if (!valueDictionaries.containsKey(field)) {
                    throw new AuthorityNotResolvedException(
                        "OBSERVATION_TELEMETRY_VALUE_PROJECTION_DICTIONARY_NOT_RESOLVED");
                }
                Object dictionary = valueDictionaries.get(field);
                projections.add(new Projection(field, idField, dictionary instanceof Map<?, ?> map ? map : Map.of()));
            }
        }
        Map<?, ?> signalDictionaries = objectFields.get("signalDictionaries") instanceof Map<?, ?> map ? map : Map.of();
        List<Projection> signalProjections = new ArrayList<>();
        if (objectFields.get("signalProjections") instanceof List<?> declaredProjections) {
            for (Object item : declaredProjections) {
                if (!(item instanceof Map<?, ?> projection)) continue;
                if (!(projection.get("field") instanceof String field)
                    || !(projection.get("idField") instanceof String idField)
                    || !(projection.get("signal") instanceof String signal)) continue;
                if (!signalDictionaries.containsKey(signal)) {
                    throw new AuthorityNotResolvedException(
                        "OBSERVATION_TELEMETRY_SIGNAL_PROJECTION_DICTIONARY_NOT_RESOLVED");
                }
                Object dictionary = signalDictionaries.get(signal);
                signalProjections.add(new Projection(field, idField, dictionary instanceof Map<?, ?> map ? map : Map.of()));
            }
        }
        List<String> observationNames = names(observationList);
        List<String> entryNames = names(entryList);
        String displayName = String.valueOf(displayList.get(0));
        List<String> providerNames = names(providerList);
        List<Shape> shapeFields = new ArrayList<>();
        if (objectFields.get("shapes") instanceof Map<?, ?> shapes) {
            for (Map.Entry<?, ?> entry : shapes.entrySet()) {
                List<String> members = entry.getValue() instanceof List<?> list ? names(list) : List.of();
                shapeFields.add(new Shape(String.valueOf(entry.getKey()), members));
            }
        }
        Set<String> deniedMembers = objectFields.get("deniedMembers") instanceof List<?> denied
            ? new HashSet<>(names(denied))
            : Set.of();
        int payloadByteBound = declaredInt(objectFields.get("payloadByteBound"), 4096);
        int eventByteBudget = declaredInt(objectFields.get("eventByteBudget"), 65536);
        int invocationByteBudget = declaredInt(objectFields.get("invocationByteBudget"), 524288);
        return new ObservationFilter(observationNames, entryNames, displayName, providerNames, projections,
            signalProjections, shapeFields, deniedMembers, payloadByteBound, eventByteBudget, invocationByteBudget);
    }

    private static final class ObservationFilter implements UnaryOperator<Map<String, Object>> {
        private final List<String> observationNames;
        private final List<String> entryNames;
        private final String displayName;
        private final List<String> providerNames;
        private final List<Projection> projections;
        private final List<Projection> signalProjections;
        private final List<Shape> shapeFields;
        private final Set<String> deniedMembers;
        private final int payloadByteBound;
        private final int eventByteBudget;
        private final int invocationByteBudget;
        private long invocationBytes;
        private boolean shapesSuppressed;

        private ObservationFilter(List<String> observationNames, List<String> entryNames, String displayName,
            List<String> providerNames, List<Projection> projections, List<Projection> signalProjections,
            List<Shape> shapeFields, Set<String> deniedMembers, int payloadByteBound, int eventByteBudget,
            int invocationByteBudget) {
            this.observationNames = observationNames;
            this.entryNames = entryNames;
            this.displayName = displayName;
            this.providerNames = providerNames;
            this.projections = projections;
            this.signalProjections = signalProjections;
            this.shapeFields = shapeFields;
            this.deniedMembers = deniedMembers;
            this.payloadByteBound = payloadByteBound;
            this.eventByteBudget = eventByteBudget;
            this.invocationByteBudget = invocationByteBudget;
        }

        @Override
        public synchronized Map<String, Object> apply(Map<String, Object> observation) {
            // The public circuit record is its own declared record: its cells and
            // edges survive the scalar allowlist, and it carries no evidence member.
            if (EXECUTION_GRAPH_CAPTURED_OBSERVATION_TYPE.equals(observation.get("observationType"))) {
                return deepCopyObject(observation);
            }
            Map<String, Object> safe = new LinkedHashMap<>();
            for (String key : observationNames) {
                if (!observation.containsKey(key)) continue;
                Object member = observation.get(key);
                if (!scalarMember(member)) continue;
                // A failure message is free-form declared testimony: the declared
                // payload bound clips it.
                if ("failureMessage".equals(key) && member instanceof String text) {
                    safe.put(key, clipToByteBound(text, payloadByteBound));
                } else {
                    safe.put(key, member);
                }
            }
            for (Projection projection : projections) {
                Object value = observation.get(projection.field());
                if (observation.containsKey(projection.field()) && value instanceof String text
                    && projection.dictionary().containsKey(text)) {
                    safe.put(projection.idField(), projection.dictionary().get(text));
                } else {
                    safe.remove(projection.idField());
                }
            }
            for (Projection projection : signalProjections) {
                Object signalId = projection.dictionary().get("id");
                if (observation.containsKey(projection.field()) && jsonNumber(observation.get(projection.field()))
                    && signalId != null) {
                    safe.put(projection.idField(), signalId);
                } else {
                    safe.remove(projection.idField());
                }
            }
            Object display = observation.get("display");
            Map<String, Object> entry = pickDeclared(display instanceof Map<?, ?> map ? map.get(displayName) : null, entryNames);
            if (entry != null) {
                Map<String, Object> picked = new LinkedHashMap<>();
                picked.put(displayName, entry);
                safe.put("display", picked);
            }
            Map<String, Object> providerEvidence = pickDeclared(observation.get("providerEvidence"), providerNames);
            if (providerEvidence != null) safe.put("providerEvidence", providerEvidence);
            if (!shapeFields.isEmpty() && !shapesSuppressed) {
                for (Shape shape : shapeFields) {
                    Map<String, Object> picked = pickShape(observation.get(shape.name()), shape.members(),
                        deniedMembers, payloadByteBound);
                    if (picked != null) safe.put(shape.name(), picked);
                }
            }
            // Per-event budget: shapes are the first material dropped, then the
            // provider evidence object; the declared scalar fields always fit.
            int size = size(safe);
            if (size > eventByteBudget && !shapeFields.isEmpty()) {
                for (Shape shape : shapeFields) safe.remove(shape.name());
                size = size(safe);
            }
            if (size > eventByteBudget) {
                safe.remove("providerEvidence");
                size = size(safe);
            }
            invocationBytes += size;
            if (invocationBytes > invocationByteBudget) shapesSuppressed = true;
            return safe;
        }
    }

    // ------------------------------------------------------------------ testimony

    /**
     * The declared testimony filter. Cell testimony is admitted by its declared
     * altitude; edge testimony is admitted when every planned altitude is
     * selected or its declared destination cell carries a selected altitude. The
     * emission time is added here; every published field is a declared field.
     * Testimony is not execution authority: a failure inside the sink is dropped.
     */
    private static final String FAILURE_TESTIMONY_TYPE = "execution-failure-testimony.v1";

    public static Consumer<Map<String, Object>> createTestimonySink(
        Set<String> selectedAltitudes,
        Map<String, String> planAltitudeByCellId,
        BooleanSupplier coversAllAltitudes,
        Consumer<Map<String, Object>> observe) {
        return createTestimonySink(selectedAltitudes, planAltitudeByCellId, coversAllAltitudes, observe, null);
    }

    /** The same sink reading the host's clock ({@code null}: the process's own wall clock, KV-006 debt). */
    public static Consumer<Map<String, Object>> createTestimonySink(
        Set<String> selectedAltitudes,
        Map<String, String> planAltitudeByCellId,
        BooleanSupplier coversAllAltitudes,
        Consumer<Map<String, Object>> observe,
        java.time.Clock clock) {
        return testimony -> {
            try {
                Object testimonyType = testimony.get("testimonyType");
                // Failure testimony is admitted at every selected altitude: a
                // lane-only consumer must be able to explain a failure even when
                // no cell of the selected altitude ran.
                if (!FAILURE_TESTIMONY_TYPE.equals(testimony.get("observationType"))) {
                    if ("cell-execution-testimony.v1".equals(testimonyType)) {
                        if (!selectedAltitudes.contains(testimony.get("cellAltitude"))) return;
                    } else if ("edge-execution-testimony.v1".equals(testimonyType)) {
                        Object destination = testimony.get("destinationCellId");
                        String altitude = destination == null ? null : planAltitudeByCellId.get(String.valueOf(destination));
                        if (!coversAllAltitudes.getAsBoolean() && !selectedAltitudes.contains(altitude)) return;
                    } else {
                        return;
                    }
                }
                Map<String, Object> record = new LinkedHashMap<>(testimony);
                record.put("observedAt", timestamp(clock));
                observe.accept(ExecutionFactEnvelope.stamp(record, clock));
            } catch (RuntimeException ignored) {
                // Testimony is not execution authority.
            }
        };
    }

    // ------------------------------------------------------------------ members

    private static List<String> names(List<?> values) {
        List<String> names = new ArrayList<>(values.size());
        for (Object value : values) names.add(String.valueOf(value));
        return names;
    }

    private static boolean scalarMember(Object value) {
        return value == null || value instanceof String || value instanceof Number;
    }

    private static boolean nestedScalarMember(Object value) {
        return scalarMember(value) || value instanceof Boolean;
    }

    private static int declaredInt(Object value, int fallback) {
        if (value instanceof Long number) return (int) Math.max(Integer.MIN_VALUE, Math.min(Integer.MAX_VALUE, number));
        if (value instanceof Integer number) return number;
        return fallback;
    }

    private static boolean jsonNumber(Object value) {
        if (value instanceof Double number) return Double.isFinite(number);
        if (value instanceof Float number) return Float.isFinite(number);
        return value instanceof Number;
    }

    private static Map<String, Object> pickDeclared(Object value, List<String> fields) {
        if (!(value instanceof Map<?, ?> source)) return null;
        Map<String, Object> picked = new LinkedHashMap<>();
        for (String key : fields) {
            if (source.containsKey(key) && nestedScalarMember(source.get(key))) picked.put(key, source.get(key));
        }
        return picked.isEmpty() ? null : picked;
    }

    private static Map<String, Object> pickShape(Object value, List<String> members, Set<String> deniedMembers,
        int payloadByteBound) {
        if (!(value instanceof Map<?, ?> source)) return null;
        Map<String, Object> picked = new LinkedHashMap<>();
        for (String key : members) {
            if (source.containsKey(key)) picked.put(key, deepCopy(source.get(key)));
        }
        if (picked.isEmpty()) return null;
        removeDenied(picked, deniedMembers);
        Object payload = picked.get("payload");
        if (payload != null && members.contains("payloadRef")) {
            int byteLength = compactJson(payload).getBytes(StandardCharsets.UTF_8).length;
            if (byteLength > payloadByteBound) {
                String digest = digest(payload);
                picked.remove("payload");
                Map<String, Object> reference = new LinkedHashMap<>();
                reference.put("digest", digest);
                reference.put("byteLength", (long) byteLength);
                picked.put("payloadRef", reference);
            }
        }
        return picked;
    }

    private static void removeDenied(Object node, Set<String> deniedMembers) {
        if (deniedMembers.isEmpty()) return;
        if (node instanceof Map<?, ?> map) {
            for (Object key : new ArrayList<>(map.keySet())) {
                if (deniedMembers.contains(String.valueOf(key))) {
                    map.remove(key);
                } else {
                    removeDenied(map.get(key), deniedMembers);
                }
            }
        } else if (node instanceof List<?> list) {
            for (Object item : list) removeDenied(item, deniedMembers);
        }
    }

    private static int size(Map<String, Object> value) {
        return compactJson(value).getBytes(StandardCharsets.UTF_8).length;
    }

    static String clipToByteBound(String text, int byteBound) {
        if (text.getBytes(StandardCharsets.UTF_8).length <= byteBound) return text;
        int limit = Math.max(0, byteBound - 3);
        StringBuilder pieces = new StringBuilder();
        int consumed = 0;
        int index = 0;
        while (index < text.length()) {
            int codePoint = text.codePointAt(index);
            int encodedLength = utf8Length(codePoint);
            if (consumed + encodedLength > limit) break;
            pieces.appendCodePoint(codePoint);
            consumed += encodedLength;
            index += Character.charCount(codePoint);
        }
        return pieces.append('…').toString();
    }

    private static int utf8Length(int codePoint) {
        if (codePoint < 0x80) return 1;
        if (codePoint < 0x800) return 2;
        if (codePoint < 0x10000) return 3;
        return 4;
    }

    // ------------------------------------------------------------------ JSON

    static Map<String, Object> deepCopyObject(Map<?, ?> value) {
        @SuppressWarnings("unchecked")
        Map<String, Object> copy = (Map<String, Object>) deepCopy(value);
        return copy;
    }

    static Object deepCopy(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> copy = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) copy.put(String.valueOf(entry.getKey()), deepCopy(entry.getValue()));
            return copy;
        }
        if (value instanceof List<?> list) {
            List<Object> copy = new ArrayList<>(list.size());
            for (Object item : list) copy.add(deepCopy(item));
            return copy;
        }
        return value;
    }

    /** Compact JSON in member order, non-ASCII text left unescaped. */
    static String compactJson(Object value) {
        StringBuilder output = new StringBuilder();
        writeJson(value, output, false);
        return output.toString();
    }

    /** The canonical digest: compact JSON with members sorted by code point. */
    static String digest(Object value) {
        StringBuilder output = new StringBuilder();
        writeJson(value, output, true);
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(output.toString().getBytes(StandardCharsets.UTF_8));
            return "sha256:" + HexFormat.of().formatHex(hash);
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    private static void writeJson(Object value, StringBuilder output, boolean sorted) {
        if (value == null) {
            output.append("null");
        } else if (value instanceof String text) {
            output.append('"').append(escape(text, false)).append('"');
        } else if (value instanceof Boolean flag) {
            output.append(flag ? "true" : "false");
        } else if (value instanceof Long || value instanceof Integer || value instanceof Short || value instanceof Byte
            || value instanceof BigInteger) {
            output.append(value);
        } else if (value instanceof BigDecimal decimal) {
            output.append(decimal);
        } else if (value instanceof Double || value instanceof Float) {
            double number = ((Number) value).doubleValue();
            if (!Double.isFinite(number)) throw new IllegalArgumentException("JSON cannot represent non-finite numbers");
            output.append(BigDecimal.valueOf(number));
        } else if (value instanceof Map<?, ?> map) {
            List<Map.Entry<?, ?>> entries = new ArrayList<>(map.entrySet());
            if (sorted) entries.sort((left, right) -> compareCodePoints(String.valueOf(left.getKey()), String.valueOf(right.getKey())));
            output.append('{');
            boolean first = true;
            for (Map.Entry<?, ?> entry : entries) {
                if (!first) output.append(',');
                first = false;
                output.append('"').append(escape(String.valueOf(entry.getKey()), false)).append("\":");
                writeJson(entry.getValue(), output, sorted);
            }
            output.append('}');
        } else if (value instanceof List<?> list) {
            output.append('[');
            boolean first = true;
            for (Object item : list) {
                if (!first) output.append(',');
                first = false;
                writeJson(item, output, sorted);
            }
            output.append(']');
        } else {
            throw new IllegalArgumentException("Unsupported JSON value: " + value.getClass().getName());
        }
    }

    private static int compareCodePoints(String left, String right) {
        int leftIndex = 0;
        int rightIndex = 0;
        while (leftIndex < left.length() && rightIndex < right.length()) {
            int a = left.codePointAt(leftIndex);
            int b = right.codePointAt(rightIndex);
            if (a != b) return Integer.compare(a, b);
            leftIndex += Character.charCount(a);
            rightIndex += Character.charCount(b);
        }
        return Integer.compare(left.length() - leftIndex, right.length() - rightIndex);
    }

    /**
     * The JSON string body of {@code text}: quote, backslash and control
     * characters escaped; with {@code asciiOnly} every character outside
     * printable ASCII is escaped as lowercase UTF-16 {@code \\uXXXX} units.
     */
    static String escape(String text, boolean asciiOnly) {
        StringBuilder output = new StringBuilder(text.length() + 8);
        for (int index = 0; index < text.length(); index++) {
            char character = text.charAt(index);
            switch (character) {
                case '"' -> output.append("\\\"");
                case '\\' -> output.append("\\\\");
                case '\b' -> output.append("\\b");
                case '\f' -> output.append("\\f");
                case '\n' -> output.append("\\n");
                case '\r' -> output.append("\\r");
                case '\t' -> output.append("\\t");
                default -> {
                    if (character < 0x20 || (asciiOnly && character > 0x7e)) {
                        output.append(String.format("\\u%04x", (int) character));
                    } else {
                        output.append(character);
                    }
                }
            }
        }
        return output.toString();
    }
}
