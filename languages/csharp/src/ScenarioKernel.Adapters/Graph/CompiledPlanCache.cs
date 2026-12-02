using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Graph;

/// <summary>
/// The process's compiled plans (rules P1-P5 of
/// kernel/semantic-authority/execution/compiled-plan-cache.semantic-authority.json).
/// A compiled plan is a function of the declared sources alone (U12), so a
/// resident kernel compiles each distinct declared source once and serves every
/// later compile of it from here. The key is the SHA-256 of the declared
/// sources; the plans held are bounded by a byte budget, least recently used
/// first out. Memory only: no declaration, session or provider is known here.
/// </summary>
public sealed class CompiledPlanCache
{
    /// <summary>The resident process's cache: 32 MiB of serialized plans.</summary>
    public static CompiledPlanCache Process { get; } = new(32L * 1024 * 1024);

    private sealed record Entry(string Key, JsonObject Compiled, string Digest, long Bytes);

    private readonly long budgetBytes;
    private readonly object gate = new();
    private readonly Dictionary<string, LinkedListNode<Entry>> entries = new(StringComparer.Ordinal);
    private readonly LinkedList<Entry> recency = new();
    private long heldBytes;

    public CompiledPlanCache(long budgetBytes) => this.budgetBytes = budgetBytes;

    public long Hits { get; private set; }

    public long Misses { get; private set; }

    public int Count { get { lock (gate) return entries.Count; } }

    public long HeldBytes { get { lock (gate) return heldBytes; } }

    /// <summary>The cache's account as a JSON value: plans held, hits, misses, bytes held.</summary>
    public JsonObject Statistics()
    {
        lock (gate)
            return new JsonObject { ["count"] = entries.Count, ["hits"] = Hits, ["misses"] = Misses, ["heldBytes"] = heldBytes };
    }

    /// <summary>
    /// The receipt of one compile of the input's declared sources through this
    /// cache: the served plan's canonical graph digest, the invocation input it
    /// carries, and the cache's account after the compile.
    /// </summary>
    public JsonObject CompileReceipt(JsonObject input)
    {
        var plan = SemanticExecutionGraphCompilationProvider.CompileThrough(this, input);
        var receipt = new JsonObject { ["canonicalGraphDigest"] = plan["canonicalGraphDigest"]!.DeepClone() };
        if (plan.TryGetPropertyValue("input", out var carried)) receipt["input"] = carried?.DeepClone();
        receipt["statistics"] = Statistics();
        return receipt;
    }

    public void Clear()
    {
        lock (gate)
        {
            entries.Clear();
            recency.Clear();
            heldBytes = 0;
            Hits = 0;
            Misses = 0;
        }
    }

    /// <summary>
    /// The compiler's output and canonical graph digest for these declared
    /// sources: the held plan when there is one, else <paramref name="compile"/>'s,
    /// which is held when it fits the budget. The caller owns what it receives.
    /// </summary>
    public (JsonObject Compiled, string Digest) Resolve(JsonObject sources, Func<(JsonObject Compiled, string Digest)> compile)
    {
        var key = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(sources.ToJsonString())));
        lock (gate)
        {
            if (entries.TryGetValue(key, out var held))
            {
                recency.Remove(held);
                recency.AddFirst(held);
                Hits++;
                return ((JsonObject)held.Value.Compiled.DeepClone(), held.Value.Digest);
            }
            Misses++;
        }
        var (compiled, digest) = compile();
        var bytes = Encoding.UTF8.GetByteCount(compiled.ToJsonString());
        if (bytes > budgetBytes) return (compiled, digest);
        var entry = new Entry(key, (JsonObject)compiled.DeepClone(), digest, bytes);
        lock (gate)
        {
            if (entries.ContainsKey(key)) return (compiled, digest);
            entries[key] = recency.AddFirst(entry);
            heldBytes += bytes;
            while (heldBytes > budgetBytes && recency.Last is { } oldest)
            {
                recency.RemoveLast();
                entries.Remove(oldest.Value.Key);
                heldBytes -= oldest.Value.Bytes;
            }
        }
        return (compiled, digest);
    }
}
