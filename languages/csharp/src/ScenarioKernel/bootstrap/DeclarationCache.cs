using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The resolver's declaration cache (docs/request-declaration-generation-cache.md).
/// A resident kernel resolves each declared selection once per declared
/// generation instead of once per envelope. The generation is what the
/// authority source reports for the envelope: the estate's declared
/// declaration generation joined with the envelope's snapshot pin. The cache
/// holds one generation at a time; a changed generation or pin drops every
/// entry before the envelope resolves anything. A source that reports no
/// generation (one-shot delivery, a fixture source, a reuse row without the
/// declared column) never caches. Memory only: no SQL, session, provider or
/// filesystem concept is known here.
/// </summary>
public sealed class DeclarationCache
{
    /// <summary>The process's cache, shared by the resident delivery's envelopes.</summary>
    public static DeclarationCache Process { get; } = new();

    private readonly object gate = new();
    private readonly Dictionary<string, object> entries = new(StringComparer.Ordinal);
    private string? generationKey;

    /// <summary>
    /// Begins one envelope under the generation its authority source reports.
    /// A null generation returns an envelope that reads every resolution.
    /// </summary>
    public DeclarationEnvelope Begin(JsonObject? generation)
    {
        if (generation is null) return DeclarationEnvelope.Uncached();
        var key = DeclarationEnvelope.Stable(generation);
        bool reused;
        lock (gate)
        {
            reused = string.Equals(key, generationKey, StringComparison.Ordinal);
            if (!reused)
            {
                entries.Clear();
                generationKey = key;
            }
        }
        return new DeclarationEnvelope(this, key, reused);
    }

    /// <summary>
    /// One envelope at the JSON boundary: begins it under the generation,
    /// resolves each declared <c>{entry, scope?}</c> in order (in the scoped view
    /// a scope names) through the host's reader, and answers the envelope's
    /// evidence and the values it served.
    /// </summary>
    public async Task<JsonObject> EnvelopeReceiptAsync(JsonObject? generation, JsonArray? resolutions, Func<JsonNode?, JsonNode?> read)
    {
        var declarations = Begin(generation);
        var values = new JsonArray();
        foreach (var resolution in resolutions ?? [])
        {
            var view = resolution?["scope"] is JsonValue scope && scope.TryGetValue<string>(out var name)
                ? declarations.Scoped(name)
                : declarations;
            var entry = resolution?["entry"]?.DeepClone();
            var value = await view.ResolveAsync<JsonNode>(
                entry!, () => Task.FromResult(read(entry?.DeepClone())!), node => node?.DeepClone()!);
            values.Add(value?.DeepClone());
        }
        return new JsonObject { ["evidence"] = declarations.ToJson(), ["values"] = values };
    }

    internal bool TryGet(string generation, string entryKey, out object? value)
    {
        lock (gate)
        {
            value = null;
            return string.Equals(generation, generationKey, StringComparison.Ordinal)
                && entries.TryGetValue(entryKey, out value);
        }
    }

    // An entry is stored only while its envelope's generation is still the
    // cache's generation, so a value read under one generation is never served
    // under another.
    internal void Store(string generation, string entryKey, object value)
    {
        lock (gate)
        {
            if (string.Equals(generation, generationKey, StringComparison.Ordinal)) entries[entryKey] = value;
        }
    }
}

/// <summary>
/// One envelope's view of the declaration cache and the evidence it reports
/// (<c>outcome.evidence.declarations</c>). <c>resolved</c> counts resolutions
/// through the authority and delivery readers; <c>reused</c> those served from
/// the cache; <c>read</c> those read from the authority source, which on a
/// held generation are the selections resolved for the first time under it.
/// </summary>
public sealed class DeclarationEnvelope
{
    private readonly DeclarationCache? cache;
    private readonly string? generation;
    private readonly bool? generationReused;
    private readonly string? scope;
    private readonly DeclarationEnvelope counts;
    private int resolved;
    private int reused;
    private int read;
    private long resolveTicks;

    internal DeclarationEnvelope(DeclarationCache? cache, string? generation, bool? generationReused)
    {
        this.cache = cache;
        this.generation = generation;
        this.generationReused = generationReused;
        counts = this;
    }

    private DeclarationEnvelope(DeclarationEnvelope envelope, string scope)
    {
        cache = envelope.cache;
        generation = envelope.generation;
        generationReused = envelope.generationReused;
        this.scope = (envelope.scope is null ? string.Empty : envelope.scope + "/") + scope;
        counts = envelope.counts;
    }

    public static DeclarationEnvelope Uncached() => new(null, null, null);

    /// <summary>
    /// This envelope's view for another source of the same declarations, such
    /// as the delivery's data access without the declared-read port: the same
    /// generation and pin, its own keys, so an answer from one source is never
    /// served for the other, and the same evidence counts.
    /// </summary>
    public DeclarationEnvelope Scoped(string scope) => new(this, scope);

    /// <summary>
    /// Resolves one declaration. A hit serves a copy, so a caller's change
    /// cannot reach the cache; a miss reads, stores a copy and returns the
    /// value it read.
    /// </summary>
    public async Task<T> ResolveAsync<T>(JsonNode entry, Func<Task<T>> readAsync, Func<T, T> copy) where T : class
    {
        var key = scope is null ? Stable(entry) : scope + ":" + Stable(entry);
        var started = Stopwatch.GetTimestamp();
        try
        {
            if (cache is not null && cache.TryGet(generation!, key, out var cached))
            {
                Interlocked.Increment(ref counts.reused);
                return copy((T)cached!);
            }
            Interlocked.Increment(ref counts.read);
            var value = await readAsync();
            cache?.Store(generation!, key, copy(value));
            return value;
        }
        finally
        {
            Interlocked.Increment(ref counts.resolved);
            Interlocked.Add(ref counts.resolveTicks, Stopwatch.GetTimestamp() - started);
        }
    }

    public JsonObject ToJson() => new()
    {
        ["generationDigest"] = generation is null
            ? null
            : "sha256:" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(generation))).ToLowerInvariant(),
        ["generationReused"] = generationReused,
        ["resolved"] = Volatile.Read(ref resolved),
        ["reused"] = Volatile.Read(ref reused),
        ["read"] = Volatile.Read(ref read),
        ["resolveMilliseconds"] = Interlocked.Read(ref resolveTicks) * 1000.0 / Stopwatch.Frequency
    };

    /// <summary>The cache key's canonical form: members sorted, so member order never splits an entry.</summary>
    internal static string Stable(JsonNode? value) => value switch
    {
        JsonObject source => "{" + string.Join(",", source
            .OrderBy(item => item.Key, StringComparer.Ordinal)
            .Select(item => JsonSerializer.Serialize(item.Key) + ":" + Stable(item.Value))) + "}",
        JsonArray array => "[" + string.Join(",", array.Select(Stable)) + "]",
        null => "null",
        _ => value.ToJsonString()
    };
}
