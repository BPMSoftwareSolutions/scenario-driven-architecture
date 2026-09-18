using System.Diagnostics;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Consumer;

/// <summary>
/// C# embodiment of the declared OS environment credential port
/// (sda-os-environment-credential-port.v1). A reference resolves from the
/// process environment first, then the OS user and machine scopes; a host with
/// no resolved value fails closed with CREDENTIAL_NOT_AVAILABLE. This mirrors
/// the Node provider's resolution scopes and evidence shape.
/// </summary>
public static class OsEnvironmentCredentialProvider
{
    public const string PlatformCapabilityId = "sda-os-environment-credential-port.v1";

    private static readonly string[] RequiredFields =
    [
        "credentialReference", "invocationIdentity", "requestingCapabilityId", "endpointAuthorityDigest", "effectScope"
    ];

    public static JsonNode? Bind(JsonObject configuration, JsonNode? input, string rootExecutionId)
    {
        var payload = input is JsonObject carrier && carrier["contractId"]?.GetValue<string>() == "os-environment-credential-binding-request.v1"
            ? carrier["payload"] as JsonObject ?? carrier
            : input as JsonObject ?? new JsonObject();
        if (RequiredFields.Any(field => StringValue(payload, field) is not { Length: > 0 }))
            return Evidence(payload, rootExecutionId, "CREDENTIAL_NOT_AVAILABLE");
        var referenceName = StringValue(payload, "credentialReference")!;
        var authority = (configuration["credentialAuthorities"] as JsonArray)?
            .Select(item => item as JsonObject)
            .FirstOrDefault(item => string.Equals(StringValue(item, "referenceName"), referenceName, StringComparison.Ordinal));
        if (authority is null) return Evidence(payload, rootExecutionId, "UNAUTHORIZED_REFERENCE");
        if (!StringArray(authority["requestingCapabilityIds"]).Contains(StringValue(payload, "requestingCapabilityId")!, StringComparer.Ordinal)
            || !StringArray(authority["endpointAuthorityDigests"]).Contains(StringValue(payload, "endpointAuthorityDigest")!, StringComparer.Ordinal)
            || !StringArray(authority["effectScopes"]).Contains(StringValue(payload, "effectScope")!, StringComparer.Ordinal))
            return Evidence(payload, rootExecutionId, "IDENTITY_MISMATCH");
        var resolved = Resolve(referenceName);
        if (resolved is null || resolved.Value.Length == 0)
            return Evidence(payload, rootExecutionId, "CREDENTIAL_NOT_AVAILABLE");
        var evidence = Evidence(payload, rootExecutionId, "BOUND");
        evidence["opaqueBindingId"] = "opaque-os-credential-binding:" + Guid.NewGuid();
        evidence["resolutionScope"] = resolved.Scope;
        evidence["credentialInjectionRuleId"] = StringValue(authority["injectionRule"] as JsonObject, "id") ?? "none";
        return evidence;
    }

    private sealed record Resolved(string Value, string Scope);

    private static Resolved? Resolve(string referenceName)
    {
        var fromProcess = Environment.GetEnvironmentVariable(referenceName);
        if (fromProcess is not null) return new Resolved(fromProcess, "PROCESS_ENVIRONMENT");
        if (!OperatingSystem.IsWindows()) return null;
        return ReadRegistryScope(referenceName, @"HKCU\Environment")
            ?? ReadRegistryScope(referenceName, @"HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Environment");
    }

    private static Resolved? ReadRegistryScope(string referenceName, string hive)
    {
        try
        {
            using var process = Process.Start(new ProcessStartInfo
            {
                FileName = "reg.exe",
                ArgumentList = { "query", hive, "/v", referenceName },
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true
            });
            if (process is null) return null;
            var output = process.StandardOutput.ReadToEnd();
            if (!process.WaitForExit(10000)) { try { process.Kill(entireProcessTree: true); } catch { } return null; }
            foreach (var line in output.Split('\n'))
            {
                var match = System.Text.RegularExpressions.Regex.Match(line.TrimEnd('\r'),
                    @"^\s+\S+\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$");
                if (match.Success)
                {
                    var scope = hive.StartsWith("HKCU", StringComparison.Ordinal) ? "OS_USER_SCOPE" : "OS_MACHINE_SCOPE";
                    return new Resolved(match.Groups[1].Value, scope);
                }
            }
            return null;
        }
        catch
        {
            return null;
        }
    }

    private static JsonObject Evidence(JsonObject payload, string rootExecutionId, string disposition)
    {
        var lineage = new JsonArray();
        if (payload["effectLineage"] is JsonArray existing)
            foreach (var item in existing) lineage.Add(item?.DeepClone());
        lineage.Add(rootExecutionId);
        return new JsonObject
        {
            ["contractId"] = "os-environment-credential-binding-evidence.v1",
            ["disposition"] = disposition,
            ["opaqueBindingId"] = "none",
            ["referenceName"] = StringValue(payload, "credentialReference") ?? "unavailable",
            ["invocationIdentity"] = StringValue(payload, "invocationIdentity") ?? "unavailable",
            ["requestingCapabilityId"] = StringValue(payload, "requestingCapabilityId") ?? "unavailable",
            ["endpointAuthorityDigest"] = payload["endpointAuthorityDigest"]?.DeepClone(),
            ["resolutionScope"] = "NONE",
            ["credentialInjectionRuleId"] = "none",
            ["nonDisclosureVerified"] = true,
            ["effectLineage"] = lineage
        };
    }

    private static string? StringValue(JsonObject? source, string property) =>
        source?[property] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    private static string[] StringArray(JsonNode? node) => node is JsonArray array
        ? array.Select(item => item is JsonValue value && value.TryGetValue<string>(out var text) ? text : null)
            .Where(item => item is not null).Select(item => item!).ToArray()
        : Array.Empty<string>();
}
