package scenario.kernel.adapters;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.math.MathContext;
import java.math.RoundingMode;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.time.DateTimeException;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The canonical semantic record: one strict reader and one JCS writer.
 *
 * <p>{@code conformance/corpus/kernel/canonical-encoding.v1.json} is the
 * specification. Siblings: {@code languages/python/src/scenario_kernel/adapters/canonical_record.py}
 * and {@code languages/csharp/src/ScenarioKernel.Adapters/Json/CanonicalRecord.cs}.
 * Values are carried as {@code null}, {@link Boolean}, {@link Long} (integer
 * class), {@link Double} (double class), {@link String}, {@link List} and
 * insertion-ordered {@link Map}.
 *
 * <ul>
 *   <li>RD1..RD5: strict UTF-8 (never U+FFFD, never a BOM strip), exactly one
 *   RFC 8259 value, lone surrogates, duplicate member names and container
 *   depth above 64 are refused;</li>
 *   <li>NUM1..NUM7: every number token becomes its nearest binary64 value; exact
 *   integers within +/-(2^53-1) are integer class, the integral band
 *   (2^53-1, 10^21) is refused, everything else finite is double class;</li>
 *   <li>STR/KEY: raw UTF-8 strings, RFC 8785 escaping, UTF-16 code-unit member order;</li>
 *   <li>TYP/TS/ENUM: declared directions, timestamp normalization-or-refusal and
 *   dictionary preservation/forwarding.</li>
 * </ul>
 */
public final class CanonicalRecord {
    public static final String UTF8_INVALID = "CANONICAL_RECORD_UTF8_INVALID";
    public static final String JSON_MALFORMED = "CANONICAL_RECORD_JSON_MALFORMED";
    public static final String LONE_SURROGATE_REJECTED = "CANONICAL_RECORD_LONE_SURROGATE_REJECTED";
    public static final String DUPLICATE_KEY_REJECTED = "CANONICAL_RECORD_DUPLICATE_KEY_REJECTED";
    public static final String DEPTH_LIMIT_EXCEEDED = "CANONICAL_RECORD_DEPTH_LIMIT_EXCEEDED";
    public static final String NUMBER_NOT_FINITE = "CANONICAL_RECORD_NUMBER_NOT_FINITE";
    public static final String INTEGER_OUT_OF_RANGE = "CANONICAL_RECORD_INTEGER_OUT_OF_RANGE";
    public static final String TIMESTAMP_REJECTED = "CANONICAL_RECORD_TIMESTAMP_REJECTED";
    public static final String ENUM_VALUE_REJECTED = "CANONICAL_RECORD_ENUM_VALUE_REJECTED";
    public static final String FIELD_TYPE_REJECTED = "CANONICAL_RECORD_FIELD_TYPE_REJECTED";

    public static final long MAX_SAFE_INTEGER = 9007199254740991L;
    public static final double INTEGRAL_DOUBLE_BAND_TOP = 1e21;
    public static final int MAX_DEPTH = 64;
    public static final long EPOCH_MILLIS_MIN = -62135596800000L;
    public static final long EPOCH_MILLIS_MAX = 253402300799999L;

    /** The parser's own recursion guard: a document this deep cannot be read at all. */
    private static final int PARSE_RECURSION_LIMIT = 1000;

    private static final Pattern TIMESTAMP = Pattern.compile(
        "([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\\.([0-9]{1,9}))?(?:Z|\\+00:00)");

    private CanonicalRecord() {}

    /** A declared refusal while reading or normalizing a canonical record. */
    public static final class CanonicalRecordException extends IllegalArgumentException {
        private static final long serialVersionUID = 1L;
        private final String code;
        private final String detail;

        public CanonicalRecordException(String code, String detail) {
            super(detail == null || detail.isEmpty() ? code : code + ":" + detail);
            this.code = code;
            this.detail = detail == null ? "" : detail;
        }

        public String code() {
            return code;
        }

        public String detail() {
            return detail;
        }
    }

    private static CanonicalRecordException refuse(String code) {
        return new CanonicalRecordException(code, "");
    }

    private static CanonicalRecordException refuse(String code, String detail) {
        return new CanonicalRecordException(code, detail);
    }

    // ---------------------------------------------------------------- declarations

    /** One declared dictionary entry (ENUM1). */
    public record EnumEntry(long id, String value, String status, String canonicalValue) {}

    /** A declared enum dictionary with id and value lookups (ENUM1/ENUM5). */
    public static final class Dictionary {
        private final Map<Long, EnumEntry> byId;
        private final Map<String, EnumEntry> byValue;

        private Dictionary(Map<Long, EnumEntry> byId, Map<String, EnumEntry> byValue) {
            this.byId = Collections.unmodifiableMap(byId);
            this.byValue = Collections.unmodifiableMap(byValue);
        }

        public static Dictionary fromDeclaration(Map<?, ?> declaration) {
            Map<Long, EnumEntry> byId = new LinkedHashMap<>();
            Map<String, EnumEntry> byValue = new LinkedHashMap<>();
            for (Object raw : (List<?>) declaration.get("entries")) {
                Map<?, ?> item = (Map<?, ?>) raw;
                Object canonical = item.get("canonicalValue");
                EnumEntry entry = new EnumEntry(
                    ((Number) item.get("id")).longValue(),
                    String.valueOf(item.get("value")),
                    String.valueOf(item.get("status")),
                    canonical == null ? null : String.valueOf(canonical));
                byId.put(entry.id(), entry);
                byValue.put(entry.value(), entry);
            }
            return new Dictionary(byId, byValue);
        }

        public EnumEntry byId(long id) {
            return byId.get(id);
        }

        public EnumEntry byValue(String value) {
            return byValue.get(value);
        }

        /** ENUM2: a current value is kept, a deprecated value forwards. */
        public String normalize(String value) {
            EnumEntry entry = byValue.get(value);
            if (entry == null || !"deprecated".equals(entry.status())) return value;
            if (entry.canonicalValue() == null) {
                throw new IllegalStateException("dictionary entry is deprecated without canonicalValue");
            }
            return entry.canonicalValue();
        }
    }

    /** One declared field type (TYP1). {@code kind} is any, timestamp, enum, array or record. */
    public record FieldSpec(String kind, String dictionary, String recordType, FieldSpec items) {
        public boolean isAny() {
            return "any".equals(kind);
        }
    }

    /** One declared record type: its fields by name (TYP1). */
    public record RecordSpec(Map<String, FieldSpec> fields) {}

    /** The declared record types and dictionaries a record is read under (TYP3). */
    public record Declarations(Map<String, RecordSpec> records, Map<String, Dictionary> dictionaries) {
        public static Declarations fromCorpus(Map<?, ?> recordTypes, Map<?, ?> dictionaries) {
            Map<String, Dictionary> parsedDictionaries = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : dictionaries.entrySet()) {
                parsedDictionaries.put(String.valueOf(entry.getKey()), Dictionary.fromDeclaration((Map<?, ?>) entry.getValue()));
            }
            Map<String, RecordSpec> parsedRecords = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : recordTypes.entrySet()) {
                Map<String, FieldSpec> fields = new LinkedHashMap<>();
                Map<?, ?> declared = (Map<?, ?>) ((Map<?, ?>) entry.getValue()).get("fields");
                for (Map.Entry<?, ?> field : declared.entrySet()) {
                    fields.put(String.valueOf(field.getKey()), fieldSpec((Map<?, ?>) field.getValue()));
                }
                parsedRecords.put(String.valueOf(entry.getKey()), new RecordSpec(Collections.unmodifiableMap(fields)));
            }
            return new Declarations(Collections.unmodifiableMap(parsedRecords), Collections.unmodifiableMap(parsedDictionaries));
        }
    }

    private static FieldSpec fieldSpec(Map<?, ?> declaration) {
        String kind = String.valueOf(declaration.get("type"));
        return switch (kind) {
            case "array" -> new FieldSpec("array", null, null, fieldSpec((Map<?, ?>) declaration.get("items")));
            case "enum" -> new FieldSpec("enum", String.valueOf(declaration.get("dictionary")), null, null);
            case "record" -> new FieldSpec("record", null, String.valueOf(declaration.get("recordType")), null);
            default -> new FieldSpec(kind, null, null, null);
        };
    }

    /** The root position: {@code any} has no declaration, a record type is one. */
    public static FieldSpec rootFieldSpec(String recordType, Declarations declarations) {
        if ("any".equals(recordType)) return null;
        if (declarations == null) throw new IllegalArgumentException("record type '" + recordType + "' needs declarations");
        if (!declarations.records().containsKey(recordType)) {
            throw new IllegalArgumentException("undeclared record type '" + recordType + "'");
        }
        return new FieldSpec("record", null, recordType, null);
    }

    public static Dictionary dictionaryFor(FieldSpec spec, Declarations declarations) {
        if (spec.dictionary() == null || declarations == null) {
            throw new IllegalArgumentException("enum position without a declared dictionary");
        }
        Dictionary dictionary = declarations.dictionaries().get(spec.dictionary());
        if (dictionary == null) throw new IllegalArgumentException("undeclared dictionary '" + spec.dictionary() + "'");
        return dictionary;
    }

    public static RecordSpec recordFor(FieldSpec spec, Declarations declarations) {
        if (spec.recordType() == null || declarations == null) {
            throw new IllegalArgumentException("record position without a declared record type");
        }
        RecordSpec record = declarations.records().get(spec.recordType());
        if (record == null) throw new IllegalArgumentException("undeclared record type '" + spec.recordType() + "'");
        return record;
    }

    // ---------------------------------------------------------------- reading

    /** RD/NUM/TYP: read one record and normalize it under its declarations. */
    public static Object read(byte[] data, String recordType, Declarations declarations) {
        FieldSpec spec = rootFieldSpec(recordType, declarations);
        return normalizeValue(parse(decodeInput(data)), spec, declarations);
    }

    public static Object read(byte[] data) {
        return read(data, "any", null);
    }

    /** REC1: canonical text bytes of one record read from {@code data}. */
    public static byte[] normalize(byte[] data, String recordType, Declarations declarations) {
        return write(read(data, recordType, declarations));
    }

    public static byte[] normalize(byte[] data) {
        return normalize(data, "any", null);
    }

    private static String decodeInput(byte[] data) {
        CharsetDecoder decoder = StandardCharsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT);
        try {
            return decoder.decode(ByteBuffer.wrap(data)).toString();
        } catch (CharacterCodingException error) {
            throw refuse(UTF8_INVALID, String.valueOf(error.getMessage()));
        }
    }

    private static Object parse(String text) {
        Parser parser = new Parser(text);
        parser.whitespace();
        Object value = parser.value(0);
        parser.whitespace();
        if (!parser.atEnd()) throw parser.malformed("extra data");
        return scan(value, 0);
    }

    /** RD3/RD5: lone surrogates and container depth are judged over the parsed value. */
    private static Object scan(Object value, int depth) {
        if (value instanceof String text) {
            if (hasLoneSurrogate(text)) throw refuse(LONE_SURROGATE_REJECTED);
            return value;
        }
        if (value instanceof List<?> list) {
            if (depth + 1 > MAX_DEPTH) throw refuse(DEPTH_LIMIT_EXCEEDED);
            for (Object item : list) scan(item, depth + 1);
            return value;
        }
        if (value instanceof Map<?, ?> map) {
            if (depth + 1 > MAX_DEPTH) throw refuse(DEPTH_LIMIT_EXCEEDED);
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                String name = (String) entry.getKey();
                if (hasLoneSurrogate(name)) throw refuse(LONE_SURROGATE_REJECTED, name);
                scan(entry.getValue(), depth + 1);
            }
            return value;
        }
        return value;
    }

    private static boolean hasLoneSurrogate(String value) {
        for (int index = 0; index < value.length(); index++) {
            char character = value.charAt(index);
            if (Character.isHighSurrogate(character)) {
                if (index + 1 < value.length() && Character.isLowSurrogate(value.charAt(index + 1))) {
                    index++;
                    continue;
                }
                return true;
            }
            if (Character.isLowSurrogate(character)) return true;
        }
        return false;
    }

    /** NUM2..NUM6: the class of a finite binary64 value. */
    private static Object classifyDouble(double value) {
        if (!Double.isFinite(value)) throw refuse(NUMBER_NOT_FINITE, Double.toString(value));
        if (value == 0.0) return 0L;
        if (Math.rint(value) == value) {
            if (Math.abs(value) <= MAX_SAFE_INTEGER) return (long) value;
            if (Math.abs(value) < INTEGRAL_DOUBLE_BAND_TOP) throw refuse(INTEGER_OUT_OF_RANGE, Double.toString(value));
        }
        return value;
    }

    private static Object numberFromIntegerToken(String token) {
        BigInteger exact = new BigInteger(token);
        if (exact.abs().compareTo(BigInteger.valueOf(MAX_SAFE_INTEGER)) <= 0) return exact.longValue();
        return classifyDouble(Double.parseDouble(token));
    }

    private static Object numberFromFloatToken(String token) {
        return classifyDouble(Double.parseDouble(token));
    }

    /** RFC 8259 recursive descent; refusal order follows the reference reader. */
    private static final class Parser {
        private final String source;
        private int index;

        Parser(String source) {
            this.source = source;
        }

        Object value(int depth) {
            if (depth > PARSE_RECURSION_LIMIT) throw refuse(DEPTH_LIMIT_EXCEEDED);
            if (atEnd()) throw malformed("expecting value");
            char character = source.charAt(index);
            return switch (character) {
                case '{' -> object(depth);
                case '[' -> array(depth);
                case '"' -> string();
                case 't' -> literal("true", Boolean.TRUE);
                case 'f' -> literal("false", Boolean.FALSE);
                case 'n' -> literal("null", null);
                default -> {
                    if (character == '-' || (character >= '0' && character <= '9')) yield number();
                    throw malformed("expecting value");
                }
            };
        }

        private Map<String, Object> object(int depth) {
            index++;
            List<String> names = new ArrayList<>();
            List<Object> values = new ArrayList<>();
            whitespace();
            if (take('}')) return members(names, values);
            while (true) {
                whitespace();
                if (atEnd() || source.charAt(index) != '"') throw malformed("expecting property name");
                names.add(string());
                whitespace();
                if (!take(':')) throw malformed("expecting ':'");
                whitespace();
                values.add(value(depth + 1));
                whitespace();
                if (take('}')) return members(names, values);
                if (!take(',')) throw malformed("expecting ',' delimiter");
            }
        }

        /** The object hook: a duplicate member name (after unescaping) is refused once the object closes. */
        private static Map<String, Object> members(List<String> names, List<Object> values) {
            Set<String> seen = new HashSet<>();
            Map<String, Object> result = new LinkedHashMap<>();
            for (int position = 0; position < names.size(); position++) {
                String name = names.get(position);
                if (!seen.add(name)) throw refuse(DUPLICATE_KEY_REJECTED, name);
                result.put(name, values.get(position));
            }
            return result;
        }

        private List<Object> array(int depth) {
            index++;
            List<Object> result = new ArrayList<>();
            whitespace();
            if (take(']')) return result;
            while (true) {
                whitespace();
                result.add(value(depth + 1));
                whitespace();
                if (take(']')) return result;
                if (!take(',')) throw malformed("expecting ',' delimiter");
            }
        }

        private String string() {
            index++;
            StringBuilder result = new StringBuilder();
            while (true) {
                if (atEnd()) throw malformed("unterminated string");
                char character = source.charAt(index++);
                if (character == '"') return result.toString();
                if (character == '\\') {
                    if (atEnd()) throw malformed("unterminated string");
                    char escape = source.charAt(index++);
                    switch (escape) {
                        case '"', '\\', '/' -> result.append(escape);
                        case 'b' -> result.append('\b');
                        case 'f' -> result.append('\f');
                        case 'n' -> result.append('\n');
                        case 'r' -> result.append('\r');
                        case 't' -> result.append('\t');
                        case 'u' -> result.append(unicode());
                        default -> throw malformed("invalid \\escape");
                    }
                } else if (character < 0x20) {
                    throw malformed("invalid control character");
                } else {
                    result.append(character);
                }
            }
        }

        private char unicode() {
            if (index + 4 > source.length()) throw malformed("invalid \\uXXXX escape");
            int value = 0;
            for (int offset = 0; offset < 4; offset++) {
                char raw = source.charAt(index + offset);
                int digit;
                if (raw >= '0' && raw <= '9') digit = raw - '0';
                else if (raw >= 'a' && raw <= 'f') digit = raw - 'a' + 10;
                else if (raw >= 'A' && raw <= 'F') digit = raw - 'A' + 10;
                else throw malformed("invalid \\uXXXX escape");
                value = value * 16 + digit;
            }
            index += 4;
            return (char) value;
        }

        private Object number() {
            int start = index;
            take('-');
            if (atEnd()) throw malformed("expecting value");
            char first = source.charAt(index);
            if (first == '0') {
                index++;
            } else if (first >= '1' && first <= '9') {
                while (!atEnd() && isDigit(source.charAt(index))) index++;
            } else {
                throw malformed("expecting value");
            }
            boolean decimal = false;
            if (index + 1 < source.length() && source.charAt(index) == '.' && isDigit(source.charAt(index + 1))) {
                decimal = true;
                index += 2;
                while (!atEnd() && isDigit(source.charAt(index))) index++;
            }
            if (!atEnd() && (source.charAt(index) == 'e' || source.charAt(index) == 'E')) {
                int exponent = index + 1;
                if (exponent < source.length() && (source.charAt(exponent) == '+' || source.charAt(exponent) == '-')) exponent++;
                if (exponent < source.length() && isDigit(source.charAt(exponent))) {
                    decimal = true;
                    index = exponent;
                    while (!atEnd() && isDigit(source.charAt(index))) index++;
                }
            }
            String token = source.substring(start, index);
            return decimal ? numberFromFloatToken(token) : numberFromIntegerToken(token);
        }

        private static boolean isDigit(char character) {
            return character >= '0' && character <= '9';
        }

        private Object literal(String encoded, Object value) {
            if (!source.startsWith(encoded, index)) throw malformed("expecting value");
            index += encoded.length();
            return value;
        }

        void whitespace() {
            while (!atEnd()) {
                char character = source.charAt(index);
                if (character != ' ' && character != '\t' && character != '\n' && character != '\r') return;
                index++;
            }
        }

        private boolean take(char expected) {
            if (!atEnd() && source.charAt(index) == expected) {
                index++;
                return true;
            }
            return false;
        }

        boolean atEnd() {
            return index >= source.length();
        }

        CanonicalRecordException malformed(String message) {
            return refuse(JSON_MALFORMED, message + " at offset " + index);
        }
    }

    // ---------------------------------------------------------------- typing

    private static Object normalizeValue(Object value, FieldSpec spec, Declarations declarations) {
        if (spec == null || spec.isAny()) return value;
        if (value == null) return null;
        switch (spec.kind()) {
            case "timestamp" -> {
                if (!(value instanceof String text)) throw refuse(TIMESTAMP_REJECTED);
                return normalizeTimestamp(text);
            }
            case "enum" -> {
                if (!(value instanceof String text)) throw refuse(ENUM_VALUE_REJECTED);
                return dictionaryFor(spec, declarations).normalize(text);
            }
            case "array" -> {
                if (!(value instanceof List<?> list)) throw refuse(FIELD_TYPE_REJECTED);
                List<Object> result = new ArrayList<>(list.size());
                for (Object item : list) result.add(normalizeValue(item, spec.items(), declarations));
                return result;
            }
            case "record" -> {
                if (!(value instanceof Map<?, ?> map)) throw refuse(FIELD_TYPE_REJECTED);
                RecordSpec record = recordFor(spec, declarations);
                Map<String, Object> result = new LinkedHashMap<>();
                for (Map.Entry<?, ?> entry : map.entrySet()) {
                    String name = (String) entry.getKey();
                    result.put(name, normalizeValue(entry.getValue(), record.fields().get(name), declarations));
                }
                return result;
            }
            default -> throw new IllegalArgumentException("undeclared field kind '" + spec.kind() + "'");
        }
    }

    private static int[] timestampComponents(String value) {
        Matcher match = TIMESTAMP.matcher(value);
        if (!match.matches()) throw refuse(TIMESTAMP_REJECTED);
        int year = Integer.parseInt(match.group(1));
        int month = Integer.parseInt(match.group(2));
        int day = Integer.parseInt(match.group(3));
        int hour = Integer.parseInt(match.group(4));
        int minute = Integer.parseInt(match.group(5));
        int second = Integer.parseInt(match.group(6));
        if (year < 1) throw refuse(TIMESTAMP_REJECTED);
        try {
            LocalDate.of(year, month, day);
        } catch (DateTimeException error) {
            throw refuse(TIMESTAMP_REJECTED);
        }
        if (hour > 23 || minute > 59 || second > 59) throw refuse(TIMESTAMP_REJECTED);
        String fraction = match.group(7) == null ? "" : match.group(7);
        int millis = Integer.parseInt((fraction + "000").substring(0, 3));
        return new int[] {year, month, day, hour, minute, second, millis};
    }

    /** TS2/TS3: admit the declared forms, truncate to milliseconds, write Z. */
    public static String normalizeTimestamp(String value) {
        int[] parts = timestampComponents(value);
        return String.format("%04d-%02d-%02dT%02d:%02d:%02d.%03dZ",
            parts[0], parts[1], parts[2], parts[3], parts[4], parts[5], parts[6]);
    }

    /** TS5: epoch milliseconds of a canonical timestamp. */
    public static long timestampToMillis(String value) {
        int[] parts = timestampComponents(value);
        long days = LocalDate.of(parts[0], parts[1], parts[2]).toEpochDay();
        return days * 86400000L + parts[3] * 3600000L + parts[4] * 60000L + parts[5] * 1000L + parts[6];
    }

    /** TS1/TS5: the canonical timestamp of an epoch-millisecond value. */
    public static String timestampFromMillis(long millis) {
        LocalDateTime moment = LocalDateTime.ofEpochSecond(
            Math.floorDiv(millis, 1000L), (int) Math.floorMod(millis, 1000L) * 1_000_000, ZoneOffset.UTC);
        return String.format("%04d-%02d-%02dT%02d:%02d:%02d.%03dZ",
            moment.getYear(), moment.getMonthValue(), moment.getDayOfMonth(),
            moment.getHour(), moment.getMinute(), moment.getSecond(), moment.getNano() / 1_000_000);
    }

    // ---------------------------------------------------------------- writing

    /** NUM7: the ECMAScript Number::toString layout of a finite double. */
    public static String formatDouble(double value) {
        if (!Double.isFinite(value)) throw new IllegalArgumentException("JSON cannot represent non-finite numbers");
        boolean negative = Double.doubleToRawLongBits(value) < 0;
        double magnitude = Math.abs(value);
        if (magnitude == 0.0) return "0";
        BigDecimal shortest = shortestRoundTrip(magnitude).stripTrailingZeros();
        String digits = shortest.unscaledValue().toString();
        int count = digits.length();
        int point = count - shortest.scale();
        String body;
        if (count <= point && point <= 21) {
            body = digits + "0".repeat(point - count);
        } else if (0 < point && point <= 21) {
            body = digits.substring(0, point) + "." + digits.substring(point);
        } else if (-6 < point && point <= 0) {
            body = "0." + "0".repeat(-point) + digits;
        } else {
            int exponent = point - 1;
            String sign = exponent >= 0 ? "+" : "-";
            String mantissa = count == 1 ? digits : digits.charAt(0) + "." + digits.substring(1);
            body = mantissa + "e" + sign + Math.abs(exponent);
        }
        return (negative ? "-" : "") + body;
    }

    /**
     * The shortest decimal that reads back as {@code magnitude}; among equally
     * short candidates the one closest to the exact binary value (ties to even).
     */
    private static BigDecimal shortestRoundTrip(double magnitude) {
        BigDecimal exact = new BigDecimal(magnitude);
        for (int precision = 1; precision <= 17; precision++) {
            BigDecimal down = exact.round(new MathContext(precision, RoundingMode.FLOOR));
            BigDecimal up = exact.round(new MathContext(precision, RoundingMode.CEILING));
            boolean downReads = Double.parseDouble(down.toString()) == magnitude;
            boolean upReads = Double.parseDouble(up.toString()) == magnitude;
            if (downReads && upReads) {
                int order = exact.subtract(down).compareTo(up.subtract(exact));
                if (order < 0) return down;
                if (order > 0) return up;
                return exact.round(new MathContext(precision, RoundingMode.HALF_EVEN));
            }
            if (downReads) return down;
            if (upReads) return up;
        }
        return exact.round(new MathContext(17, RoundingMode.HALF_EVEN));
    }

    /** STR2: escape exactly the RFC 8785 set, write everything else raw. */
    public static String quoteString(String value) {
        StringBuilder output = new StringBuilder(value.length() + 2);
        appendQuoted(output, value);
        return output.toString();
    }

    private static void appendQuoted(StringBuilder output, String value) {
        output.append('"');
        for (int index = 0; index < value.length(); index++) {
            char character = value.charAt(index);
            switch (character) {
                case '"' -> output.append("\\\"");
                case '\\' -> output.append("\\\\");
                case '\b' -> output.append("\\b");
                case '\t' -> output.append("\\t");
                case '\n' -> output.append("\\n");
                case '\f' -> output.append("\\f");
                case '\r' -> output.append("\\r");
                default -> {
                    if (character < 0x20) output.append(String.format("\\u%04x", (int) character));
                    else output.append(character);
                }
            }
        }
        output.append('"');
    }

    /** KEY1: member names in UTF-16 code-unit order. */
    static List<String> orderedNames(Map<?, ?> map) {
        List<String> names = new ArrayList<>(map.size());
        for (Object name : map.keySet()) names.add((String) name);
        names.sort(String::compareTo);
        return names;
    }

    private static void writeValue(StringBuilder output, Object value) {
        if (value == null) {
            output.append("null");
        } else if (value instanceof Boolean flag) {
            output.append(flag ? "true" : "false");
        } else if (value instanceof Long || value instanceof Integer || value instanceof Short || value instanceof Byte) {
            output.append(((Number) value).longValue());
        } else if (value instanceof Double || value instanceof Float) {
            output.append(formatDouble(((Number) value).doubleValue()));
        } else if (value instanceof String text) {
            appendQuoted(output, text);
        } else if (value instanceof List<?> list) {
            output.append('[');
            for (int index = 0; index < list.size(); index++) {
                if (index > 0) output.append(',');
                writeValue(output, list.get(index));
            }
            output.append(']');
        } else if (value instanceof Map<?, ?> map) {
            output.append('{');
            boolean first = true;
            for (String name : orderedNames(map)) {
                if (!first) output.append(',');
                first = false;
                appendQuoted(output, name);
                output.append(':');
                writeValue(output, map.get(name));
            }
            output.append('}');
        } else {
            throw new IllegalArgumentException("not a canonical value: " + value.getClass().getName());
        }
    }

    /** REC1/KEY2: the canonical UTF-8 text of one typed value. */
    public static byte[] write(Object value) {
        StringBuilder output = new StringBuilder();
        writeValue(output, value);
        return output.toString().getBytes(StandardCharsets.UTF_8);
    }
}
