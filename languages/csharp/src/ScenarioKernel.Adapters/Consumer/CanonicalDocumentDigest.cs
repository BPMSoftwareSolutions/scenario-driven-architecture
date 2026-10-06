using System.Security.Cryptography;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Json;

namespace ScenarioKernel.Adapters.Consumer;

/// <summary>
/// The digest of one declared document under the declared canonical encoding:
/// the SHA-256 of the RFC 8785/JCS canonical UTF-8 bytes written by
/// <see cref="CanonicalRecord.Normalize(string, string, CanonicalDeclarations?)"/>,
/// in the port's <c>sha256:&lt;64 lowercase hex&gt;</c> form. The projected
/// capability invocation port verifies its application-reference digest and its
/// binding digest on this encoding, so one document has one digest on every host.
/// </summary>
public static class CanonicalDocumentDigest
{
    public static string Sha256(JsonNode document)
    {
        ArgumentNullException.ThrowIfNull(document);
        var canonical = CanonicalRecord.Normalize(document.ToJsonString());
        return $"sha256:{Convert.ToHexString(SHA256.HashData(canonical)).ToLowerInvariant()}";
    }
}
