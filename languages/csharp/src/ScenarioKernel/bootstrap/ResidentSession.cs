using System.Diagnostics;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// One resident session: it leases the work of one envelope at a time. The
/// kernel's own session is <see cref="DeclaredReadsSession"/>; a host's session
/// is served through <see cref="HostResidentSession"/>.
/// </summary>
public interface IResidentSession : IAsyncDisposable
{
    Task<ResidentEnvelopeLease> BeginEnvelopeAsync(CancellationToken cancellationToken);
}

/// <summary>The per-envelope surface the command carrier runs against.</summary>
public sealed class ResidentEnvelopeLease
{
    /// <summary>The envelope's declared reads; absent on a host session's lease, whose reads the host answers.</summary>
    public DeclaredReads? Reads { get; init; }
    /// <summary>The name a host session's provider gave this envelope's work (host-session port S2).</summary>
    public string? Handle { get; init; }
    public required double SetupMs { get; init; }

    /// <summary>The envelope's work is over.</summary>
    public required Func<CancellationToken, Task> CompleteAsync { get; init; }
}

/// <summary>
/// The kernel's resident session: each envelope begins its own declared reads
/// through the provider the host binds to the declared-read port, under the
/// generation that provider reports for it (D11), so a warm envelope reuses the
/// declarations an earlier one resolved. The kernel holds no connection,
/// transaction or identity of its own: with nothing bound, the first read
/// refuses DECLARED_READ_PORT_NOT_BOUND:&lt;readId&gt;.
/// </summary>
public sealed class DeclaredReadsSession(Func<DeclaredReadProvider?> resolve, DeclarationCache? declarations = null)
    : IResidentSession
{
    public DeclaredReadsSession(KernelBootConfiguration bootConfiguration, DeclarationCache? declarations = null)
        : this(() => DeclaredReadPort.Resolve(bootConfiguration), declarations)
    {
    }

    /// <summary>The estate's declared generation read.</summary>
    public const string ReuseGenerationReadId = "reuse-generation";

    /// <summary>The row member that reports the declaration generation, when the estate declares one.</summary>
    public const string DeclarationGenerationColumn = "declaration_generation";

    private readonly DeclarationCache cache = declarations ?? DeclarationCache.Process;

    public async Task<ResidentEnvelopeLease> BeginEnvelopeAsync(CancellationToken cancellationToken)
    {
        var started = Stopwatch.GetTimestamp();
        var provider = resolve();
        // The envelope's lifetime (D18) begins before the generation read that
        // keys the envelope, so that read is made within it; the resident loop
        // ends it with the envelope's work. An envelope that cannot begin ends it here.
        var lifetime = new DeliveryLifetime();
        var reads = new DeclaredReads(provider, lifetime: lifetime);
        try
        {
            reads.Declarations = cache.Begin(await GenerationAsync(provider, reads));
        }
        catch
        {
            await lifetime.EndAsync();
            throw;
        }
        return new ResidentEnvelopeLease
        {
            Reads = reads,
            SetupMs = (Stopwatch.GetTimestamp() - started) * 1000.0 / Stopwatch.Frequency,
            CompleteAsync = _ => Task.CompletedTask
        };
    }

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;

    /// <summary>
    /// The generation an envelope's declarations are keyed on: the declared
    /// reuse-generation read's declaration generation, joined with the pin the
    /// provider reports in the result's identity fields (D6). No bound provider,
    /// an undeclared read or a row without the declared column reports none, and
    /// the envelope resolves fresh; a row without its reuse key is a declaration
    /// defect and ends the process rather than reusing.
    /// </summary>
    private static async Task<JsonObject?> GenerationAsync(DeclaredReadProvider? provider, DeclaredReads reads)
    {
        if (provider is null) return null;
        JsonObject result;
        try
        {
            result = await reads.ReadAsync(ReuseGenerationReadId, null,
                new JsonObject { ["retainObjects"] = false, ["rowLimit"] = 1 });
        }
        catch (InvalidOperationException error) when (error.Message.StartsWith("DATA_ACCESS_READ_NOT_DECLARED:", StringComparison.Ordinal))
        {
            return null;
        }
        var row = ((result["recordsets"] as JsonArray)?[0] as JsonArray)?[0] as JsonObject;
        if (row?["reuse_key"] is null)
            throw new ResidentSessionFatal("DATA_ACCESS_REUSE_GENERATION_MALFORMED:" + ReuseGenerationReadId,
                "The declared " + ReuseGenerationReadId + " read returned no reuse_key.");
        return row[DeclarationGenerationColumn] is JsonNode generation
            ? new JsonObject
            {
                ["declarationGeneration"] = generation.DeepClone(),
                ["snapshotId"] = result["snapshotId"]?.DeepClone(),
                ["projectionDigest"] = result["projectionDigest"]?.DeepClone(),
                ["viewDefinitionDigest"] = result["viewDefinitionDigest"]?.DeepClone()
            }
            : null;
    }
}
