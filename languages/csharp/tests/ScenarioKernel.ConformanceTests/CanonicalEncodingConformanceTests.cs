using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Json;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The canonical semantic record and CE1 conformance vector
/// (conformance/corpus/kernel/canonical-encoding.v1.json) is the
/// specification for <see cref="CanonicalRecord"/> and <see cref="Ce1"/>.
/// Every declared vector runs through the real reader, the custom JCS writer
/// and the CE1 codec. Expected canonical text is compared as the declared
/// UTF-8 bytes (plus the declared byteLength and sha256), expected CE1 values
/// as the declared exact bytes; no expectation is derived by re-running the
/// writer over its own output. Refusals assert the exact declared code.
/// </summary>
public sealed class CanonicalEncodingConformanceTests
{
    private const string CorpusRelativePath = "conformance/corpus/kernel/canonical-encoding.v1.json";

    private static readonly UTF8Encoding StrictUtf8 = new(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true);

    private static readonly Lazy<JsonObject> Corpus = new(() =>
    {
        var path = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            CorpusRelativePath.Replace('/', Path.DirectorySeparatorChar));
        return JsonNode.Parse(File.ReadAllText(path))!.AsObject();
    });

    private static readonly Lazy<CanonicalDeclarations> Declarations = new(() =>
        CanonicalDeclarations.FromJson(
            Corpus.Value["recordTypes"]!.AsObject(),
            Corpus.Value["dictionaries"]!.AsObject()));

    public static TheoryData<string> VectorIds()
    {
        var ids = new TheoryData<string>();
        foreach (var vector in Corpus.Value["vectors"]!.AsArray())
            ids.Add(vector!["vectorId"]!.GetValue<string>());
        return ids;
    }

    [Theory]
    [MemberData(nameof(VectorIds))]
    public void Vector_resolves_the_declared_outcome(string vectorId)
    {
        var vector = Corpus.Value["vectors"]!.AsArray()
            .First(item => item!["vectorId"]!.GetValue<string>() == vectorId)!.AsObject();
        switch (vector["family"]!.GetValue<string>())
        {
            case "normalize":
                AssertNormalizeVector(vector);
                break;
            case "roundtrip":
                AssertRoundtripVector(vector);
                break;
            case "decode":
                AssertDecodeVector(vector);
                break;
            case "refuse":
                AssertRefuseVector(vector);
                break;
            default:
                throw new InvalidOperationException($"unknown vector family {vector["family"]}");
        }
    }

    [Fact]
    public void Corpus_counts_match_the_declared_vectors()
    {
        var vectors = Corpus.Value["vectors"]!.AsArray();
        var counts = Corpus.Value["counts"]!.AsObject();
        Assert.Equal(counts["total"]!.GetValue<int>(), vectors.Count);

        var byFamily = vectors
            .GroupBy(vector => vector!["family"]!.GetValue<string>())
            .ToDictionary(group => group.Key, group => group.Count(), StringComparer.Ordinal);
        foreach (var (family, count) in counts["byFamily"]!.AsObject())
            Assert.Equal(count!.GetValue<int>(), byFamily[family]);

        var byCategory = vectors
            .GroupBy(vector => vector!["category"]!.GetValue<string>())
            .ToDictionary(group => group.Key, group => group.Count(), StringComparer.Ordinal);
        foreach (var (category, count) in counts["byCategory"]!.AsObject())
            Assert.Equal(count!.GetValue<int>(), byCategory[category]);
    }

    private static void AssertNormalizeVector(JsonObject vector)
    {
        string recordType = vector["recordType"]!.GetValue<string>();
        var expected = vector["expected"]!.AsObject();
        byte[] canonical = StrictUtf8.GetBytes(expected["canonical"]!.GetValue<string>());

        var value = ReadVectorInput(vector, recordType);
        byte[] produced = CanonicalRecord.Write(value);
        Assert.Equal(canonical, produced);
        Assert.Equal(expected["byteLength"]!.GetValue<int>(), produced.Length);
        Assert.Equal(
            expected["sha256"]!.GetValue<string>(),
            "sha256:" + Convert.ToHexString(SHA256.HashData(produced)).ToLowerInvariant());

        byte[] ce1 = Ce1.Encode(value, recordType, Declarations.Value);
        Assert.Equal(HexBytes(expected["ce1Hex"]!.GetValue<string>()), ce1);

        var decoded = Ce1.Decode(ce1, recordType, Declarations.Value);
        Assert.Equal(canonical, CanonicalRecord.Write(decoded));

        var reread = CanonicalRecord.Read(canonical, recordType, Declarations.Value);
        Assert.Equal(canonical, CanonicalRecord.Write(reread));
    }
    private static void AssertRoundtripVector(JsonObject vector)
    {
        string recordType = vector["recordType"]!.GetValue<string>();
        byte[] canonical = StrictUtf8.GetBytes(vector["canonical"]!.GetValue<string>());

        var value = CanonicalRecord.Read(canonical, recordType, Declarations.Value);
        Assert.Equal(canonical, CanonicalRecord.Write(value));

        byte[] ce1 = Ce1.Encode(value, recordType, Declarations.Value);
        Assert.Equal(HexBytes(vector["expected"]!["ce1Hex"]!.GetValue<string>()), ce1);

        var decoded = Ce1.Decode(ce1, recordType, Declarations.Value);
        Assert.Equal(canonical, CanonicalRecord.Write(decoded));
    }

    private static void AssertDecodeVector(JsonObject vector)
    {
        string recordType = vector["recordType"]!.GetValue<string>();
        byte[] ce1 = HexBytes(vector["ce1Hex"]!.GetValue<string>());
        var expected = vector["expected"]!.AsObject();
        if (expected.ContainsKey("failureCode"))
        {
            var refusal = Assert.Throws<CanonicalEncodingError>(() => Ce1.Decode(ce1, recordType, Declarations.Value));
            Assert.Equal(expected["failureCode"]!.GetValue<string>(), refusal.Code);
            return;
        }

        byte[] canonical = StrictUtf8.GetBytes(expected["canonical"]!.GetValue<string>());
        var decoded = Ce1.Decode(ce1, recordType, Declarations.Value);
        Assert.Equal(canonical, CanonicalRecord.Write(decoded));
        Assert.Equal(
            HexBytes(expected["reencodedHex"]!.GetValue<string>()),
            Ce1.Encode(decoded, recordType, Declarations.Value));
    }

    private static void AssertRefuseVector(JsonObject vector)
    {
        string recordType = vector["recordType"]!.GetValue<string>();
        string expectedCode = vector["expected"]!["failureCode"]!.GetValue<string>();
        if (vector["stage"]!.GetValue<string>() == "normalize")
        {
            var refusal = Assert.Throws<CanonicalEncodingError>(() =>
            {
                _ = ReadVectorInput(vector, recordType);
            });
            Assert.Equal(expectedCode, refusal.Code);
            return;
        }

        var decodeRefusal = Assert.Throws<CanonicalEncodingError>(() =>
            Ce1.Decode(HexBytes(vector["ce1Hex"]!.GetValue<string>()), recordType, Declarations.Value));
        Assert.Equal(expectedCode, decodeRefusal.Code);
    }

    private static CanonicalValue ReadVectorInput(JsonObject vector, string recordType)
    {
        if (vector.ContainsKey("inputHex"))
            return CanonicalRecord.Read(HexBytes(vector["inputHex"]!.GetValue<string>()), recordType, Declarations.Value);
        return CanonicalRecord.Read(vector["input"]!.GetValue<string>(), recordType, Declarations.Value);
    }

    private static byte[] HexBytes(string hex) => Convert.FromHexString(hex);
}
