using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// One delivery's declared reads: every read goes through the provider the host
/// binds to the declared-read port, under the delivery's declaration envelope
/// (D11), with the identity of every capability authority assembled from them in
/// read order (D10). The kernel holds no session, source or connection of its
/// own; a read with nothing bound refuses DECLARED_READ_PORT_NOT_BOUND:&lt;readId&gt;
/// (D17).
/// </summary>
public sealed class DeclaredReads
{
    private readonly DeclaredReadProvider? provider;

    public DeclaredReads(
        DeclaredReadProvider? provider, DeclarationEnvelope? declarations = null, DeliveryLifetime? lifetime = null)
    {
        this.provider = provider;
        this.declarations = declarations ?? DeclarationEnvelope.Uncached();
        Lifetime = lifetime ?? new DeliveryLifetime();
    }

    /// <summary>
    /// The lifetime of the delivery these reads serve (D18), begun with them;
    /// the port provider's context carries it as deliveryLifetime.
    /// </summary>
    public DeliveryLifetime Lifetime { get; }

    /// <summary>
    /// Ends the delivery these reads serve, after its last read and whatever
    /// its disposition: its lifetime's releases run (D18).
    /// </summary>
    public ValueTask EndDeliveryAsync() => Lifetime.EndAsync();

    /// <summary>
    /// The identity of every capability authority assembled through these
    /// reads, in read order (D10); a delivery reports the ones it read.
    /// </summary>
    public List<JsonObject> AssembledAuthorities { get; } = [];

    /// <summary>The envelope's view of the resolver's declaration cache (D11).</summary>
    public DeclarationEnvelope Declarations
    {
        get => declarations;
        set
        {
            declarations = value;
            if (unbound is not null) unbound.Declarations = value.Scoped("built-in");
        }
    }

    private DeclarationEnvelope declarations;
    private DeclaredReads? unbound;

    /// <summary>
    /// These reads with nothing bound: the reads a provider's own carrier makes
    /// (D9, D13), which refuse DECLARED_READ_PORT_NOT_BOUND:&lt;readId&gt; and never
    /// reach the port. Its declarations are this delivery's envelope under the
    /// built-in scope, and its lifetime is this delivery's (D18).
    /// </summary>
    internal DeclaredReads Unbound => unbound ??= new DeclaredReads(null, Declarations.Scoped("built-in"), Lifetime);

    /// <summary>One declared read through the bound provider (D2-D4, D17).</summary>
    public async Task<JsonObject> ReadAsync(string readId, JsonNode? input, JsonObject? options = null)
    {
        using var timing = CommandTimeline.Begin("declared-read:" + readId);
        if (provider is null) throw new InvalidOperationException("DECLARED_READ_PORT_NOT_BOUND:" + readId);
        return await provider.ReadAsync(readId, input, options, this);
    }

    /// <summary>The bytes of a retained document a declared read answers, as base64 text or a base64 member.</summary>
    public static byte[] ContentBytes(JsonNode? value)
    {
        if (value is JsonValue scalar && scalar.TryGetValue<string>(out var text))
            return Convert.FromBase64String(text);
        if (value is JsonObject record && record["base64"] is JsonValue base64 && base64.TryGetValue<string>(out var encoded))
            return Convert.FromBase64String(encoded);
        throw new InvalidOperationException("DECLARED_READ_CONTENT_UNREADABLE");
    }
}
