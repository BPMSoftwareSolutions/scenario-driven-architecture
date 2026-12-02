package scenario.kernel.adapters;

import java.io.IOException;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.BiConsumer;

/** Dependency-free canonical JSON mechanics for Java consumers. */
public final class JsonDocuments {
    private JsonDocuments() {}

    // Keep the integer value model (Long) even for -0. Only this token needs its own
    // boxed identity: ordinary boxed zero is shared with parsed and computed values.
    @SuppressWarnings("removal")
    private static final Long NEGATIVE_ZERO = new Long(0);

    private static final class ParsedDecimal extends BigDecimal {
        private final String token;

        ParsedDecimal(String token) {
            super(token);
            this.token = token;
        }
    }

    public static Object read(Path path) throws IOException {
        return parse(Files.readString(path));
    }

    public static Object parse(String source) {
        Parser parser = new Parser(source);
        Object value = parser.value();
        parser.whitespace();
        if (!parser.atEnd()) throw parser.error("unexpected trailing content");
        return value;
    }

    public static String canonicalize(Object value) {
        StringBuilder output = new StringBuilder();
        write(value, output, true, JsonDocuments::writeString);
        return output.toString();
    }

    /** Compact JSON with object members in their own order. */
    public static String compact(Object value) {
        return compact(value, JsonDocuments::writeString);
    }

    /** Compact JSON with source number tokens and the consumer's string quoting for keys and values. */
    public static String compact(Object value, BiConsumer<String, StringBuilder> quote) {
        StringBuilder output = new StringBuilder();
        write(value, output, false, quote);
        return output.toString();
    }

    private static void write(Object value, StringBuilder output, boolean canonical, BiConsumer<String, StringBuilder> quote) {
        if (value == null) {
            output.append("null");
        } else if (value instanceof String text) {
            quote.accept(text, output);
        } else if (!canonical && value == NEGATIVE_ZERO) {
            output.append("-0");
        } else if (!canonical && value instanceof ParsedDecimal decimal) {
            output.append(decimal.token);
        } else if (value instanceof Boolean || value instanceof Byte || value instanceof Short
            || value instanceof Integer || value instanceof Long || value instanceof BigDecimal) {
            output.append(value);
        } else if (value instanceof Float number) {
            if (!Float.isFinite(number)) throw new IllegalArgumentException("JSON cannot represent non-finite numbers");
            output.append(BigDecimal.valueOf(number.doubleValue()).stripTrailingZeros().toPlainString());
        } else if (value instanceof Double number) {
            if (!Double.isFinite(number)) throw new IllegalArgumentException("JSON cannot represent non-finite numbers");
            output.append(BigDecimal.valueOf(number).stripTrailingZeros().toPlainString());
        } else if (value instanceof Map<?, ?> map) {
            output.append('{');
            List<Map.Entry<?, ?>> entries = new ArrayList<>(map.entrySet());
            if (canonical) entries.sort(Comparator.comparing(entry -> String.valueOf(entry.getKey())));
            for (int index = 0; index < entries.size(); index++) {
                if (index > 0) output.append(',');
                Map.Entry<?, ?> entry = entries.get(index);
                if (!(entry.getKey() instanceof String key)) {
                    throw new IllegalArgumentException("JSON object keys must be strings");
                }
                quote.accept(key, output);
                output.append(':');
                write(entry.getValue(), output, canonical, quote);
            }
            output.append('}');
        } else if (value instanceof Iterable<?> values) {
            output.append('[');
            boolean first = true;
            for (Object item : values) {
                if (!first) output.append(',');
                first = false;
                write(item, output, canonical, quote);
            }
            output.append(']');
        } else {
            throw new IllegalArgumentException("Unsupported canonical JSON value: " + value.getClass().getName());
        }
    }

    private static void writeString(String value, StringBuilder output) {
        output.append('"');
        for (int index = 0; index < value.length(); index++) {
            char character = value.charAt(index);
            switch (character) {
                case '"' -> output.append("\\\"");
                case '\\' -> output.append("\\\\");
                case '\b' -> output.append("\\b");
                case '\f' -> output.append("\\f");
                case '\n' -> output.append("\\n");
                case '\r' -> output.append("\\r");
                case '\t' -> output.append("\\t");
                default -> {
                    if (character < 0x20) output.append(String.format("\\u%04x", (int) character));
                    else output.append(character);
                }
            }
        }
        output.append('"');
    }

    private static final class Parser {
        private final String source;
        private int index;

        private Parser(String source) {
            this.source = source;
        }

        private Object value() {
            whitespace();
            if (atEnd()) throw error("expected JSON value");
            return switch (source.charAt(index)) {
                case '{' -> object();
                case '[' -> array();
                case '"' -> string();
                case 't' -> literal("true", Boolean.TRUE);
                case 'f' -> literal("false", Boolean.FALSE);
                case 'n' -> literal("null", null);
                default -> number();
            };
        }

        private Map<String, Object> object() {
            expect('{');
            Map<String, Object> result = new LinkedHashMap<>();
            whitespace();
            if (take('}')) return result;
            do {
                whitespace();
                if (atEnd() || source.charAt(index) != '"') throw error("expected object key");
                String key = string();
                whitespace();
                expect(':');
                result.put(key, value());
                whitespace();
            } while (take(','));
            expect('}');
            return result;
        }

        private List<Object> array() {
            expect('[');
            List<Object> result = new ArrayList<>();
            whitespace();
            if (take(']')) return result;
            do {
                result.add(value());
                whitespace();
            } while (take(','));
            expect(']');
            return result;
        }

        private String string() {
            expect('"');
            StringBuilder result = new StringBuilder();
            while (!atEnd()) {
                char character = source.charAt(index++);
                if (character == '"') return result.toString();
                if (character != '\\') {
                    if (character < 0x20) throw error("unescaped control character");
                    result.append(character);
                    continue;
                }
                if (atEnd()) throw error("unterminated escape");
                char escape = source.charAt(index++);
                switch (escape) {
                    case '"', '\\', '/' -> result.append(escape);
                    case 'b' -> result.append('\b');
                    case 'f' -> result.append('\f');
                    case 'n' -> result.append('\n');
                    case 'r' -> result.append('\r');
                    case 't' -> result.append('\t');
                    case 'u' -> result.append(unicode());
                    default -> throw error("invalid escape");
                }
            }
            throw error("unterminated string");
        }

        private char unicode() {
            if (index + 4 > source.length()) throw error("incomplete unicode escape");
            try {
                char value = (char) Integer.parseInt(source.substring(index, index + 4), 16);
                index += 4;
                return value;
            } catch (NumberFormatException error) {
                throw error("invalid unicode escape");
            }
        }

        private Object number() {
            int start = index;
            if (take('-') && atEnd()) throw error("incomplete number");
            if (take('0')) {
                // A single leading zero is complete; fraction/exponent may follow.
            } else {
                digits();
            }
            boolean decimal = false;
            if (take('.')) {
                decimal = true;
                digits();
            }
            if (take('e') || take('E')) {
                decimal = true;
                if (!take('+')) take('-');
                digits();
            }
            if (start == index) throw error("expected JSON value");
            String encoded = source.substring(start, index);
            if (decimal) return new ParsedDecimal(encoded);
            if (encoded.equals("-0")) return NEGATIVE_ZERO;
            try {
                return Long.parseLong(encoded);
            } catch (NumberFormatException overflow) {
                // An integer outside the long range stays exact text; admission
                // rejects it as unsafe only when a declared selection exposes it.
                return new BigDecimal(encoded);
            }
        }

        private void digits() {
            int start = index;
            while (!atEnd() && source.charAt(index) >= '0' && source.charAt(index) <= '9') index++;
            if (start == index) throw error("expected digit");
        }

        private Object literal(String encoded, Object value) {
            if (!source.startsWith(encoded, index)) throw error("invalid literal");
            index += encoded.length();
            return value;
        }

        private void whitespace() {
            while (!atEnd() && Character.isWhitespace(source.charAt(index))) index++;
        }

        private boolean take(char expected) {
            if (!atEnd() && source.charAt(index) == expected) {
                index++;
                return true;
            }
            return false;
        }

        private void expect(char expected) {
            if (!take(expected)) throw error("expected '" + expected + "'");
        }

        private boolean atEnd() {
            return index >= source.length();
        }

        private IllegalArgumentException error(String message) {
            return new IllegalArgumentException(message + " at JSON offset " + index);
        }
    }
}
