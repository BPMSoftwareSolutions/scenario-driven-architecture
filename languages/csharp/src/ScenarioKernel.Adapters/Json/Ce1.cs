using System.Buffers.Binary;

namespace ScenarioKernel.Adapters.Json;

/// <summary>
/// CE1: the minimal value codec that proves the canonical byte contract.
/// The specification is conformance/corpus/kernel/canonical-encoding.v1.json
/// (CE1-0..CE1-12, L1..L6). CE1 is explicitly not the wire: no preamble, no
/// dictionary digest, no graph reference, no frames. It carries one canonical
/// record in one byte string. The encoder is applied to an already canonical
/// value; the decoder is type-aware and fails closed on undeclared enum ids.
/// </summary>
public static class Ce1
{
    public const string Truncated = "CE1_TRUNCATED";
    public const string TrailingBytesRejected = "CE1_TRAILING_BYTES_REJECTED";
    public const string TagUnsupported = "CE1_TAG_UNSUPPORTED";
    public const string TagTypeRejected = "CE1_TAG_TYPE_REJECTED";
    public const string VarintNonCanonical = "CE1_VARINT_NON_CANONICAL";
    public const string VarintLimitExceeded = "CE1_VARINT_LIMIT_EXCEEDED";
    public const string VarintOutOfRange = "CE1_VARINT_OUT_OF_RANGE";
    public const string IntegerOutOfRange = "CE1_INTEGER_OUT_OF_RANGE";
    public const string DoubleNotFinite = "CE1_DOUBLE_NOT_FINITE";
    public const string DoubleNonCanonical = "CE1_DOUBLE_NON_CANONICAL";
    public const string Utf8Invalid = "CE1_UTF8_INVALID";
    public const string MapKeyOrderRejected = "CE1_MAP_KEY_ORDER_REJECTED";
    public const string EnumIdUnresolved = "CE1_ENUM_ID_UNRESOLVED";
    public const string EnumNonCanonical = "CE1_ENUM_NON_CANONICAL";
    public const string TimestampOutOfRange = "CE1_TIMESTAMP_OUT_OF_RANGE";
    public const string DepthLimitExceeded = "CE1_DEPTH_LIMIT_EXCEEDED";

    private const byte TagNull = 0x00;
    private const byte TagFalse = 0x01;
    private const byte TagTrue = 0x02;
    private const byte TagInt = 0x03;
    private const byte TagDouble = 0x04;
    private const byte TagString = 0x05;
    private const byte TagArray = 0x06;
    private const byte TagMap = 0x07;
    private const byte TagEnum = 0x50;
    private const byte TagUnknownEnum = 0x51;
    private const byte TagTimestamp = 0x60;

    private const ulong MaxUnsignedDomain = 9007199254740991UL;

    private static readonly bool[] SupportedTags = BuildSupportedTags();

    /// <summary>L1/L3: the CE1 byte string of one canonical record.</summary>
    public static byte[] Encode(CanonicalValue value, string recordType = "any", CanonicalDeclarations? declarations = null)
    {
        ArgumentNullException.ThrowIfNull(value);
        var output = new List<byte>(64);
        EncodeValue(output, value, CanonicalRecord.RootPosition(recordType, declarations), declarations);
        return output.ToArray();
    }

    /// <summary>L2/L5/L6: decode one CE1 byte string under its declared types.</summary>
    public static CanonicalValue Decode(byte[] data, string recordType = "any", CanonicalDeclarations? declarations = null)
    {
        ArgumentNullException.ThrowIfNull(data);
        var reader = new ByteReader(data);
        var value = DecodeValue(reader, CanonicalRecord.RootPosition(recordType, declarations), declarations, 1);
        if (reader.Remaining > 0) throw Error(TrailingBytesRejected);
        return value;
    }

    private static bool[] BuildSupportedTags()
    {
        var tags = new bool[256];
        tags[TagNull] = true;
        tags[TagFalse] = true;
        tags[TagTrue] = true;
        tags[TagInt] = true;
        tags[TagDouble] = true;
        tags[TagString] = true;
        tags[TagArray] = true;
        tags[TagMap] = true;
        tags[TagEnum] = true;
        tags[TagUnknownEnum] = true;
        tags[TagTimestamp] = true;
        return tags;
    }

    /// <summary>CE1-9: the tags each declared position admits; every position admits null.</summary>
    private static bool Admitted(CanonicalFieldSpec? position, byte tag)
    {
        if (tag == TagNull) return true;
        if (position is null || position.Kind == "any") return tag <= TagMap;
        return position.Kind switch
        {
            "timestamp" => tag == TagTimestamp,
            "enum" => tag is TagEnum or TagUnknownEnum,
            "array" => tag == TagArray,
            "record" => tag == TagMap,
            _ => false,
        };
    }

    private static void EncodeValue(
        List<byte> output,
        CanonicalValue value,
        CanonicalFieldSpec? position,
        CanonicalDeclarations? declarations)
    {
        if (value is NullValue)
        {
            output.Add(TagNull);
            return;
        }

        if (position is null || position.Kind == "any")
        {
            switch (value)
            {
                case BoolValue boolean:
                    output.Add(boolean.Value ? TagTrue : TagFalse);
                    return;
                case IntegerValue integer:
                    output.Add(TagInt);
                    WriteVarint(output, Zigzag(integer.Value));
                    return;
                case DoubleValue number:
                    output.Add(TagDouble);
                    WriteDoubleBytes(output, number.Value);
                    return;
                case StringValue text:
                    output.Add(TagString);
                    WriteStringPayload(output, text.Value);
                    return;
                case ArrayValue array:
                    WriteArray(output, array, null, declarations);
                    return;
                case ObjectValue record:
                    WriteMap(output, record, null, declarations);
                    return;
                default:
                    throw new InvalidOperationException($"not a canonical value: {value.GetType().Name}");
            }
        }

        switch (position.Kind)
        {
            case "timestamp":
                if (value is not StringValue timestamp)
                    throw new InvalidOperationException("a declared timestamp position must hold a canonical string");
                output.Add(TagTimestamp);
                WriteVarint(output, Zigzag(CanonicalRecord.TimestampToEpochMilliseconds(timestamp.Value)));
                return;
            case "enum":
                if (value is not StringValue enumValue)
                    throw new InvalidOperationException("a declared enum position must hold a canonical string");
                EncodeEnum(output, enumValue.Value, position, declarations);
                return;
            case "array":
                if (value is not ArrayValue typedArray)
                    throw new InvalidOperationException("a declared array position must hold a canonical array");
                WriteArray(output, typedArray, position.Items, declarations);
                return;
            case "record":
                if (value is not ObjectValue typedRecord)
                    throw new InvalidOperationException("a declared record position must hold a canonical object");
                WriteMap(output, typedRecord, CanonicalRecord.ResolveRecord(position, declarations), declarations);
                return;
            default:
                throw new InvalidOperationException($"undeclared field kind '{position.Kind}'");
        }
    }

    /// <summary>ENUM3: a current value is 0x50 + id; a deprecated value is its canonical id; no id is invented.</summary>
    private static void EncodeEnum(
        List<byte> output,
        string value,
        CanonicalFieldSpec position,
        CanonicalDeclarations? declarations)
    {
        var dictionary = CanonicalRecord.ResolveDictionary(position, declarations);
        if (dictionary.TryGetByValue(value, out var entry))
        {
            output.Add(TagEnum);
            WriteVarint(output, (ulong)dictionary.CanonicalIdFor(entry));
            return;
        }

        output.Add(TagUnknownEnum);
        WriteStringPayload(output, value);
    }

    private static void WriteArray(
        List<byte> output,
        ArrayValue value,
        CanonicalFieldSpec? items,
        CanonicalDeclarations? declarations)
    {
        output.Add(TagArray);
        WriteVarint(output, (ulong)value.Items.Count);
        foreach (var item in value.Items)
            EncodeValue(output, item, items, declarations);
    }

    private static void WriteMap(
        List<byte> output,
        ObjectValue value,
        CanonicalRecordSpec? record,
        CanonicalDeclarations? declarations)
    {
        output.Add(TagMap);
        WriteVarint(output, (ulong)value.Members.Count);
        var names = new List<string>(value.Members.Keys);
        names.Sort(StringComparer.Ordinal);
        foreach (var name in names)
        {
            WriteStringPayload(output, name);
            var member = record is not null && record.Fields.TryGetValue(name, out var field) ? field : null;
            EncodeValue(output, value.Members[name], member, declarations);
        }
    }

    private static void WriteStringPayload(List<byte> output, string value)
    {
        byte[] bytes = CanonicalRecord.EncodeUtf8Strict(value);
        WriteVarint(output, (ulong)bytes.Length);
        output.AddRange(bytes);
    }

    private static void WriteDoubleBytes(List<byte> output, double value)
    {
        Span<byte> bytes = stackalloc byte[8];
        BinaryPrimitives.WriteDoubleBigEndian(bytes, value);
        foreach (byte item in bytes) output.Add(item);
    }

    private static CanonicalValue DecodeValue(
        ByteReader reader,
        CanonicalFieldSpec? position,
        CanonicalDeclarations? declarations,
        int depth)
    {
        byte tag = reader.ReadByte();
        if (!SupportedTags[tag]) throw Error(TagUnsupported);
        if (!Admitted(position, tag)) throw Error(TagTypeRejected);

        switch (tag)
        {
            case TagNull:
                return NullValue.Instance;
            case TagFalse:
                return new BoolValue(false);
            case TagTrue:
                return new BoolValue(true);
            case TagInt:
                return DecodeInteger(reader);
            case TagDouble:
                return DecodeDouble(reader);
            case TagString:
                return new StringValue(ReadStringPayload(reader));
            case TagArray:
                if (depth > CanonicalRecord.MaxDepth) throw Error(DepthLimitExceeded);
                return DecodeArray(reader, position, declarations, depth);
            case TagMap:
                if (depth > CanonicalRecord.MaxDepth) throw Error(DepthLimitExceeded);
                return DecodeMap(reader, position, declarations, depth);
            case TagEnum:
                return new StringValue(DecodeEnumId(reader, position!, declarations));
            case TagUnknownEnum:
                return new StringValue(DecodeUnknownEnum(reader, position!, declarations));
            case TagTimestamp:
                return new StringValue(DecodeTimestamp(reader));
            default:
                throw Error(TagUnsupported);
        }
    }

    private static IntegerValue DecodeInteger(ByteReader reader)
    {
        long value = Unzigzag(ReadVarint(reader));
        if (Math.Abs(value) > CanonicalRecord.MaxSafeInteger) throw Error(IntegerOutOfRange);
        return new IntegerValue(value);
    }

    private static DoubleValue DecodeDouble(ByteReader reader)
    {
        double value = BinaryPrimitives.ReadDoubleBigEndian(reader.ReadBytes(8));
        if (double.IsNaN(value) || double.IsInfinity(value)) throw Error(DoubleNotFinite);
        if (value == 0.0) throw Error(DoubleNonCanonical);
        if (Math.Floor(value) == value)
        {
            if (Math.Abs(value) <= CanonicalRecord.MaxSafeIntegerAsDouble) throw Error(DoubleNonCanonical);
            if (Math.Abs(value) < CanonicalRecord.IntegralBandTop) throw Error(IntegerOutOfRange);
        }

        return new DoubleValue(value);
    }

    private static ArrayValue DecodeArray(
        ByteReader reader,
        CanonicalFieldSpec? position,
        CanonicalDeclarations? declarations,
        int depth)
    {
        ulong count = ReadUnsignedDomain(reader);
        if (count > (ulong)reader.Remaining) throw Error(Truncated);
        var items = new List<CanonicalValue>((int)count);
        var itemPosition = position?.Items;
        for (ulong index = 0; index < count; index++)
            items.Add(DecodeValue(reader, itemPosition, declarations, depth + 1));
        return new ArrayValue(items);
    }

    private static ObjectValue DecodeMap(
        ByteReader reader,
        CanonicalFieldSpec? position,
        CanonicalDeclarations? declarations,
        int depth)
    {
        ulong count = ReadUnsignedDomain(reader);
        if (count > (ulong)reader.Remaining) throw Error(Truncated);
        var record = position is null ? null : CanonicalRecord.ResolveRecord(position, declarations);
        var members = new Dictionary<string, CanonicalValue>(StringComparer.Ordinal);
        string? previous = null;
        for (ulong index = 0; index < count; index++)
        {
            string name = ReadStringPayload(reader);
            if (previous is not null && string.CompareOrdinal(previous, name) >= 0) throw Error(MapKeyOrderRejected, name);
            previous = name;
            var member = record is not null && record.Fields.TryGetValue(name, out var field) ? field : null;
            members[name] = DecodeValue(reader, member, declarations, depth + 1);
        }

        return new ObjectValue(members);
    }

    /// <summary>ENUM4: a declared id resolves (deprecated to its canonical value); an undeclared id fails closed.</summary>
    private static string DecodeEnumId(ByteReader reader, CanonicalFieldSpec position, CanonicalDeclarations? declarations)
    {
        long id = (long)ReadUnsignedDomain(reader);
        var dictionary = CanonicalRecord.ResolveDictionary(position, declarations);
        var entry = dictionary.TryGetById(id) ?? throw Error(EnumIdUnresolved);
        return entry.Status == "deprecated" ? entry.CanonicalValue! : entry.Value;
    }

    /// <summary>ENUM4: the unknown tag carrying a declared value is non-canonical.</summary>
    private static string DecodeUnknownEnum(ByteReader reader, CanonicalFieldSpec position, CanonicalDeclarations? declarations)
    {
        string value = ReadStringPayload(reader);
        if (CanonicalRecord.ResolveDictionary(position, declarations).DeclaresValue(value))
            throw Error(EnumNonCanonical, value);
        return value;
    }

    /// <summary>CE1-10: epoch milliseconds within TS5, written as the canonical timestamp.</summary>
    private static string DecodeTimestamp(ByteReader reader)
    {
        long milliseconds = Unzigzag(ReadVarint(reader));
        if (milliseconds < CanonicalRecord.EpochMillisecondsMin || milliseconds > CanonicalRecord.EpochMillisecondsMax)
            throw Error(TimestampOutOfRange);
        return CanonicalRecord.EpochMillisecondsToTimestamp(milliseconds);
    }

    private static string ReadStringPayload(ByteReader reader)
    {
        ulong length = ReadUnsignedDomain(reader);
        if (length > (ulong)reader.Remaining) throw Error(Truncated);
        return CanonicalRecord.DecodeUtf8Strict(reader.ReadBytes((int)length), Utf8Invalid);
    }

    /// <summary>CE1-2: minimal unsigned LEB128, at most 8 bytes, checked while it is read.</summary>
    private static ulong ReadVarint(ByteReader reader)
    {
        ulong value = 0;
        for (var group = 0; group < 8; group++)
        {
            byte current = reader.ReadByte();
            value |= (ulong)(current & 0x7F) << (7 * group);
            if ((current & 0x80) == 0)
            {
                if (group > 0 && current == 0x00) throw Error(VarintNonCanonical);
                return value;
            }
        }

        throw Error(VarintLimitExceeded);
    }

    /// <summary>CE1-8: an unsigned length, count or enum id above 2^53-1 is out of range.</summary>
    private static ulong ReadUnsignedDomain(ByteReader reader)
    {
        ulong value = ReadVarint(reader);
        if (value > MaxUnsignedDomain) throw Error(VarintOutOfRange);
        return value;
    }

    private static void WriteVarint(List<byte> output, ulong value)
    {
        do
        {
            byte group = (byte)(value & 0x7F);
            value >>= 7;
            if (value != 0) group |= 0x80;
            output.Add(group);
        }
        while (value != 0);
    }

    /// <summary>CE1-3: z = 2n for n >= 0 and z = -2n-1 for n &lt; 0.</summary>
    private static ulong Zigzag(long value) => value >= 0 ? (ulong)value << 1 : ((ulong)(-value) << 1) - 1;

    private static long Unzigzag(ulong value) => (value & 1) == 0 ? (long)(value >> 1) : -(long)((value + 1) >> 1);

    private static CanonicalEncodingError Error(string code, string detail = "") => new(code, detail);

    /// <summary>A bounds-checked cursor over one CE1 byte string.</summary>
    private sealed class ByteReader
    {
        private readonly byte[] _data;
        private int _position;

        public ByteReader(byte[] data) => _data = data;

        public int Remaining => _data.Length - _position;

        public byte ReadByte()
        {
            if (_position >= _data.Length) throw Error(Truncated);
            return _data[_position++];
        }

        public ReadOnlySpan<byte> ReadBytes(int count)
        {
            if (count > Remaining) throw Error(Truncated);
            var span = _data.AsSpan(_position, count);
            _position += count;
            return span;
        }
    }
}
