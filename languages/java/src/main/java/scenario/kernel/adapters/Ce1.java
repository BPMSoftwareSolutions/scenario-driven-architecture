package scenario.kernel.adapters;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import scenario.kernel.adapters.CanonicalRecord.Declarations;
import scenario.kernel.adapters.CanonicalRecord.Dictionary;
import scenario.kernel.adapters.CanonicalRecord.EnumEntry;
import scenario.kernel.adapters.CanonicalRecord.FieldSpec;
import scenario.kernel.adapters.CanonicalRecord.RecordSpec;

/**
 * CE1: the minimal value codec that proves the canonical byte contract.
 *
 * <p>{@code conformance/corpus/kernel/canonical-encoding.v1.json} is the
 * specification. Siblings: {@code languages/python/src/scenario_kernel/adapters/ce1.py}
 * and {@code languages/csharp/src/ScenarioKernel.Adapters/Json/Ce1.cs}. CE1 is
 * explicitly not the wire (CE1-0): one byte string is one canonical record, with
 * no preamble, dictionary digest, graph reference or frames. This class resolves
 * the tag table, the minimal 8-byte LEB128 varint with zigzag signed values, the
 * UTF-16 code-unit map key order and the type-aware decode of CE1-1..CE1-12 and
 * L1..L6.
 */
public final class Ce1 {
    public static final String TRUNCATED = "CE1_TRUNCATED";
    public static final String TRAILING_BYTES_REJECTED = "CE1_TRAILING_BYTES_REJECTED";
    public static final String TAG_UNSUPPORTED = "CE1_TAG_UNSUPPORTED";
    public static final String TAG_TYPE_REJECTED = "CE1_TAG_TYPE_REJECTED";
    public static final String VARINT_NON_CANONICAL = "CE1_VARINT_NON_CANONICAL";
    public static final String VARINT_LIMIT_EXCEEDED = "CE1_VARINT_LIMIT_EXCEEDED";
    public static final String VARINT_OUT_OF_RANGE = "CE1_VARINT_OUT_OF_RANGE";
    public static final String INTEGER_OUT_OF_RANGE = "CE1_INTEGER_OUT_OF_RANGE";
    public static final String DOUBLE_NOT_FINITE = "CE1_DOUBLE_NOT_FINITE";
    public static final String DOUBLE_NON_CANONICAL = "CE1_DOUBLE_NON_CANONICAL";
    public static final String UTF8_INVALID = "CE1_UTF8_INVALID";
    public static final String MAP_KEY_ORDER_REJECTED = "CE1_MAP_KEY_ORDER_REJECTED";
    public static final String ENUM_ID_UNRESOLVED = "CE1_ENUM_ID_UNRESOLVED";
    public static final String ENUM_NON_CANONICAL = "CE1_ENUM_NON_CANONICAL";
    public static final String TIMESTAMP_OUT_OF_RANGE = "CE1_TIMESTAMP_OUT_OF_RANGE";
    public static final String DEPTH_LIMIT_EXCEEDED = "CE1_DEPTH_LIMIT_EXCEEDED";

    private static final int NULL = 0x00;
    private static final int FALSE = 0x01;
    private static final int TRUE = 0x02;
    private static final int INT = 0x03;
    private static final int DOUBLE = 0x04;
    private static final int STRING = 0x05;
    private static final int ARRAY = 0x06;
    private static final int MAP = 0x07;
    private static final int ENUM = 0x50;
    private static final int UNKNOWN_ENUM = 0x51;
    private static final int TIMESTAMP = 0x60;

    private static final Set<Integer> ANY_TAGS = Set.of(NULL, FALSE, TRUE, INT, DOUBLE, STRING, ARRAY, MAP);
    private static final Set<Integer> TIMESTAMP_TAGS = Set.of(NULL, TIMESTAMP);
    private static final Set<Integer> ENUM_TAGS = Set.of(NULL, ENUM, UNKNOWN_ENUM);
    private static final Set<Integer> ARRAY_TAGS = Set.of(NULL, ARRAY);
    private static final Set<Integer> RECORD_TAGS = Set.of(NULL, MAP);
    private static final Set<Integer> KNOWN_TAGS =
        Set.of(NULL, FALSE, TRUE, INT, DOUBLE, STRING, ARRAY, MAP, ENUM, UNKNOWN_ENUM, TIMESTAMP);

    private Ce1() {}

    /** A declared refusal while decoding a CE1 byte string. */
    public static final class Ce1Exception extends IllegalArgumentException {
        private static final long serialVersionUID = 1L;
        private final String code;
        private final String detail;

        public Ce1Exception(String code, String detail) {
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

    private static Ce1Exception refuse(String code) {
        return new Ce1Exception(code, "");
    }

    private static Ce1Exception refuse(String code, String detail) {
        return new Ce1Exception(code, detail);
    }

    /** A declared {@code any} position is the same as no declaration. */
    private static FieldSpec typed(FieldSpec spec) {
        return spec == null || spec.isAny() ? null : spec;
    }

    private static Set<Integer> admittedTags(FieldSpec spec) {
        if (spec == null) return ANY_TAGS;
        return switch (spec.kind()) {
            case "timestamp" -> TIMESTAMP_TAGS;
            case "enum" -> ENUM_TAGS;
            case "array" -> ARRAY_TAGS;
            case "record" -> RECORD_TAGS;
            default -> ANY_TAGS;
        };
    }

    private static long zigzag(long value) {
        return value >= 0 ? value * 2 : -value * 2 - 1;
    }

    private static long unzigzag(long value) {
        return (value >>> 1) ^ -(value & 1);
    }

    // ---------------------------------------------------------------- encoding

    /** L1/L3: the CE1 byte string of one canonical record. */
    public static byte[] encode(Object value, String recordType, Declarations declarations) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        encodeValue(out, value, CanonicalRecord.rootFieldSpec(recordType, declarations), declarations);
        return out.toByteArray();
    }

    public static byte[] encode(Object value) {
        return encode(value, "any", null);
    }

    private static void uvarint(ByteArrayOutputStream out, long value) {
        while (true) {
            int group = (int) (value & 0x7F);
            value >>>= 7;
            if (value != 0) {
                out.write(group | 0x80);
            } else {
                out.write(group);
                return;
            }
        }
    }

    private static void bytes(ByteArrayOutputStream out, String value) {
        byte[] encoded = value.getBytes(StandardCharsets.UTF_8);
        uvarint(out, encoded.length);
        out.writeBytes(encoded);
    }

    private static void encodeArray(ByteArrayOutputStream out, List<?> value, FieldSpec items, Declarations declarations) {
        out.write(ARRAY);
        uvarint(out, value.size());
        for (Object item : value) encodeValue(out, item, items, declarations);
    }

    private static void encodeMap(ByteArrayOutputStream out, Map<?, ?> value, RecordSpec record, Declarations declarations) {
        out.write(MAP);
        uvarint(out, value.size());
        for (String name : CanonicalRecord.orderedNames(value)) {
            bytes(out, name);
            FieldSpec spec = record == null ? null : record.fields().get(name);
            encodeValue(out, value.get(name), spec, declarations);
        }
    }

    private static void encodeEnum(ByteArrayOutputStream out, String value, FieldSpec spec, Declarations declarations) {
        Dictionary dictionary = CanonicalRecord.dictionaryFor(spec, declarations);
        EnumEntry entry = dictionary.byValue(value);
        if (entry != null && "current".equals(entry.status())) {
            out.write(ENUM);
            uvarint(out, entry.id());
            return;
        }
        if (entry != null) {
            if (entry.canonicalValue() == null) {
                throw new IllegalStateException("dictionary entry is deprecated without canonicalValue");
            }
            out.write(ENUM);
            uvarint(out, dictionary.byValue(entry.canonicalValue()).id());
            return;
        }
        out.write(UNKNOWN_ENUM);
        bytes(out, value);
    }

    private static void encodeValue(ByteArrayOutputStream out, Object value, FieldSpec declared, Declarations declarations) {
        FieldSpec spec = typed(declared);
        if (spec == null) {
            if (value == null) {
                out.write(NULL);
            } else if (value instanceof Boolean flag) {
                out.write(flag ? TRUE : FALSE);
            } else if (value instanceof Long || value instanceof Integer || value instanceof Short || value instanceof Byte) {
                out.write(INT);
                uvarint(out, zigzag(((Number) value).longValue()));
            } else if (value instanceof Double || value instanceof Float) {
                out.write(DOUBLE);
                out.writeBytes(ByteBuffer.allocate(8).putDouble(((Number) value).doubleValue()).array());
            } else if (value instanceof String text) {
                out.write(STRING);
                bytes(out, text);
            } else if (value instanceof List<?> list) {
                encodeArray(out, list, null, declarations);
            } else if (value instanceof Map<?, ?> map) {
                encodeMap(out, map, null, declarations);
            } else {
                throw new IllegalArgumentException("not a canonical value: " + value.getClass().getName());
            }
            return;
        }
        if (value == null) {
            out.write(NULL);
            return;
        }
        switch (spec.kind()) {
            case "timestamp" -> {
                if (!(value instanceof String text)) throw new IllegalArgumentException("not a canonical timestamp");
                out.write(TIMESTAMP);
                uvarint(out, zigzag(CanonicalRecord.timestampToMillis(text)));
            }
            case "enum" -> {
                if (!(value instanceof String text)) throw new IllegalArgumentException("not a canonical enum value");
                encodeEnum(out, text, spec, declarations);
            }
            case "array" -> {
                if (!(value instanceof List<?> list)) throw new IllegalArgumentException("not a canonical array");
                encodeArray(out, list, spec.items(), declarations);
            }
            case "record" -> {
                if (!(value instanceof Map<?, ?> map)) throw new IllegalArgumentException("not a canonical record");
                encodeMap(out, map, CanonicalRecord.recordFor(spec, declarations), declarations);
            }
            default -> throw new IllegalArgumentException("undeclared field kind '" + spec.kind() + "'");
        }
    }

    // ---------------------------------------------------------------- decoding

    /** A bounds-checked cursor over one CE1 byte string. */
    private static final class Reader {
        private final byte[] data;
        private int position;

        Reader(byte[] data) {
            this.data = data;
        }

        int remaining() {
            return data.length - position;
        }

        int readByte() {
            if (position >= data.length) throw refuse(TRUNCATED);
            return data[position++] & 0xFF;
        }

        byte[] take(long count) {
            if (count > remaining()) throw refuse(TRUNCATED);
            byte[] result = new byte[(int) count];
            System.arraycopy(data, position, result, 0, (int) count);
            position += (int) count;
            return result;
        }

        long readVarint() {
            long value = 0;
            for (int index = 0; index < 8; index++) {
                int current = readByte();
                value |= ((long) (current & 0x7F)) << (7 * index);
                if ((current & 0x80) == 0) {
                    if (index > 0 && current == 0x00) throw refuse(VARINT_NON_CANONICAL);
                    return value;
                }
            }
            throw refuse(VARINT_LIMIT_EXCEEDED);
        }
    }

    private static void checkLength(Reader reader, long length) {
        if (length > CanonicalRecord.MAX_SAFE_INTEGER) throw refuse(VARINT_OUT_OF_RANGE);
        if (length > reader.remaining()) throw refuse(TRUNCATED);
    }

    private static String readString(Reader reader) {
        long length = reader.readVarint();
        checkLength(reader, length);
        byte[] raw = reader.take(length);
        CharsetDecoder decoder = StandardCharsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT);
        try {
            return decoder.decode(ByteBuffer.wrap(raw)).toString();
        } catch (CharacterCodingException error) {
            throw refuse(UTF8_INVALID, String.valueOf(error.getMessage()));
        }
    }

    private static long readInt(Reader reader) {
        long value = unzigzag(reader.readVarint());
        if (Math.abs(value) > CanonicalRecord.MAX_SAFE_INTEGER) throw refuse(INTEGER_OUT_OF_RANGE);
        return value;
    }

    private static double readDouble(Reader reader) {
        double value = ByteBuffer.wrap(reader.take(8)).getDouble();
        if (!Double.isFinite(value)) throw refuse(DOUBLE_NOT_FINITE);
        if (value == 0.0) throw refuse(DOUBLE_NON_CANONICAL);
        if (Math.rint(value) == value) {
            if (Math.abs(value) <= CanonicalRecord.MAX_SAFE_INTEGER) throw refuse(DOUBLE_NON_CANONICAL);
            if (Math.abs(value) < CanonicalRecord.INTEGRAL_DOUBLE_BAND_TOP) throw refuse(INTEGER_OUT_OF_RANGE);
        }
        return value;
    }

    private static String readTimestamp(Reader reader) {
        long millis = unzigzag(reader.readVarint());
        if (millis < CanonicalRecord.EPOCH_MILLIS_MIN || millis > CanonicalRecord.EPOCH_MILLIS_MAX) {
            throw refuse(TIMESTAMP_OUT_OF_RANGE);
        }
        return CanonicalRecord.timestampFromMillis(millis);
    }

    private static String readEnum(Reader reader, Dictionary dictionary) {
        long id = reader.readVarint();
        if (id > CanonicalRecord.MAX_SAFE_INTEGER) throw refuse(VARINT_OUT_OF_RANGE);
        EnumEntry entry = dictionary.byId(id);
        if (entry == null) throw refuse(ENUM_ID_UNRESOLVED, Long.toString(id));
        if ("deprecated".equals(entry.status())) {
            if (entry.canonicalValue() == null) {
                throw new IllegalStateException("dictionary entry is deprecated without canonicalValue");
            }
            return entry.canonicalValue();
        }
        return entry.value();
    }

    private static String readUnknownEnum(Reader reader, Dictionary dictionary) {
        String value = readString(reader);
        if (dictionary.byValue(value) != null) throw refuse(ENUM_NON_CANONICAL, value);
        return value;
    }

    private static List<Object> readArray(Reader reader, FieldSpec items, int depth, Declarations declarations) {
        long count = reader.readVarint();
        checkLength(reader, count);
        List<Object> result = new ArrayList<>((int) count);
        for (long index = 0; index < count; index++) result.add(decodeValue(reader, items, depth + 1, declarations));
        return result;
    }

    private static Map<String, Object> readMap(Reader reader, RecordSpec record, int depth, Declarations declarations) {
        long count = reader.readVarint();
        checkLength(reader, count);
        Map<String, Object> result = new LinkedHashMap<>();
        String previous = null;
        for (long index = 0; index < count; index++) {
            String name = readString(reader);
            if (previous != null && name.compareTo(previous) <= 0) throw refuse(MAP_KEY_ORDER_REJECTED, name);
            previous = name;
            FieldSpec spec = record == null ? null : record.fields().get(name);
            result.put(name, decodeValue(reader, spec, depth + 1, declarations));
        }
        return result;
    }

    private static Object decodeValue(Reader reader, FieldSpec declared, int depth, Declarations declarations) {
        FieldSpec spec = typed(declared);
        int tag = reader.readByte();
        if (!KNOWN_TAGS.contains(tag)) throw refuse(TAG_UNSUPPORTED, String.format("0x%02x", tag));
        if (!admittedTags(spec).contains(tag)) throw refuse(TAG_TYPE_REJECTED, String.format("0x%02x", tag));
        switch (tag) {
            case NULL:
                return null;
            case FALSE:
                return Boolean.FALSE;
            case TRUE:
                return Boolean.TRUE;
            case INT:
                return readInt(reader);
            case DOUBLE:
                return readDouble(reader);
            case STRING:
                return readString(reader);
            case ENUM:
                return readEnum(reader, CanonicalRecord.dictionaryFor(spec, declarations));
            case UNKNOWN_ENUM:
                return readUnknownEnum(reader, CanonicalRecord.dictionaryFor(spec, declarations));
            case TIMESTAMP:
                return readTimestamp(reader);
            default:
                break;
        }
        if (depth > CanonicalRecord.MAX_DEPTH) throw refuse(DEPTH_LIMIT_EXCEEDED);
        if (tag == ARRAY) return readArray(reader, spec == null ? null : spec.items(), depth, declarations);
        RecordSpec record = spec == null ? null : CanonicalRecord.recordFor(spec, declarations);
        return readMap(reader, record, depth, declarations);
    }

    /** L2/L5/L6: decode one CE1 byte string under its declared types. */
    public static Object decode(byte[] data, String recordType, Declarations declarations) {
        Reader reader = new Reader(data);
        Object value = decodeValue(reader, CanonicalRecord.rootFieldSpec(recordType, declarations), 1, declarations);
        if (reader.remaining() > 0) throw refuse(TRAILING_BYTES_REJECTED);
        return value;
    }

    public static Object decode(byte[] data) {
        return decode(data, "any", null);
    }
}
