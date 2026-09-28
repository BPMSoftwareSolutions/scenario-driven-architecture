using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// conformance/execution-patterns/vectors.v1.json declares the kernel's
/// execution semantics for the ten pattern types by example; node and python
/// already run it (execution-pattern-resolvers.conformance.test.mjs,
/// test_execution_pattern_vectors.py). Formal-verification readiness revision 2
/// (§5 disconnection 2, §6 item 2) records that the installed csharp kernel is
/// the one language with no pattern-vector conformance, so this class is the
/// csharp parity runner. Each vector executes through
/// <see cref="ExecutionPatternResolvers"/> with a vector-scripted context and
/// must reach the declared value/variant/disposition/routes (or the declared
/// refusal code) exactly. A mismatch is a declared finding for the loop, not a
/// test-local repair.
/// </summary>
public sealed class ExecutionPatternConformanceTests
{
    private const string CorpusRelativePath = "conformance/execution-patterns/vectors.v1.json";

    private const string EvidenceRelativePath =
        "artifacts/conformance/execution-patterns/csharp-execution-pattern-run.v1.json";

    private const string ResolverRelativePath =
        "languages/csharp/src/ScenarioKernel.Adapters/Graph/ExecutionPatternResolvers.cs";

    private const string CorpusType = "execution-pattern-vectors.v1";

    private static readonly string[] DeclaredDispositions = ["completed", "failed", "rejected", "cancelled"];

    private static readonly string[] DeclaredPatternTypes =
    [
        "broadcast", "cancellation", "decomposition", "failure", "for-each",
        "join", "recurrence", "return", "selection", "sequence"
    ];

    private static readonly Lazy<JsonObject> Corpus = new(() =>
    {
        var path = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            CorpusRelativePath.Replace('/', Path.DirectorySeparatorChar));
        return JsonNode.Parse(File.ReadAllText(path))!.AsObject();
    });

    private static readonly Lazy<string> CorpusDigest = new(() =>
    {
        var path = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            CorpusRelativePath.Replace('/', Path.DirectorySeparatorChar));
        return Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(path))).ToLowerInvariant();
    });

    private static JsonArray Vectors => Corpus.Value["vectors"]!.AsArray();

    public static TheoryData<string> VectorIds()
    {
        var ids = new TheoryData<string>();
        foreach (var vector in Vectors)
            ids.Add(vector!["vectorId"]!.GetValue<string>());
        return ids;
    }

    [Fact]
    public void Corpus_declares_twenty_three_vectors_across_all_pattern_types()
    {
        Assert.Equal(CorpusType, Corpus.Value["corpusType"]!.GetValue<string>());
        Assert.Equal(23, Vectors.Count);
        var patternTypes = Vectors
            .Select(vector => vector!["pattern"]!["patternType"]!.GetValue<string>())
            .Distinct(StringComparer.Ordinal)
            .OrderBy(patternType => patternType, StringComparer.Ordinal)
            .ToArray();
        Assert.Equal(DeclaredPatternTypes, patternTypes);
    }

    [Theory]
    [MemberData(nameof(VectorIds))]
    public async Task Vector_matches_the_declared_execution_semantics(string vectorId)
    {
        var vector = Vectors
            .First(item => item!["vectorId"]!.GetValue<string>() == vectorId)!
            .AsObject();
        var run = await ExecuteVectorAsync(vector);
        Assert.True(run.Proved, run.Divergence);
    }

    [Fact]
    public async Task Run_records_every_vector_outcome_as_evidence()
    {
        var records = new JsonArray();
        var counterexamples = new List<string>();
        foreach (var item in Vectors)
        {
            var run = await ExecuteVectorAsync(item!.AsObject());
            if (!run.Proved) counterexamples.Add(run.VectorId);
            records.Add(run.ToEvidence());
        }

        var evidence = new JsonObject
        {
            ["evidenceType"] = "execution-pattern-csharp-run.v1",
            ["corpusPath"] = CorpusRelativePath,
            ["corpusDigest"] = $"sha256:{CorpusDigest.Value}",
            ["kernelSourceRef"] = ResolverRelativePath,
            ["generatedAt"] = DateTime.UtcNow.ToString("o"),
            ["vectorCount"] = records.Count,
            ["provedCount"] = records.Count - counterexamples.Count,
            ["counterexampleVectorIds"] = new JsonArray(
                counterexamples.Select(id => (JsonNode)id!).ToArray()),
            ["vectors"] = records
        };

        var path = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            EvidenceRelativePath.Replace('/', Path.DirectorySeparatorChar));
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, evidence.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));

        Assert.Empty(counterexamples);
    }

    private static async Task<VectorRun> ExecuteVectorAsync(JsonObject vector)
    {
        var vectorId = vector["vectorId"]!.GetValue<string>();
        var patternNode = vector["pattern"]!.AsObject();
        var patternType = patternNode["patternType"]!.GetValue<string>();
        var expected = vector["expected"]!.AsObject();
        var context = new ScriptedPatternContext(vector);

        PatternOutcome? observed = null;
        string? refusal = null;
        try
        {
            observed = await ExecutionPatternResolvers.ExecuteAsync(
                ExecutionPatternJson.Read(patternNode),
                vector["input"],
                context.ToContext());
        }
        catch (InvalidOperationException error)
        {
            refusal = error.Message;
        }

        var observedNode = observed is null
            ? new JsonObject { ["refused"] = refusal! }
            : new JsonObject
            {
                ["value"] = observed.Value?.DeepClone(),
                ["variant"] = observed.Variant,
                ["disposition"] = observed.Disposition,
                ["routes"] = new JsonArray(
                    (observed.Routes ?? []).Select(route => (JsonNode)route!).ToArray())
            };

        var divergences = new List<string>();
        if (expected.ContainsKey("refused"))
        {
            var declaredRefusal = expected["refused"]!.GetValue<string>();
            if (refusal is null || !refusal.Contains(declaredRefusal, StringComparison.Ordinal))
                divergences.Add(
                    $"refusal expected '{declaredRefusal}', observed {observedNode.ToJsonString()}");
        }
        else if (refusal is not null)
        {
            divergences.Add($"expected the declared outcome, observed refusal '{refusal}'");
        }
        else
        {
            if (expected.ContainsKey("value") && !JsonNode.DeepEquals(expected["value"], observed!.Value))
                divergences.Add(
                    $"value expected {expected["value"]?.ToJsonString() ?? "null"}, " +
                    $"observed {observed.Value?.ToJsonString() ?? "null"}");
            if (expected.ContainsKey("variant") &&
                !string.Equals(expected["variant"]!.GetValue<string>(), observed!.Variant, StringComparison.Ordinal))
                divergences.Add(
                    $"variant expected '{expected["variant"]!.GetValue<string>()}', " +
                    $"observed '{observed.Variant ?? "null"}'");
            if (expected.ContainsKey("disposition") &&
                !string.Equals(expected["disposition"]!.GetValue<string>(), observed!.Disposition, StringComparison.Ordinal))
                divergences.Add(
                    $"disposition expected '{expected["disposition"]!.GetValue<string>()}', " +
                    $"observed '{observed.Disposition}'");
            if (expected["routes"] is JsonArray expectedRoutes)
            {
                var observedRoutes = observed!.Routes ?? [];
                var expectedText = expectedRoutes.Select(route => route!.GetValue<string>()).ToArray();
                if (!expectedText.SequenceEqual(observedRoutes, StringComparer.Ordinal))
                    divergences.Add(
                        $"routes expected {new JsonArray(expectedRoutes.Select(route => route!.DeepClone()).ToArray()).ToJsonString()}, " +
                        $"observed {new JsonArray(observedRoutes.Select(route => (JsonNode)route!).ToArray()).ToJsonString()}");
            }
        }

        return new VectorRun(
            vectorId,
            patternType,
            expected.DeepClone(),
            observedNode,
            context.Calls,
            divergences);
    }

    private sealed record VectorRun(
        string VectorId,
        string PatternType,
        JsonNode Expected,
        JsonNode Observed,
        IReadOnlyList<string> Calls,
        IReadOnlyList<string> Divergences)
    {
        public bool Proved => Divergences.Count == 0;

        public string Divergence => Proved
            ? string.Empty
            : $"{VectorId}: " + string.Join("; ", Divergences) +
              $" | expected {Expected.ToJsonString()} | observed {Observed.ToJsonString()}" +
              $" | steps {string.Join(" -> ", Calls)}";

        public JsonObject ToEvidence() => new()
        {
            ["vectorId"] = VectorId,
            ["patternType"] = PatternType,
            ["expected"] = Expected.DeepClone(),
            ["observed"] = Observed.DeepClone(),
            ["calls"] = new JsonArray(Calls.Select(call => (JsonNode)call!).ToArray()),
            ["disposition"] = Proved ? "PROVED" : "COUNTEREXAMPLE",
            ["divergence"] = Proved ? null : string.Join("; ", Divergences)
        };
    }

    private sealed class VectorHarnessException(string message) : Exception(message);

    private sealed class ScriptedPatternContext
    {
        private readonly string _vectorId;
        private readonly Dictionary<string, Queue<JsonObject>> _pending = new(StringComparer.Ordinal);
        private readonly bool _cancelled;

        public ScriptedPatternContext(JsonObject vector)
        {
            _vectorId = vector["vectorId"]!.GetValue<string>();
            if (vector["stepsByCell"] is JsonObject stepsByCell)
            {
                foreach (var entry in stepsByCell)
                {
                    var queue = new Queue<JsonObject>();
                    foreach (var step in entry.Value!.AsArray())
                        queue.Enqueue(step!.AsObject());
                    _pending[entry.Key] = queue;
                }
            }

            _cancelled = vector["input"] is JsonObject input &&
                input["cancelled"] is JsonValue flag &&
                flag.TryGetValue<bool>(out var cancelled) &&
                cancelled;
        }

        public List<string> Calls { get; } = [];

        public ExecutionPatternContext ToContext() => new(Step, StepMany, () => _cancelled);

        private ValueTask<PatternOutcome> Step(string cellId, JsonNode? input, string? iterationId = null) =>
            ValueTask.FromResult(StepCore(cellId));

        private ValueTask<IReadOnlyList<PatternOutcome>> StepMany(
            IReadOnlyList<string> cellIds,
            JsonNode? input)
        {
            var outcomes = new List<PatternOutcome>(cellIds.Count);
            foreach (var cellId in cellIds)
                outcomes.Add(StepCore(cellId));
            return ValueTask.FromResult<IReadOnlyList<PatternOutcome>>(outcomes);
        }

        private PatternOutcome StepCore(string cellId)
        {
            Calls.Add(cellId);
            if (!_pending.TryGetValue(cellId, out var queue) || queue.Count == 0)
                throw new VectorHarnessException($"VECTOR_UNDECLARED_STEP: '{_vectorId}' '{cellId}'.");
            var step = queue.Dequeue();
            var disposition = step["disposition"] is JsonValue dispositionValue &&
                dispositionValue.TryGetValue<string>(out var declaredDisposition)
                ? declaredDisposition
                : "completed";
            if (!DeclaredDispositions.Contains(disposition, StringComparer.Ordinal))
                throw new VectorHarnessException(
                    $"UNDECLARED_DISPOSITION: '{_vectorId}' '{cellId}' '{disposition}'.");
            var variant = step["variant"] is JsonValue variantValue &&
                variantValue.TryGetValue<string>(out var declaredVariant)
                ? declaredVariant
                : null;
            return new PatternOutcome(
                step["value"]?.DeepClone(),
                variant,
                disposition,
                Array.Empty<string>());
        }
    }
}
