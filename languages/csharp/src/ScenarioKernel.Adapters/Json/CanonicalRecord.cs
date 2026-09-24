using System.Globalization;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace ScenarioKernel.Adapters.Json;

/// <summary>
/// A declared refusal while reading, normalizing or encoding a canonical
/// semantic record or a CE1 value. Every code is one of the codes declared
/// by conformance/corpus/kernel/canonical-encoding.v1.json.
/// </summary>
public sealed class CanonicalEncodingError : Exception
{
    public CanonicalEncodingError(string code, string detail = "")
        : base(detail.Length == 0 ? code : code + ": " + detail)
    {
        Code = code;
        Detail = detail;
    }

    public string Code { get; }

    public string Detail { get; }
}

/// <summary>One canonical semantic value: null, boolean, integer, double, string, array or object.</summary>
public abstract class CanonicalValue
{
    protected CanonicalValue()
    {
    }
}

/// <summary>The null value. Present is distinct from absent (REC3).</summary>
public sealed class NullValue : CanonicalValue
{
    public static readonly NullValue Instance = new();

    private NullValue()
    {
    }
}

/// <summary>A boolean value.</summary>
public sealed class BoolValue : CanonicalValue
{
    public BoolValue(bool value) => Value = value;

    public bool Value { get; }
}

/// <summary>An integer-class value: exact within +/-(2^53-1) (NUM4).</summary>
public sealed class IntegerValue : CanonicalValue
{
    public IntegerValue(long value) => Value = value;

    public long Value { get; }
}

/// <summary>A double-class value: a finite IEEE-754 binary64 (NUM6).</summary>
public sealed class DoubleValue : CanonicalValue
{
    public DoubleValue(double value) => Value = value;

    public double Value { get; }
}

/// <summary>A string or member name: a sequence of Unicode scalar values (STR1).</summary>
public sealed class StringValue : CanonicalValue
{
    public StringValue(string value) => Value = value ?? throw new ArgumentNullException(nameof(value));

    public string Value { get; }
}

/// <summary>An array; order is data (KEY2).</summary>
public sealed class ArrayValue : CanonicalValue
{
    public ArrayValue(IReadOnlyList<CanonicalValue> items) =>
        Items = items ?? throw new ArgumentNullException(nameof(items));

    public IReadOnlyList<CanonicalValue> Items { get; }
}

/// <summary>An object; members are written in UTF-16 code-unit order (KEY1).</summary>
public sealed class ObjectValue : CanonicalValue
{
    public ObjectValue(IReadOnlyDictionary<string, CanonicalValue> members) =>
        Members = members ?? throw new ArgumentNullException(nameof(members));

    public IReadOnlyDictionary<string, CanonicalValue> Members { get; }
}

/// <summary>One declared enum dictionary entry (ENUM1).</summary>
public sealed class CanonicalDictionaryEntry
{
    public CanonicalDictionaryEntry(long id, string value, string status, string? canonicalValue = null)
    {
        Id = id;
        Value = value ?? throw new ArgumentNullException(nameof(value));
        Status = status ?? throw new ArgumentNullException(nameof(status));
        CanonicalValue = canonicalValue;
    }

    public long Id { get; }

    public string Value { get; }

    /// <summary>Either "current" or "deprecated".</summary>
    public string Status { get; }

    /// <summary>The current value a deprecated entry forwards to; null for current entries.</summary>
    public string? CanonicalValue { get; }
}

/// <summary>A declared enum dictionary with id and value lookups (ENUM1, ENUM5).</summary>
public sealed class CanonicalDictionary
{
    private readonly Dictionary<long, CanonicalDictionaryEntry> _byId = new();
    private readonly Dictionary<string, CanonicalDictionaryEntry> _byValue = new(StringComparer.Ordinal);

    public CanonicalDictionary(IEnumerable<CanonicalDictionaryEntry> entries)
    {
        ArgumentNullException.ThrowIfNull(entries);
        foreach (var entry in entries)
        {
            _byId[entry.Id] = entry;
            _byValue[entry.Value] = entry;
        }
    }

    /// <summary>ENUM2: a current value is kept; a deprecated value forwards to its canonical value.</summary>
    public string NormalizeValue(string value)
    {
        ArgumentNullException.ThrowIfNull(value);
        if (_byValue.TryGetValue(value, out var entry) && entry.Status == "deprecated")
        {
            if (entry.CanonicalValue is null)
                throw new InvalidOperationException($"dictionary entry '{value}' is deprecated without canonicalValue");
            return entry.CanonicalValue;
        }

        return value;
    }

    public CanonicalDictionaryEntry? TryGetById(long id) =>
        _byId.TryGetValue(id, out var entry) ? entry : null;

    public bool TryGetByValue(string value, out CanonicalDictionaryEntry entry) =>
        _byValue.TryGetValue(value, out entry!);

    public bool DeclaresValue(string value) => _byValue.ContainsKey(value);

    /// <summary>The current id a deprecated entry forwards to (ENUM3/L5).</summary>
    public long CanonicalIdFor(CanonicalDictionaryEntry entry)
    {
        ArgumentNullException.ThrowIfNull(entry);
        if (entry.Status == "current") return entry.Id;
        if (entry.CanonicalValue is null || !_byValue.TryGetValue(entry.CanonicalValue, out var canonical))
            throw new InvalidOperationException($"dictionary entry '{entry.Value}' has no declared canonical value");
        return canonical.Id;
    }
}

/// <summary>One declared field type (TYP1): any, timestamp, enum, array or record.</summary>
public sealed class CanonicalFieldSpec
{
    public CanonicalFieldSpec(
        string kind,
        string? dictionaryName = null,
        string? recordTypeName = null,
        CanonicalFieldSpec? items = null)
    {
        Kind = kind ?? throw new ArgumentNullException(nameof(kind));
        DictionaryName = dictionaryName;
        RecordTypeName = recordTypeName;
        Items = items;
    }

    public string Kind { get; }

    public string? DictionaryName { get; }

    public string? RecordTypeName { get; }

    public CanonicalFieldSpec? Items { get; }

    internal static CanonicalFieldSpec FromJson(JsonObject declaration)
    {
        string kind = declaration["type"]!.GetValue<string>();
        return kind switch
        {
            "array" => new CanonicalFieldSpec("array", items: FromJson(declaration["items"]!.AsObject())),
            "enum" => new CanonicalFieldSpec("enum", dictionaryName: declaration["dictionary"]!.GetValue<string>()),
            "record" => new CanonicalFieldSpec("record", recordTypeName: declaration["recordType"]!.GetValue<string>()),
            _ => new CanonicalFieldSpec(kind),
        };
    }
}

/// <summary>One declared record type: its fields by name (TYP1).</summary>
public sealed class CanonicalRecordSpec
{
    public CanonicalRecordSpec(IReadOnlyDictionary<string, CanonicalFieldSpec> fields) =>
        Fields = fields ?? throw new ArgumentNullException(nameof(fields));

    public IReadOnlyDictionary<string, CanonicalFieldSpec> Fields { get; }
}

/// <summary>The corpus's test-local record types and dictionaries (TYP3).</summary>
public sealed class CanonicalDeclarations
{
    public CanonicalDeclarations(
        IReadOnlyDictionary<string, CanonicalRecordSpec> recordTypes,
        IReadOnlyDictionary<string, CanonicalDictionary> dictionaries)
    {
        RecordTypes = recordTypes ?? throw new ArgumentNullException(nameof(recordTypes));
        Dictionaries = dictionaries ?? throw new ArgumentNullException(nameof(dictionaries));
    }

    public IReadOnlyDictionary<string, CanonicalRecordSpec> RecordTypes { get; }

    public IReadOnlyDictionary<string, CanonicalDictionary> Dictionaries { get; }

    /// <summary>Reads the declaration shape of the conformance corpus.</summary>
    public static CanonicalDeclarations FromJson(JsonObject recordTypes, JsonObject dictionaries)
    {
        ArgumentNullException.ThrowIfNull(recordTypes);
        ArgumentNullException.ThrowIfNull(dictionaries);

        var parsedDictionaries = new Dictionary<string, CanonicalDictionary>(StringComparer.Ordinal);
        foreach (var (name, node) in dictionaries)
        {
            var entries = new List<CanonicalDictionaryEntry>();
            foreach (var entry in node!["entries"]!.AsArray())
            {
                entries.Add(new CanonicalDictionaryEntry(
                    entry!["id"]!.GetValue<long>(),
                    entry["value"]!.GetValue<string>(),
                    entry["status"]!.GetValue<string>(),
                    entry["canonicalValue"]?.GetValue<string>()));
            }

            parsedDictionaries[name] = new CanonicalDictionary(entries);
        }

        var parsedRecords = new Dictionary<string, CanonicalRecordSpec>(StringComparer.Ordinal);
        foreach (var (name, node) in recordTypes)
        {
            var fields = new Dictionary<string, CanonicalFieldSpec>(StringComparer.Ordinal);
            foreach (var (fieldName, fieldNode) in node!["fields"]!.AsObject())
                fields[fieldName] = CanonicalFieldSpec.FromJson(fieldNode!.AsObject());
            parsedRecords[name] = new CanonicalRecordSpec(fields);
        }

        return new CanonicalDeclarations(parsedRecords, parsedDictionaries);
    }
}

/// <summary>
/// The canonical semantic record: one strict reader and one custom
/// RFC 8785/JCS-conformant UTF-8 writer. The specification is
/// conformance/corpus/kernel/canonical-encoding.v1.json (RD, NUM, STR, KEY,
/// TS, ENUM, TYP, REC). The writer is custom because System.Text.Json
/// escapes astral characters, U+2028/U+2029, U+007F, C1 and private-use
/// characters even under UnsafeRelaxedJsonEscaping and keeps source number
/// text (DP1-a).
/// </summary>
public static class CanonicalRecord
{
    public const string Utf8Invalid = "CANONICAL_RECORD_UTF8_INVALID";
    public const string JsonMalformed = "CANONICAL_RECORD_JSON_MALFORMED";
    public const string LoneSurrogateRejected = "CANONICAL_RECORD_LONE_SURROGATE_REJECTED";
    public const string DuplicateKeyRejected = "CANONICAL_RECORD_DUPLICATE_KEY_REJECTED";
    public const string DepthLimitExceeded = "CANONICAL_RECORD_DEPTH_LIMIT_EXCEEDED";
    public const string NumberNotFinite = "CANONICAL_RECORD_NUMBER_NOT_FINITE";
    public const string IntegerOutOfRange = "CANONICAL_RECORD_INTEGER_OUT_OF_RANGE";
    public const string TimestampRejected = "CANONICAL_RECORD_TIMESTAMP_REJECTED";
    public const string EnumValueRejected = "CANONICAL_RECORD_ENUM_VALUE_REJECTED";
    public const string FieldTypeRejected = "CANONICAL_RECORD_FIELD_TYPE_REJECTED";

    public const int MaxDepth = 64;
    public const long MaxSafeInteger = 9007199254740991L;
    public const long EpochMillisecondsMin = -62135596800000L;
    public const long EpochMillisecondsMax = 253402300799999L;

    internal const double MaxSafeIntegerAsDouble = 9007199254740991d;
    internal const double IntegralBandTop = 1e21;

    private const string HexDigits = "0123456789abcdef";

    private static readonly UTF8Encoding StrictUtf8 = new(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true);

    private static readonly Regex TimestampPattern = new(
        @"\A([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.([0-9]{1,9}))?(?:Z|\+00:00)\z",
        RegexOptions.CultureInvariant);

    /// <summary>RD/NUM/TYP: read one record from raw bytes and normalize it under its declarations.</summary>
    public static CanonicalValue Read(byte[] input, string recordType = "any", CanonicalDeclarations? declarations = null)
    {
        ArgumentNullException.ThrowIfNull(input);
        string text = DecodeUtf8Strict(input, Utf8Invalid);
        var value = new Scanner(text).ParseDocument();
        return ApplyType(value, RootPosition(recordType, declarations), declarations);
    }

    /// <summary>G3: read one record from JSON text, encoded as UTF-8 with no byte-order mark added.</summary>
    public static CanonicalValue Read(string input, string recordType = "any", CanonicalDeclarations? declarations = null)
    {
        ArgumentNullException.ThrowIfNull(input);
        byte[] bytes;
        try
        {
            bytes = StrictUtf8.GetBytes(input);
        }
        catch (EncoderFallbackException exception)
        {
            throw new CanonicalEncodingError(Utf8Invalid, exception.Message);
        }

        return Read(bytes, recordType, declarations);
    }

    /// <summary>REC1: canonical UTF-8 text bytes of one typed value.</summary>
    public static byte[] Write(CanonicalValue value)
    {
        ArgumentNullException.ThrowIfNull(value);
        var builder = new StringBuilder();
        WriteValue(builder, value);
        return StrictUtf8.GetBytes(builder.ToString());
    }

    /// <summary>REC1: canonical UTF-8 text bytes of one record read from raw bytes.</summary>
    public static byte[] Normalize(byte[] input, string recordType = "any", CanonicalDeclarations? declarations = null) =>
        Write(Read(input, recordType, declarations));

    /// <summary>REC1: canonical UTF-8 text bytes of one record read from JSON text.</summary>
    public static byte[] Normalize(string input, string recordType = "any", CanonicalDeclarations? declarations = null) =>
        Write(Read(input, recordType, declarations));

    /// <summary>TS2/TS3: admit the declared forms, truncate to milliseconds, write Z.</summary>
    public static string NormalizeTimestamp(string value)
    {
        ArgumentNullException.ThrowIfNull(value);
        if (!TryParseTimestamp(value, out var parts))
            throw new CanonicalEncodingError(TimestampRejected, value);
        return FormatTimestamp(parts);
    }

    /// <summary>TS5: epoch milliseconds of one accepted timestamp.</summary>
    public static long TimestampToEpochMilliseconds(string value)
    {
        ArgumentNullException.ThrowIfNull(value);
        if (!TryParseTimestamp(value, out var parts))
            throw new CanonicalEncodingError(TimestampRejected, value);
        var moment = new DateTime(parts.Year, parts.Month, parts.Day, parts.Hour, parts.Minute, parts.Second, DateTimeKind.Utc);
        long ticks = moment.Ticks - DateTime.UnixEpoch.Ticks;
        return ticks / TimeSpan.TicksPerMillisecond + int.Parse(parts.Milliseconds, CultureInfo.InvariantCulture);
    }

    /// <summary>TS1/TS5: the canonical timestamp of one epoch-millisecond value.</summary>
    public static string EpochMillisecondsToTimestamp(long milliseconds)
    {
        var moment = DateTime.UnixEpoch.AddMilliseconds(milliseconds);
        return string.Create(
            CultureInfo.InvariantCulture,
            $"{moment.Year:D4}-{moment.Month:D2}-{moment.Day:D2}T{moment.Hour:D2}:{moment.Minute:D2}:{moment.Second:D2}.{moment.Millisecond:D3}Z");
    }

    /// <summary>The root position: "any" has no declaration, a record type is one (TYP1).</summary>
    public static CanonicalFieldSpec? RootPosition(string recordType, CanonicalDeclarations? declarations)
    {
        if (string.IsNullOrEmpty(recordType) || recordType == "any") return null;
        if (declarations is null || !declarations.RecordTypes.ContainsKey(recordType))
            throw new InvalidOperationException($"undeclared record type '{recordType}'");
        return new CanonicalFieldSpec("record", recordTypeName: recordType);
    }

    internal static CanonicalDictionary ResolveDictionary(CanonicalFieldSpec spec, CanonicalDeclarations? declarations)
    {
        if (spec.DictionaryName is null || declarations is null ||
            !declarations.Dictionaries.TryGetValue(spec.DictionaryName, out var dictionary))
            throw new InvalidOperationException($"enum position without declared dictionary '{spec.DictionaryName}'");
        return dictionary;
    }

    internal static CanonicalRecordSpec ResolveRecord(CanonicalFieldSpec spec, CanonicalDeclarations? declarations)
    {
        if (spec.RecordTypeName is null || declarations is null ||
            !declarations.RecordTypes.TryGetValue(spec.RecordTypeName, out var record))
            throw new InvalidOperationException($"record position without declared record type '{spec.RecordTypeName}'");
        return record;
    }

    internal static string DecodeUtf8Strict(ReadOnlySpan<byte> bytes, string code)
    {
        try
        {
            return StrictUtf8.GetString(bytes);
        }
        catch (DecoderFallbackException exception)
        {
            throw new CanonicalEncodingError(code, exception.Message);
        }
    }

    internal static byte[] EncodeUtf8Strict(string value)
    {
        try
        {
            return StrictUtf8.GetBytes(value);
        }
        catch (EncoderFallbackException exception)
        {
            throw new CanonicalEncodingError(Utf8Invalid, exception.Message);
        }
    }

    private static CanonicalValue ApplyType(CanonicalValue value, CanonicalFieldSpec? position, CanonicalDeclarations? declarations)
    {
        if (position is null || position.Kind == "any") return value;
        if (value is NullValue) return value;

        switch (position.Kind)
        {
            case "timestamp":
                if (value is not StringValue timestamp)
                    throw new CanonicalEncodingError(TimestampRejected);
                return new StringValue(NormalizeTimestamp(timestamp.Value));
            case "enum":
                if (value is not StringValue enumValue)
                    throw new CanonicalEncodingError(EnumValueRejected);
                return new StringValue(ResolveDictionary(position, declarations).NormalizeValue(enumValue.Value));
            case "array":
                if (value is not ArrayValue array)
                    throw new CanonicalEncodingError(FieldTypeRejected);
                var items = new List<CanonicalValue>(array.Items.Count);
                foreach (var item in array.Items)
                    items.Add(ApplyType(item, position.Items, declarations));
                return new ArrayValue(items);
            case "record":
                if (value is not ObjectValue record)
                    throw new CanonicalEncodingError(FieldTypeRejected);
                var spec = ResolveRecord(position, declarations);
                var members = new Dictionary<string, CanonicalValue>(StringComparer.Ordinal);
                foreach (var (name, member) in record.Members)
                    members[name] = ApplyType(member, spec.Fields.TryGetValue(name, out var field) ? field : null, declarations);
                return new ObjectValue(members);
            default:
                throw new InvalidOperationException($"undeclared field kind '{position.Kind}'");
        }
    }

    private static void WriteValue(StringBuilder builder, CanonicalValue value)
    {
        switch (value)
        {
            case NullValue:
                builder.Append("null");
                break;
            case BoolValue boolean:
                builder.Append(boolean.Value ? "true" : "false");
                break;
            case IntegerValue integer:
                builder.Append(integer.Value.ToString(CultureInfo.InvariantCulture));
                break;
            case DoubleValue number:
                WriteDouble(builder, number.Value);
                break;
            case StringValue text:
                WriteString(builder, text.Value);
                break;
            case ArrayValue array:
                builder.Append('[');
                for (var index = 0; index < array.Items.Count; index++)
                {
                    if (index > 0) builder.Append(',');
                    WriteValue(builder, array.Items[index]);
                }

                builder.Append(']');
                break;
            case ObjectValue record:
                builder.Append('{');
                var names = new List<string>(record.Members.Keys);
                names.Sort(StringComparer.Ordinal);
                for (var index = 0; index < names.Count; index++)
                {
                    if (index > 0) builder.Append(',');
                    WriteString(builder, names[index]);
                    builder.Append(':');
                    WriteValue(builder, record.Members[names[index]]);
                }

                builder.Append('}');
                break;
            default:
                throw new InvalidOperationException($"not a canonical value: {value.GetType().Name}");
        }
    }

    /// <summary>NUM7: the ECMAScript Number::toString layout of a finite double.</summary>
    private static void WriteDouble(StringBuilder builder, double value)
    {
        if (double.IsNaN(value) || double.IsInfinity(value))
            throw new CanonicalEncodingError(NumberNotFinite);
        if (value == 0.0)
        {
            builder.Append('0');
            return;
        }

        bool negative = value < 0;
        string text = Math.Abs(value).ToString("R", CultureInfo.InvariantCulture);
        int exponentIndex = text.IndexOfAny(['E', 'e']);
        string mantissa = exponentIndex < 0 ? text : text[..exponentIndex];
        int exponent = exponentIndex < 0 ? 0 : int.Parse(text[(exponentIndex + 1)..], CultureInfo.InvariantCulture);

        string integerPart;
        string fractionPart;
        int pointIndex = mantissa.IndexOf('.');
        if (pointIndex < 0)
        {
            integerPart = mantissa;
            fractionPart = string.Empty;
        }
        else
        {
            integerPart = mantissa[..pointIndex];
            fractionPart = mantissa[(pointIndex + 1)..];
        }

        string digits;
        int point;
        if (integerPart != "0")
        {
            digits = (integerPart + fractionPart).TrimEnd('0');
            point = integerPart.Length + exponent;
        }
        else
        {
            string significant = fractionPart.TrimStart('0');
            digits = significant.TrimEnd('0');
            point = -(fractionPart.Length - significant.Length);
        }

        if (digits.Length == 0)
        {
            builder.Append('0');
            return;
        }

        if (negative) builder.Append('-');
        int count = digits.Length;
        if (count <= point && point <= 21)
        {
            builder.Append(digits);
            builder.Append('0', point - count);
        }
        else if (0 < point && point <= 21)
        {
            builder.Append(digits, 0, point);
            builder.Append('.');
            builder.Append(digits, point, count - point);
        }
        else if (-6 < point && point <= 0)
        {
            builder.Append("0.");
            builder.Append('0', -point);
            builder.Append(digits);
        }
        else
        {
            int magnitude = Math.Abs(point - 1);
            builder.Append(digits[0]);
            if (count > 1)
            {
                builder.Append('.');
                builder.Append(digits, 1, count - 1);
            }

            builder.Append('e');
            builder.Append(point - 1 >= 0 ? '+' : '-');
            builder.Append(magnitude.ToString(CultureInfo.InvariantCulture));
        }
    }

    /// <summary>STR2: escape exactly the RFC 8785 set, write everything else raw.</summary>
    private static void WriteString(StringBuilder builder, string value)
    {
        builder.Append('"');
        for (var index = 0; index < value.Length; index++)
        {
            char character = value[index];
            switch (character)
            {
                case '"':
                    builder.Append("\\\"");
                    continue;
                case '\\':
                    builder.Append("\\\\");
                    continue;
                case '\b':
                    builder.Append("\\b");
                    continue;
                case '\t':
                    builder.Append("\\t");
                    continue;
                case '\n':
                    builder.Append("\\n");
                    continue;
                case '\f':
                    builder.Append("\\f");
                    continue;
                case '\r':
                    builder.Append("\\r");
                    continue;
            }

            if (character < ' ')
            {
                builder.Append("\\u00");
                builder.Append(HexDigits[character >> 4]);
                builder.Append(HexDigits[character & 0xF]);
                continue;
            }

            if (char.IsHighSurrogate(character))
            {
                if (index + 1 >= value.Length || !char.IsLowSurrogate(value[index + 1]))
                    throw new CanonicalEncodingError(LoneSurrogateRejected);
                builder.Append(character);
                builder.Append(value[++index]);
                continue;
            }

            if (char.IsLowSurrogate(character))
                throw new CanonicalEncodingError(LoneSurrogateRejected);
            builder.Append(character);
        }

        builder.Append('"');
    }

    private static bool TryParseTimestamp(string value, out TimestampParts parts)
    {
        parts = default;
        var match = TimestampPattern.Match(value);
        if (!match.Success) return false;

        int year = int.Parse(match.Groups[1].Value, CultureInfo.InvariantCulture);
        int month = int.Parse(match.Groups[2].Value, CultureInfo.InvariantCulture);
        int day = int.Parse(match.Groups[3].Value, CultureInfo.InvariantCulture);
        int hour = int.Parse(match.Groups[4].Value, CultureInfo.InvariantCulture);
        int minute = int.Parse(match.Groups[5].Value, CultureInfo.InvariantCulture);
        int second = int.Parse(match.Groups[6].Value, CultureInfo.InvariantCulture);
        if (year is < 1 or > 9999 || month is < 1 or > 12) return false;
        if (day < 1 || day > DateTime.DaysInMonth(year, month)) return false;
        if (hour > 23 || minute > 59 || second > 59) return false;

        string fraction = match.Groups[7].Success ? match.Groups[7].Value : string.Empty;
        string milliseconds = (fraction + "000")[..3];
        parts = new TimestampParts(year, month, day, hour, minute, second, milliseconds);
        return true;
    }

    private static string FormatTimestamp(TimestampParts parts) => string.Create(
        CultureInfo.InvariantCulture,
        $"{parts.Year:D4}-{parts.Month:D2}-{parts.Day:D2}T{parts.Hour:D2}:{parts.Minute:D2}:{parts.Second:D2}.{parts.Milliseconds}Z");

    private static CanonicalEncodingError Error(string code, string detail = "") => new(code, detail);

    private static CanonicalEncodingError Malformed(string detail) => new(JsonMalformed, detail);

    private readonly struct TimestampParts
    {
        public TimestampParts(int year, int month, int day, int hour, int minute, int second, string milliseconds)
        {
            Year = year;
            Month = month;
            Day = day;
            Hour = hour;
            Minute = minute;
            Second = second;
            Milliseconds = milliseconds;
        }

        public int Year { get; }

        public int Month { get; }

        public int Day { get; }

        public int Hour { get; }

        public int Minute { get; }

        public int Second { get; }

        public string Milliseconds { get; }
    }

    private sealed class Scanner
    {
        private readonly string _text;
        private int _index;

        public Scanner(string text) => _text = text;

        public CanonicalValue ParseDocument()
        {
            SkipWhitespace();
            if (End) throw Malformed("empty input");
            var value = ParseValue(1);
            SkipWhitespace();
            if (!End) throw Malformed("trailing content");
            return value;
        }

        private bool End => _index >= _text.Length;

        private char Peek() => _index < _text.Length ? _text[_index] : '\0';

        private void SkipWhitespace()
        {
            while (!End)
            {
                char character = _text[_index];
                if (character is ' ' or '\t' or '\n' or '\r') _index++;
                else break;
            }
        }

        private CanonicalValue ParseValue(int depth)
        {
            SkipWhitespace();
            if (End) throw Malformed("unexpected end of input");
            char character = _text[_index];
            if (character == '{') return ParseObject(depth);
            if (character == '[') return ParseArray(depth);
            if (character == '"') return new StringValue(ParseString());
            if (character == 't')
            {
                ExpectLiteral("true");
                return new BoolValue(true);
            }

            if (character == 'f')
            {
                ExpectLiteral("false");
                return new BoolValue(false);
            }

            if (character == 'n')
            {
                ExpectLiteral("null");
                return NullValue.Instance;
            }

            if (character == '-' || IsDigit(character)) return NumberFromToken(ParseNumberToken());
            throw Malformed($"unexpected character at index {_index}");
        }

        private void ExpectLiteral(string literal)
        {
            if (_text.Length - _index < literal.Length || string.CompareOrdinal(_text, _index, literal, 0, literal.Length) != 0)
                throw Malformed($"expected {literal}");
            _index += literal.Length;
        }

        private string ParseNumberToken()
        {
            int start = _index;
            if (Peek() == '-') _index++;
            if (Peek() == '0')
            {
                _index++;
            }
            else if (IsDigit(Peek()))
            {
                while (IsDigit(Peek())) _index++;
            }
            else
            {
                throw Malformed("number integer part");
            }

            if (Peek() == '.')
            {
                _index++;
                if (!IsDigit(Peek())) throw Malformed("number fraction");
                while (IsDigit(Peek())) _index++;
            }

            if (Peek() is 'e' or 'E')
            {
                _index++;
                if (Peek() is '+' or '-') _index++;
                if (!IsDigit(Peek())) throw Malformed("number exponent");
                while (IsDigit(Peek())) _index++;
            }

            return _text[start.._index];
        }

        private CanonicalValue ParseArray(int depth)
        {
            if (depth > MaxDepth) throw Error(DepthLimitExceeded);
            _index++;
            var items = new List<CanonicalValue>();
            SkipWhitespace();
            if (Peek() == ']')
            {
                _index++;
                return new ArrayValue(items);
            }

            while (true)
            {
                items.Add(ParseValue(depth + 1));
                SkipWhitespace();
                char character = Peek();
                if (character == ',')
                {
                    _index++;
                    continue;
                }

                if (character == ']')
                {
                    _index++;
                    return new ArrayValue(items);
                }

                throw Malformed("unterminated array");
            }
        }

        private CanonicalValue ParseObject(int depth)
        {
            if (depth > MaxDepth) throw Error(DepthLimitExceeded);
            _index++;
            var members = new Dictionary<string, CanonicalValue>(StringComparer.Ordinal);
            SkipWhitespace();
            if (Peek() == '}')
            {
                _index++;
                return new ObjectValue(members);
            }

            while (true)
            {
                SkipWhitespace();
                if (Peek() != '"') throw Malformed("member name must be a string");
                string name = ParseString();
                if (members.ContainsKey(name)) throw Error(DuplicateKeyRejected, name);
                SkipWhitespace();
                if (Peek() != ':') throw Malformed("missing member colon");
                _index++;
                members[name] = ParseValue(depth + 1);
                SkipWhitespace();
                char character = Peek();
                if (character == ',')
                {
                    _index++;
                    continue;
                }

                if (character == '}')
                {
                    _index++;
                    return new ObjectValue(members);
                }

                throw Malformed("unterminated object");
            }
        }

        private string ParseString()
        {
            _index++;
            var builder = new StringBuilder();
            while (true)
            {
                if (End) throw Malformed("unterminated string");
                char character = _text[_index];
                if (character == '"')
                {
                    _index++;
                    return builder.ToString();
                }

                if (character == '\\')
                {
                    AppendEscape(builder);
                    continue;
                }

                if (character < ' ') throw Malformed("raw control character in string");
                builder.Append(character);
                _index++;
            }
        }

        private void AppendEscape(StringBuilder builder)
        {
            _index++;
            if (End) throw Malformed("unterminated escape");
            char escape = _text[_index];
            switch (escape)
            {
                case '"':
                case '\\':
                case '/':
                    builder.Append(escape);
                    _index++;
                    return;
                case 'b':
                    builder.Append('\b');
                    _index++;
                    return;
                case 'f':
                    builder.Append('\f');
                    _index++;
                    return;
                case 'n':
                    builder.Append('\n');
                    _index++;
                    return;
                case 'r':
                    builder.Append('\r');
                    _index++;
                    return;
                case 't':
                    builder.Append('\t');
                    _index++;
                    return;
                case 'u':
                    break;
                default:
                    throw Malformed("invalid escape");
            }

            _index++;
            int unit = ReadHex4();
            if (unit is >= 0xD800 and <= 0xDBFF)
            {
                if (_index + 1 >= _text.Length || _text[_index] != '\\' || _text[_index + 1] != 'u')
                    throw Error(LoneSurrogateRejected, "high surrogate not followed by a low surrogate escape");
                _index += 2;
                int low = ReadHex4();
                if (low is < 0xDC00 or > 0xDFFF)
                    throw Error(LoneSurrogateRejected, "high surrogate not followed by a low surrogate escape");
                builder.Append(char.ConvertFromUtf32(0x10000 + ((unit - 0xD800) << 10) + (low - 0xDC00)));
                return;
            }

            if (unit is >= 0xDC00 and <= 0xDFFF)
                throw Error(LoneSurrogateRejected, "lone low surrogate escape");
            builder.Append((char)unit);
        }

        private int ReadHex4()
        {
            int value = 0;
            for (var offset = 0; offset < 4; offset++)
            {
                if (_index + offset >= _text.Length) throw Malformed("truncated unicode escape");
                int digit = HexValue(_text[_index + offset]);
                if (digit < 0) throw Malformed("invalid unicode escape");
                value = (value << 4) | digit;
            }

            _index += 4;
            return value;
        }

        private static bool IsDigit(char character) => character is >= '0' and <= '9';

        private static int HexValue(char character) => character switch
        {
            >= '0' and <= '9' => character - '0',
            >= 'a' and <= 'f' => character - 'a' + 10,
            >= 'A' and <= 'F' => character - 'A' + 10,
            _ => -1,
        };
    }

    /// <summary>NUM1/NUM2/NUM4/NUM5/NUM6: one token to its value class.</summary>
    private static CanonicalValue NumberFromToken(string token)
    {
        double value;
        try
        {
            value = double.Parse(token, NumberStyles.Float, CultureInfo.InvariantCulture);
        }
        catch (OverflowException)
        {
            throw new CanonicalEncodingError(NumberNotFinite, token);
        }

        if (double.IsNaN(value) || double.IsInfinity(value))
            throw new CanonicalEncodingError(NumberNotFinite, token);
        if (value == 0.0) return new IntegerValue(0);
        if (Math.Floor(value) == value)
        {
            if (Math.Abs(value) <= MaxSafeIntegerAsDouble) return new IntegerValue((long)value);
            if (Math.Abs(value) < IntegralBandTop) throw new CanonicalEncodingError(IntegerOutOfRange, token);
        }

        return new DoubleValue(value);
    }
}
