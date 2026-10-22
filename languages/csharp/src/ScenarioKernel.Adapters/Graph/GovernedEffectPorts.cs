using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Graph;

/// <summary>
/// Per-execution governed effect context. Credential bindings are minted and
/// consumed within one graph execution; the reader, clock, identifier and
/// network boundary are injectable so the ports are testable without a real
/// environment or socket.
/// </summary>
public sealed class KernelCredentialStoreRealization
{
    public required string RealizationId { get; init; }

    public required Func<string?, JsonObject?> ReleaseKeyHandle { get; init; }
}

public sealed class GovernedEffectContext
{
    public Dictionary<string, CredentialBinding> CredentialBindings { get; } = new(StringComparer.Ordinal);

    public Func<string, string?> CredentialReader { get; init; } = Environment.GetEnvironmentVariable;

    public Func<DateTimeOffset> Now { get; init; } = () => DateTimeOffset.UtcNow;

    public Func<string> RandomId { get; init; } = () => Guid.NewGuid().ToString();

    public KernelCredentialStoreRealization? CredentialStoreRealization { get; set; }

    public JsonObject? SecretVaultKeyHandle { get; set; }

    /// <summary>
    /// The host's declared-to-resolved vault locator mapping. It rides the
    /// governed effect context so every vault entry point -- store, apply, boot
    /// and the external-binding callback -- resolves the same file and key.
    /// </summary>
    public IReadOnlyDictionary<string, string>? VaultLocatorBindings { get; set; }

    /// <summary>
    /// The declared credential vault's apply body, supplied by the boot's own
    /// native seam. A reference whose declared source is <c>vault</c> resolves
    /// here; absent the host body the reference fails closed, never falling
    /// back to the process environment.
    /// </summary>
    public Func<JsonObject, JsonNode?, JsonObject?>? ApplyVaultCredential { get; set; }

    /// <summary>
    /// The declared observation seam. A governed exchange publishes its
    /// redacted request and response shapes here as their own observation
    /// event, so the exchange shape never has to ride the admitted outcome
    /// evidence contract.
    /// </summary>
    public Action<JsonObject>? ObservationSink { get; set; }
}

public sealed record CredentialBinding(
    string Credential,
    string InvocationIdentity,
    string RequestingCapabilityId,
    string EndpointAuthorityDigest,
    string EffectScope,
    string CredentialInjectionRuleId,
    string HeaderName,
    long ExpiresAtMilliseconds);

/// <summary>
/// C# embodiment of the declared platform effect ports. The credential
/// reference binding mints a one-use opaque binding; the governed HTTPS
/// exchange consumes it exactly once. This mirrors the node port providers so
/// the scheduler-shaped effect seam can dispatch them without a new primitive.
/// </summary>
public static class GovernedEffectPorts
{
    public const string ExternalCredentialReferenceBindingPort = "sda-external-credential-reference-binding-port.v1";
    public const string GovernedHttpExchangePort = "sda-governed-http-exchange-port.v1";
    public const string GovernedFilesystemOutputPort = "sda-governed-filesystem-output-port.v1";

    private const int DefaultFilesystemOutputMaximumBytes = 8388608;

    private static readonly IReadOnlySet<string> Ports = new HashSet<string>(StringComparer.Ordinal)
    {
        ExternalCredentialReferenceBindingPort,
        GovernedHttpExchangePort,
        GovernedFilesystemOutputPort
    };

    private static readonly HttpClient Http = new(new SocketsHttpHandler
    {
        AllowAutoRedirect = false,
        ConnectCallback = ConnectFastestAsync
    })
    {
        Timeout = Timeout.InfiniteTimeSpan
    };

    // The declared exchange is one bounded HTTPS exchange: the governed client
    // must reach the endpoint as soon as any address the host resolves to
    // accepts, instead of serially waiting out each earlier address's platform
    // connect timeout (a dual-stack name whose first address is unreachable
    // otherwise delays the exchange by the full connect timeout). Every
    // resolved address is attempted; the first accepted connection is used and
    // the remaining attempts are cancelled. Address selection is not declared
    // meaning, so this stays a transport fact of the governed client alone.
    private static async ValueTask<Stream> ConnectFastestAsync(
        SocketsHttpConnectionContext context,
        CancellationToken cancellationToken)
    {
        var endpoint = context.DnsEndPoint;
        IPAddress[] addresses;
        if (IPAddress.TryParse(endpoint.Host, out var literal))
            addresses = new[] { literal };
        else
        {
            try { addresses = await Dns.GetHostAddressesAsync(endpoint.Host, cancellationToken).ConfigureAwait(false); }
            catch (Exception error) when (error is not OperationCanceledException)
            {
                throw new HttpRequestException($"HTTP_CONNECT_ADDRESS_MISSING: '{endpoint.Host}'", error);
            }
        }
        var candidates = addresses.Distinct().ToArray();
        if (candidates.Length == 0)
            throw new HttpRequestException($"HTTP_CONNECT_ADDRESS_MISSING: '{endpoint.Host}'");
        if (candidates.Length == 1)
            return await ConnectAddressAsync(candidates[0], endpoint.Port, cancellationToken).ConfigureAwait(false);
        using var race = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        var attempts = candidates
            .Select(address => ConnectAddressAsync(address, endpoint.Port, race.Token))
            .ToList();
        Exception? failure = null;
        while (attempts.Count > 0)
        {
            var finished = await Task.WhenAny(attempts).ConfigureAwait(false);
            attempts.Remove(finished);
            try
            {
                var stream = await finished.ConfigureAwait(false);
                race.Cancel();
                return stream;
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception error)
            {
                failure ??= error;
            }
        }
        throw new HttpRequestException($"HTTP_CONNECT_FAILED: '{endpoint.Host}:{endpoint.Port}'", failure);
    }

    private static async Task<Stream> ConnectAddressAsync(IPAddress address, int port, CancellationToken cancellationToken)
    {
        var socket = new Socket(address.AddressFamily, SocketType.Stream, ProtocolType.Tcp) { NoDelay = true };
        try
        {
            await socket.ConnectAsync(new IPEndPoint(address, port), cancellationToken).ConfigureAwait(false);
            return new NetworkStream(socket, ownsSocket: true);
        }
        catch
        {
            socket.Dispose();
            throw;
        }
    }

    public static bool IsEffectPort(string mechanicId) => Ports.Contains(mechanicId);

    public static async ValueTask<JsonNode?> DispatchAsync(
        string mechanicId,
        JsonObject configuration,
        JsonNode? input,
        GraphExecutionContext context,
        JsonObject? host,
        CancellationToken cancellationToken,
        GovernedEffectContext effectContext)
    {
        _ = host;
        switch (mechanicId)
        {
            case ExternalCredentialReferenceBindingPort:
                return BindExternalCredentialReference(configuration, input, context, effectContext);
            case GovernedHttpExchangePort:
                return await ObserveGovernedHttpExchange(configuration, input, context, effectContext, cancellationToken)
                    .ConfigureAwait(false);
            case GovernedFilesystemOutputPort:
                return ObserveGovernedFilesystemOutput(configuration, input);
            default:
                throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: '{mechanicId}'");
        }
    }

    public static JsonObject BindExternalCredentialReference(
        JsonObject configuration,
        JsonNode? input,
        GraphExecutionContext context,
        GovernedEffectContext effectContext)
    {
        var payload = UnwrapEffectPayload(input, "bind-external-credential-reference-input.v1");
        var required = new[]
        {
            "credentialReference", "invocationIdentity", "requestingCapabilityId", "endpointAuthorityDigest", "effectScope"
        };
        if (required.Any(field => string.IsNullOrEmpty(GetString(payload, field))))
            return CredentialBindingEvidence(payload, context, "CREDENTIAL_NOT_AVAILABLE", "required binding authority is absent");

        var referenceName = GetString(payload, "credentialReference")!;
        var authority = (configuration["credentialAuthorities"] as JsonArray)?
            .Select(item => item as JsonObject)
            .FirstOrDefault(item => string.Equals(GetString(item, "referenceName"), referenceName, StringComparison.Ordinal));
        if (authority is null)
            return CredentialBindingEvidence(payload, context, "UNAUTHORIZED_REFERENCE");

        if (!StringArray(authority["requestingCapabilityIds"]).Contains(GetString(payload, "requestingCapabilityId")!, StringComparer.Ordinal) ||
            !StringArray(authority["endpointAuthorityDigests"]).Contains(GetString(payload, "endpointAuthorityDigest")!, StringComparer.Ordinal) ||
            !StringArray(authority["effectScopes"]).Contains(GetString(payload, "effectScope")!, StringComparer.Ordinal))
            return CredentialBindingEvidence(payload, context, "IDENTITY_MISMATCH");

        var rule = authority["injectionRule"] as JsonObject;
        var source = GetString(authority, "source");
        if (source is not ("environment" or "vault") ||
            string.IsNullOrEmpty(GetString(rule, "id")) || string.IsNullOrEmpty(GetString(rule, "headerName")))
            return CredentialBindingEvidence(payload, context, "UNAUTHORIZED_REFERENCE");

        // The declared vault source resolves through the boot's own credential
        // vault realization; a host with no body or a sealed vault fails closed.
        if (source == "vault")
        {
            var storeLocator = GetString(authority, "storeLocator") ?? GetString(configuration, "storeLocator");
            if (string.IsNullOrEmpty(storeLocator) || effectContext.ApplyVaultCredential is null)
                return CredentialBindingEvidence(payload, context, "CREDENTIAL_NOT_AVAILABLE",
                    "vault credential reference is not available");
            var vaultConfiguration = new JsonObject
            {
                ["operation"] = "apply",
                ["storeLocator"] = storeLocator,
                ["maximumSecretBytes"] = configuration["maximumSecretBytes"]?.DeepClone(),
                ["allowedReferenceNames"] = new JsonArray(referenceName),
                ["referencePolicy"] = new JsonArray(new JsonObject
                {
                    ["referenceName"] = referenceName,
                    ["requestingCapabilityIds"] = authority["requestingCapabilityIds"]?.DeepClone() ?? new JsonArray(),
                    ["endpointAuthorityDigests"] = authority["endpointAuthorityDigests"]?.DeepClone() ?? new JsonArray(),
                    ["effectScopes"] = authority["effectScopes"]?.DeepClone() ?? new JsonArray(),
                    ["lifetimeMilliseconds"] = authority["lifetimeMilliseconds"]?.DeepClone(),
                    ["injectionRule"] = rule!.DeepClone()
                })
            };
            JsonObject? applied;
            try { applied = effectContext.ApplyVaultCredential(vaultConfiguration, payload); }
            catch { applied = null; }
            var appliedDisposition = GetString(applied, "disposition");
            if (appliedDisposition != "CREDENTIAL_BOUND")
            {
                var disposition = appliedDisposition is "IDENTITY_MISMATCH" or "UNAUTHORIZED_REFERENCE"
                    ? appliedDisposition
                    : "CREDENTIAL_NOT_AVAILABLE";
                return CredentialBindingEvidence(payload, context, disposition,
                    appliedDisposition == "VAULT_SEALED"
                        ? "credential vault is sealed"
                        : "vault credential reference is not available");
            }
            var vaultEvidence = CredentialBindingEvidence(payload, context, "BOUND",
                "one-use credential vault reference bound");
            vaultEvidence["opaqueBindingId"] = GetString(applied, "opaqueBindingId") ?? "none";
            vaultEvidence["credentialInjectionRuleId"] = GetString(rule, "id")!;
            return vaultEvidence;
        }

        var credential = effectContext.CredentialReader(referenceName);
        if (string.IsNullOrEmpty(credential))
            return CredentialBindingEvidence(payload, context, "CREDENTIAL_NOT_AVAILABLE");

        var opaqueBindingId = $"opaque-credential-binding:{effectContext.RandomId()}";
        var lifetime = authority["lifetimeMilliseconds"] is JsonValue lifetimeValue &&
                       lifetimeValue.TryGetValue<long>(out var milliseconds) && milliseconds > 0
            ? milliseconds
            : 120000;
        var createdAt = effectContext.Now().ToUnixTimeMilliseconds();
        effectContext.CredentialBindings[opaqueBindingId] = new CredentialBinding(
            credential,
            GetString(payload, "invocationIdentity")!,
            GetString(payload, "requestingCapabilityId")!,
            GetString(payload, "endpointAuthorityDigest")!,
            GetString(payload, "effectScope")!,
            GetString(rule, "id")!,
            GetString(rule, "headerName")!.ToLowerInvariant(),
            createdAt + lifetime);

        var evidence = CredentialBindingEvidence(payload, context, "BOUND", "one-use external credential reference bound");
        evidence["opaqueBindingId"] = opaqueBindingId;
        evidence["credentialInjectionRuleId"] = GetString(rule, "id")!;
        return evidence;
    }

    public static async ValueTask<JsonObject> ObserveGovernedHttpExchange(
        JsonObject configuration,
        JsonNode? input,
        GraphExecutionContext context,
        GovernedEffectContext effectContext,
        CancellationToken cancellationToken)
    {
        var payload = UnwrapEffectPayload(input, "observe-governed-http-exchange-input.v1");
        var startedAt = effectContext.Now();
        // The exchange shapes are assembled as admission progresses. They carry
        // only declared, redacted members: credential material, denied headers
        // and query values never enter a shape. They ride back in the evidence
        // and the scheduler lifts them onto the observed cell testimony.
        var requestShape = new JsonObject
        {
            ["method"] = GetString(payload, "method") ?? "GET",
            ["bodyHash"] = (string?)null,
            ["byteLength"] = 0
        };
        JsonObject? responseShape = null;
        // The full bounded response body is retained only long enough to publish
        // the normalized model response when the exchange declares a model
        // provider; the provider-exchange shape keeps its base64 body and ref.
        byte[]? responseBody = null;

        JsonObject Evidence(
            string disposition = "transport-failed",
            string transportDisposition = "denied",
            int httpStatus = 0,
            JsonObject? allowedResponseHeaders = null,
            long boundedBytes = 0,
            string? requestBodyHash = null,
            string? responseBodyHash = null,
            string? responseBodyBytes = null,
            string reachedStage = "admission",
            int exchangeCount = 0)
        {
            var completedAt = effectContext.Now();
            var evidence = new JsonObject
            {
                ["contractId"] = "governed-http-exchange-evidence.v1",
                ["disposition"] = disposition,
                ["exchangeKind"] = GetString(payload, "exchangeKind") ?? "transport-failure",
                ["transportDisposition"] = transportDisposition,
                ["httpStatus"] = httpStatus,
                ["allowedResponseHeaders"] = allowedResponseHeaders?.DeepClone() ?? new JsonObject(),
                ["boundedBytes"] = boundedBytes,
                ["requestBodyHash"] = requestBodyHash,
                ["responseBodyHash"] = responseBodyHash,
                ["responseBodyBytes"] = responseBodyBytes,
                ["reachedStage"] = reachedStage,
                ["exchangeCount"] = exchangeCount,
                ["timing"] = new JsonObject
                {
                    ["startedAt"] = startedAt.ToUniversalTime().ToString("o"),
                    ["completedAt"] = completedAt.ToUniversalTime().ToString("o"),
                    ["durationMilliseconds"] = Math.Max(0, (long)(completedAt - startedAt).TotalMilliseconds)
                },
                ["redactionVerified"] = true,
                ["lineageId"] = GetString(payload, "lineageId") ?? "unavailable",
                ["effectLineage"] = EffectLineage(payload, context.RootExecutionId)
            };
            if (requestShape["host"] is not null && requestBodyHash is not null)
            {
                requestShape["bodyHash"] = requestBodyHash;
                requestShape["byteLength"] = Encoding.UTF8.GetByteCount(GetString(payload, "requestBodyText") ?? string.Empty);
            }
            EmitExchangeObservation(disposition, transportDisposition, httpStatus);
            return evidence;
        }

        // The exchange shape event: one declared observation event per exchange
        // carrying the redacted request and response shapes and the redacted
        // lineage/identity facts. It never rides the admitted evidence contract
        // and never carries credential material.
        void EmitExchangeObservation(string disposition, string transportDisposition, int httpStatus)
        {
            if (effectContext.ObservationSink is not { } sink) return;
            var record = new JsonObject
            {
                ["observationType"] = "provider-exchange-shape.v1",
                ["cellId"] = context.CellId,
                ["cellExecutionId"] = context.CellExecutionId,
                ["disposition"] = disposition,
                ["providerProfileId"] = context.ProviderProfileId,
                ["observedAt"] = DateTimeOffset.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'"),
                ["providerEvidence"] = new JsonObject
                {
                    ["transportDisposition"] = transportDisposition,
                    ["httpStatus"] = httpStatus,
                    ["exchangeCount"] = 1
                }
            };
            if (requestShape["host"] is not null) record["requestShape"] = requestShape.DeepClone();
            if (responseShape is not null) record["responseShape"] = responseShape.DeepClone();
            try { sink(record); } catch { /* Observation is not execution authority. */ }
            // The model answer is first-class: a governed exchange that declares
            // a model provider publishes the normalized response shape as its own
            // observation event beside the provider-exchange event.
            if (string.Equals(disposition, "completed", StringComparison.Ordinal))
            {
                var modelResponse = ModelResponseObservation(payload, context, responseBody);
                if (modelResponse is not null)
                {
                    try { sink(modelResponse); } catch { /* Observation is not execution authority. */ }
                }
            }
        }

        // The URL shape keeps host, path and query parameter names (empty or
        // credential-bearing values never travel) and the admitted safe headers
        // only. No userinfo, fragment or denied header is copied.
        void RecordRequestUrl(Uri requestUrl, JsonObject safeHeaders)
        {
            var shape = RequestShapeFor(payload, requestUrl, safeHeaders);
            foreach (var member in shape)
                requestShape[member.Key] = member.Value?.DeepClone();
        }

        var requestUrlText = GetString(payload, "requestUrl");
        if (requestUrlText is null || !Uri.TryCreate(requestUrlText, UriKind.Absolute, out var requestUrl))
            return Evidence("rejected-endpoint", reachedStage: "endpoint-admission");
        if (!string.Equals(requestUrl.Scheme, "https", StringComparison.OrdinalIgnoreCase))
            return Evidence("rejected-endpoint", reachedStage: "endpoint-admission");
        RecordRequestUrl(requestUrl, new JsonObject());

        var endpoint = (configuration["endpointAuthorities"] as JsonArray)?
            .Select(item => item as JsonObject)
            .FirstOrDefault(item => item is not null &&
                string.Equals(GetString(item, "endpointAuthorityDigest"), GetString(payload, "endpointAuthorityDigest"), StringComparison.Ordinal) &&
                StringArray(item["urlPrefixes"]).Any(prefix => requestUrlText.StartsWith(prefix, StringComparison.Ordinal)) &&
                StringArray(item["methods"]).Contains(GetString(payload, "method") ?? "", StringComparer.Ordinal));
        if (endpoint is null)
            return Evidence("rejected-endpoint", reachedStage: "endpoint-admission");

        if (GetString(payload, "requestBodyText") is null ||
            GetInt(payload, "timeoutMilliseconds") is not int timeout || timeout < 1 ||
            GetInt(payload, "maxResponseBytes") is not int maxResponseBytes || maxResponseBytes < 1)
            return Evidence("transport-failed", reachedStage: "request-admission");

        var safeHeaders = payload["safeHeaders"] as JsonObject ?? new JsonObject();
        var allowedRequestHeaders = new HashSet<string>(StringArray(endpoint["allowedRequestHeaders"]), StringComparer.OrdinalIgnoreCase);
        var credentialHeaderNames = new HashSet<string>(
            new[] { "authorization", "proxy-authorization", "x-api-key", "x-goog-api-key" }, StringComparer.OrdinalIgnoreCase);
        foreach (var header in safeHeaders)
        {
            var value = GetString(header.Value);
            if (!allowedRequestHeaders.Contains(header.Key) || credentialHeaderNames.Contains(header.Key) ||
                value is null || value.Contains('\r') || value.Contains('\n'))
                return Evidence("rejected-credential", reachedStage: "request-header-admission");
        }
        RecordRequestUrl(requestUrl, safeHeaders);

        var allowedResponseHeaders = new HashSet<string>(StringArray(endpoint["allowedResponseHeaders"]), StringComparer.OrdinalIgnoreCase);
        if (payload["allowedResponseHeaders"] is not JsonArray declaredResponseHeaders ||
            declaredResponseHeaders.Any(item => !allowedResponseHeaders.Contains(GetString(item) ?? "")))
            return Evidence("transport-failed", reachedStage: "response-header-admission");

        var rule = (configuration["credentialInjectionRules"] as JsonArray)?
            .Select(item => item as JsonObject)
            .FirstOrDefault(item => string.Equals(GetString(item, "id"), GetString(payload, "credentialInjectionRuleId"), StringComparison.Ordinal));
        if (rule is not null)
        {
            var prefix = GetString(rule, "valuePrefix") ?? "";
            if (prefix.Contains('\r') || prefix.Contains('\n'))
                return Evidence("rejected-credential", reachedStage: "credential-rule-admission");
        }
        var binding = rule is null ? null : ConsumeCredentialBinding(effectContext, payload, rule);
        if (binding is null)
            return Evidence("rejected-credential", reachedStage: "credential-binding");

        var requestBody = Encoding.UTF8.GetBytes(GetString(payload, "requestBodyText")!);
        var requestBodyHash = Sha256Bytes(requestBody);
        if (cancellationToken.IsCancellationRequested)
            return Evidence("cancelled", "cancelled", requestBodyHash: requestBodyHash, reachedStage: "pre-exchange-cancellation");

        using var linked = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        linked.CancelAfter(timeout);
        var stage = "request-transmission";
        try
        {
            using var request = new HttpRequestMessage(new HttpMethod(GetString(payload, "method") ?? "GET"), requestUrlText);
            foreach (var header in safeHeaders)
                request.Headers.TryAddWithoutValidation(header.Key, GetString(header.Value) ?? "");
            request.Headers.TryAddWithoutValidation(
                GetString(rule!, "headerName")!.ToLowerInvariant(),
                (GetString(rule, "valuePrefix") ?? "") + binding.Credential);
            if (requestBody.Length > 0) request.Content = new ByteArrayContent(requestBody);

            using var response = await Http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, linked.Token)
                .ConfigureAwait(false);
            stage = "reading-response";
            var (body, oversized) = await ReadBoundedAsync(response, maxResponseBytes, linked.Token).ConfigureAwait(false);
            var includedResponseHeaders = new JsonObject();
            foreach (var name in StringArray(payload["allowedResponseHeaders"]))
            {
                var value = ResponseHeader(response, name);
                if (value is not null) includedResponseHeaders[name.ToLowerInvariant()] = value;
            }
            if (oversized)
            {
                responseShape = ResponseShapeFor((int)response.StatusCode, includedResponseHeaders, null, maxResponseBytes, payload, context);
                return Evidence(
                    "oversized-response-rejected",
                    "oversized",
                    (int)response.StatusCode,
                    boundedBytes: maxResponseBytes,
                    requestBodyHash: requestBodyHash,
                    reachedStage: "response-bound",
                    exchangeCount: 1);
            }

            var retained = includedResponseHeaders;
            var status = (int)response.StatusCode;
            var redirected = status is >= 300 and < 400;
            responseBody = body;
            responseShape = ResponseShapeFor(status, retained, body, body.Length, payload, context);
            return Evidence(
                redirected ? "transport-failed" : status is >= 200 and < 300 ? "completed" : "retained-non-success",
                redirected ? "redirection-limited" : "completed",
                status,
                retained,
                body.Length,
                requestBodyHash,
                Sha256Bytes(body),
                Convert.ToBase64String(body),
                redirected ? "redirect-policy" : "response-complete",
                1);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            return Evidence("cancelled", "cancelled", requestBodyHash: requestBodyHash, reachedStage: stage, exchangeCount: 1);
        }
        catch (OperationCanceledException)
        {
            return Evidence("timed-out", "timed-out", requestBodyHash: requestBodyHash, reachedStage: stage, exchangeCount: 1);
        }
        catch (HttpRequestException error)
        {
            return Evidence("transport-failed", TransportDispositionFor(error), requestBodyHash: requestBodyHash, reachedStage: stage, exchangeCount: 1);
        }
    }

    // The governed filesystem output: one bounded artifact materialized at a
    // declared relative path under an authorized root, or a named refusal.
    // Every rule fails closed before any byte reaches the destination; the
    // delivered outcome carries the digest of the bytes re-read from disk.
    public static JsonObject ObserveGovernedFilesystemOutput(JsonObject configuration, JsonNode? input)
    {
        var payload = UnwrapEffectPayload(input, "governed-filesystem-output-input.v1");
        var relativePath = GetString(configuration, "relativePath");
        var mediaType = GetString(configuration, "mediaType");
        var overwriteDeclaration = configuration["overwrite"];
        var overwrite = overwriteDeclaration is null ? "refuse" : GetString(configuration, "overwrite");
        var maximumBytes = (long)DefaultFilesystemOutputMaximumBytes;
        if (configuration["maximumBytes"] is not null)
        {
            if (GetLong(configuration, "maximumBytes") is not long declaredMaximumBytes || declaredMaximumBytes < 1)
                return FilesystemOutputRefusal("FILESYSTEM_ROOT_UNAUTHORIZED", "maximumBytes must be a positive integer");
            maximumBytes = declaredMaximumBytes;
        }
        if (relativePath is null)
            return FilesystemOutputRefusal("FILESYSTEM_ROOT_UNAUTHORIZED", "relativePath is required");
        if (string.IsNullOrEmpty(mediaType))
            return FilesystemOutputRefusal("FILESYSTEM_ROOT_UNAUTHORIZED", "mediaType is required");
        if (overwrite is not ("refuse" or "replace"))
            return FilesystemOutputRefusal("FILESYSTEM_ROOT_UNAUTHORIZED", "overwrite must be refuse or replace");
        if (configuration["allowedRoots"] is not JsonArray declaredRoots || declaredRoots.Count == 0)
            return FilesystemOutputRefusal("FILESYSTEM_ROOT_UNAUTHORIZED", "allowedRoots is required");
        var resolvedRoots = new List<string>();
        foreach (var item in declaredRoots)
        {
            var root = GetString(item);
            if (root is null || !Path.IsPathRooted(root) || !Directory.Exists(root) || IsFilesystemLink(root))
                return FilesystemOutputRefusal("FILESYSTEM_ROOT_UNAUTHORIZED",
                    "each allowed root must be an absolute existing directory that is not a symbolic link");
            resolvedRoots.Add(Path.GetFullPath(root));
        }
        if (!TryRelativeOutputSegments(relativePath, out var segments))
            return FilesystemOutputRefusal("FILESYSTEM_ROOT_UNAUTHORIZED",
                "relativePath must be relative and carry no empty, '.' or '..' segments");
        // The destination is authorized when the resolved path stays under at
        // least one allowed root: each root is resolved in turn, the per-segment
        // symlink rules decide whether that root authorizes the path, and only a
        // path every root refuses is refused. Nested or overlapping roots do not
        // refuse; the first authorizing root materializes the destination.
        string? destination = null;
        string? refusalDetail = null;
        foreach (var root in resolvedRoots)
        {
            string candidate;
            try
            {
                candidate = Path.GetFullPath(Path.Combine(new[] { root }.Concat(segments).ToArray()));
            }
            catch (Exception error) when (error is ArgumentException or NotSupportedException or PathTooLongException or IOException)
            {
                refusalDetail ??= $"relativePath could not be resolved: {error.Message}";
                continue;
            }
            var rootPrefix = root.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;
            if (!candidate.StartsWith(rootPrefix, StringComparison.OrdinalIgnoreCase))
                continue;
            var cursor = root;
            string? linkRefusal = null;
            for (var index = 0; index < segments.Length - 1; index++)
            {
                cursor = Path.Combine(cursor, segments[index]);
                if (IsFilesystemLink(cursor))
                {
                    linkRefusal = "an existing intermediate segment is a symbolic link";
                    break;
                }
            }
            if (linkRefusal is null && IsFilesystemLink(candidate))
                linkRefusal = "the destination is a symbolic link";
            if (linkRefusal is not null)
            {
                refusalDetail ??= linkRefusal;
                continue;
            }
            destination = candidate;
            break;
        }
        if (destination is null)
            return FilesystemOutputRefusal("FILESYSTEM_ROOT_UNAUTHORIZED",
                refusalDetail ?? "the destination must stay under an allowed root");
        if (overwrite == "refuse" && (File.Exists(destination) || Directory.Exists(destination)))
            return FilesystemOutputRefusal("FILESYSTEM_OVERWRITE_REFUSED", "the destination exists and the overwrite policy is refuse");

        if (payload["artifact"] is not JsonObject artifact)
            return FilesystemOutputRefusal("FILESYSTEM_ARTIFACT_UNRESOLVED", "the artifact reference is missing or malformed");
        var contentDigest = GetString(artifact, "contentDigest");
        if (!IsSha256Reference(contentDigest) ||
            GetLong(artifact, "byteLength") is not long byteLength || byteLength < 0)
            return FilesystemOutputRefusal("FILESYSTEM_ARTIFACT_UNRESOLVED", "the artifact reference is missing or malformed");
        var contentBase64 = GetString(payload, "contentBase64");
        if (contentBase64 is null)
            return FilesystemOutputRefusal("FILESYSTEM_ARTIFACT_UNRESOLVED", "the artifact content is missing or undecodable");
        byte[] content;
        try
        {
            content = Convert.FromBase64String(contentBase64);
        }
        catch (FormatException)
        {
            return FilesystemOutputRefusal("FILESYSTEM_ARTIFACT_UNRESOLVED", "the artifact content is missing or undecodable");
        }
        if (!string.Equals(Convert.ToBase64String(content), contentBase64, StringComparison.Ordinal))
            return FilesystemOutputRefusal("FILESYSTEM_ARTIFACT_UNRESOLVED", "the artifact content is missing or undecodable");
        if (content.Length != byteLength || !string.Equals(Sha256Bytes(content), contentDigest!, StringComparison.Ordinal))
            return FilesystemOutputRefusal("FILESYSTEM_ARTIFACT_DIGEST_MISMATCH", "the artifact content does not match its declared reference");
        if (content.Length > maximumBytes)
            return FilesystemOutputRefusal("FILESYSTEM_ARTIFACT_OVERSIZED", $"the artifact exceeds the declared maximum of {maximumBytes} bytes");

        var temporary = $"{destination}.{Guid.NewGuid():N}.tmp";
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(destination)!);
            File.WriteAllBytes(temporary, content);
            File.Move(temporary, destination, true);
            var readback = File.ReadAllBytes(destination);
            return new JsonObject
            {
                ["contractId"] = "governed-filesystem-output-evidence.v1",
                ["disposition"] = "DELIVERED",
                ["surface"] = "filesystem",
                ["path"] = destination,
                ["mediaType"] = mediaType,
                ["byteLength"] = readback.Length,
                ["contentDigest"] = Sha256Bytes(readback)
            };
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or NotSupportedException)
        {
            return FilesystemOutputRefusal("FILESYSTEM_WRITE_FAILED", $"{error.GetType().Name}: {error.Message}");
        }
        finally
        {
            try { if (File.Exists(temporary)) File.Delete(temporary); } catch { /* the write outcome is already decided */ }
        }
    }

    private static JsonObject FilesystemOutputRefusal(string reasonCode, string? detail = null)
    {
        var refusal = new JsonObject
        {
            ["contractId"] = "governed-filesystem-output-evidence.v1",
            ["disposition"] = "refused",
            ["reasonCode"] = reasonCode
        };
        if (detail is not null) refusal["detail"] = detail;
        return refusal;
    }

    private static bool TryRelativeOutputSegments(string relativePath, out string[] segments)
    {
        segments = Array.Empty<string>();
        if (Path.IsPathRooted(relativePath) ||
            relativePath.StartsWith('/') ||
            relativePath.StartsWith('\\') ||
            (relativePath.Length >= 2 && relativePath[1] == ':'))
            return false;
        var split = relativePath.Split('/', '\\');
        if (split.Any(segment => segment is "" or "." or "..")) return false;
        segments = split;
        return true;
    }

    private static bool IsSha256Reference(string? reference) =>
        reference is { Length: 71 } &&
        reference.StartsWith("sha256:", StringComparison.Ordinal) &&
        reference[7..].All(character => character is >= '0' and <= '9' or >= 'a' and <= 'f');

    private static bool IsFilesystemLink(string path)
    {
        if (new FileInfo(path).LinkTarget is not null) return true;
        try { return (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0; }
        catch (IOException) { return false; }
    }

    private static CredentialBinding? ConsumeCredentialBinding(
        GovernedEffectContext effectContext,
        JsonObject payload,
        JsonObject rule)
    {
        var carrier = payload["opaqueCredentialBinding"] as JsonObject;
        var bindingId = GetString(carrier, "bindingId");
        if (string.IsNullOrEmpty(bindingId)) return null;
        if (!effectContext.CredentialBindings.TryGetValue(bindingId, out var binding)) return null;
        effectContext.CredentialBindings.Remove(bindingId);
        var ruleId = GetString(payload, "credentialInjectionRuleId");
        if (binding.ExpiresAtMilliseconds < effectContext.Now().ToUnixTimeMilliseconds() ||
            !string.Equals(binding.InvocationIdentity, GetString(payload, "invocationIdentity"), StringComparison.Ordinal) ||
            !string.Equals(binding.EndpointAuthorityDigest, GetString(payload, "endpointAuthorityDigest"), StringComparison.Ordinal) ||
            !string.Equals(binding.CredentialInjectionRuleId, ruleId, StringComparison.Ordinal) ||
            !string.Equals(GetString(carrier, "credentialInjectionRuleId"), ruleId, StringComparison.Ordinal) ||
            !string.Equals(binding.HeaderName, (GetString(rule, "headerName") ?? "").ToLowerInvariant(), StringComparison.Ordinal))
            return null;
        return binding;
    }

    private static JsonObject CredentialBindingEvidence(
        JsonObject payload,
        GraphExecutionContext? context,
        string disposition,
        string? detail = null) => new()
    {
        ["contractId"] = "external-credential-binding-evidence.v1",
        ["disposition"] = disposition,
        ["opaqueBindingId"] = "none",
        ["referenceName"] = GetString(payload, "credentialReference") ?? "unavailable",
        ["invocationIdentity"] = GetString(payload, "invocationIdentity") ?? "unavailable",
        ["requestingCapabilityId"] = GetString(payload, "requestingCapabilityId") ?? "unavailable",
        ["endpointAuthorityDigest"] = payload["endpointAuthorityDigest"]?.DeepClone(),
        ["credentialInjectionRuleId"] = "none",
        ["nonDisclosureVerified"] = true,
        ["detail"] = detail ?? disposition,
        ["effectLineage"] = EffectLineage(payload, context?.RootExecutionId ?? string.Empty)
    };

    private static JsonObject UnwrapEffectPayload(JsonNode? input, string contractId)
    {
        if (input is not JsonObject obj)
            throw new InvalidOperationException($"{ErrorName(contractId)}_REQUEST_REQUIRED");
        if (string.Equals(GetString(obj, "contractId"), contractId, StringComparison.Ordinal))
            return obj["payload"] as JsonObject
                ?? throw new InvalidOperationException($"{ErrorName(contractId)}_PAYLOAD_REQUIRED");
        return obj;
    }

    private static string ErrorName(string contractId) =>
        contractId.ToUpperInvariant().Replace('-', '_').Replace('.', '_');

    private static JsonArray EffectLineage(JsonObject payload, string rootExecutionId)
    {
        var lineage = new JsonArray();
        if (payload["effectLineage"] is JsonArray existing)
            foreach (var item in existing) lineage.Add(item?.DeepClone());
        lineage.Add(rootExecutionId);
        return lineage;
    }

    /// <summary>
    /// The request shape of a governed exchange: method, host, path, query
    /// parameter names (values never travel) and the admitted request headers
    /// only. Callers pass the headers the admission rules already allowed.
    /// </summary>
    public static JsonObject RequestShapeFor(JsonObject payload, Uri requestUrl, JsonObject admittedHeaders)
    {
        var shape = new JsonObject
        {
            ["method"] = GetString(payload, "method") ?? "GET",
            ["host"] = requestUrl.Host,
            ["path"] = requestUrl.AbsolutePath,
            ["query"] = QueryParameterNames(requestUrl.Query)
        };
        if (admittedHeaders.Count > 0) shape["headers"] = admittedHeaders.DeepClone();
        return shape;
    }

    // The declared shape of a normalized model response: the contract, the
    // decoded answer under the declared observation bound (over it only the
    // digest and byte length), the provider profile and the exchange lineage.
    // The provider body is parsed when the provider answered JSON, so the model
    // answer is first-class testimony rather than base64 inside a body shape.
    public const string ModelResponseObservationType = "model-response-shape.v1";

    public const string ModelResponseContractId = "model-response.v1";

    public static JsonObject ModelResponseShapeFor(
        JsonObject payload,
        GraphExecutionContext context,
        byte[] body)
    {
        JsonNode? normalized;
        try { normalized = JsonNode.Parse(body); }
        catch (Exception error) when (error is System.Text.Json.JsonException or ArgumentException)
        {
            normalized = JsonValue.Create(Encoding.UTF8.GetString(body));
        }
        var contractId = (normalized as JsonObject)?["contractId"]?.GetValue<string>() ?? ModelResponseContractId;
        var shape = SemanticExecutionGraphScheduler.ObservedShape(contractId, normalized);
        shape["providerProfileId"] = context.ProviderProfileId ?? "unavailable";
        shape["lineageId"] = GetString(payload, "lineageId") ?? "unavailable";
        shape["effectLineage"] = EffectLineage(payload, context.RootExecutionId);
        return shape;
    }

    public static JsonObject? ModelResponseObservation(
        JsonObject payload,
        GraphExecutionContext context,
        byte[]? responseBody)
    {
        if (responseBody is null || responseBody.Length == 0) return null;
        if (!string.Equals(GetString(payload, "exchangeKind"), "model-provider", StringComparison.Ordinal)) return null;
        return new JsonObject
        {
            ["observationType"] = ModelResponseObservationType,
            ["cellId"] = context.CellId,
            ["cellExecutionId"] = context.CellExecutionId,
            ["providerProfileId"] = context.ProviderProfileId,
            ["observedAt"] = DateTimeOffset.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'"),
            ["modelResponse"] = ModelResponseShapeFor(payload, context, responseBody)
        };
    }

    // The bounded response shape: status, the admitted response headers, the
    // body under the declared observation bound (over it only the body digest
    // and byte length) and the lineage/identity facts. A response header not
    // named by the exchange's allowed list is never copied.
    public static JsonObject ResponseShapeFor(
        int status,
        JsonObject headers,
        byte[]? body,
        long byteLength,
        JsonObject payload,
        GraphExecutionContext context)
    {
        var shape = new JsonObject
        {
            ["status"] = status,
            ["headers"] = headers.DeepClone(),
            ["byteLength"] = byteLength,
            ["lineageId"] = GetString(payload, "lineageId") ?? "unavailable",
            ["effectLineage"] = EffectLineage(payload, context.RootExecutionId),
            ["providerProfileId"] = context.ProviderProfileId ?? "unavailable"
        };
        if (body is not null)
        {
            shape["bodyHash"] = Sha256Bytes(body);
            if (body.Length <= SemanticExecutionGraphScheduler.ObservedPayloadByteBound)
                shape["body"] = Convert.ToBase64String(body);
            else
                shape["bodyRef"] = new JsonObject
                {
                    ["digest"] = Sha256Bytes(body),
                    ["byteLength"] = body.Length
                };
        }
        return shape;
    }

    // Query parameter names only: a query value can carry credential material,
    // so no value ever enters the request shape.
    private static JsonArray QueryParameterNames(string query)
    {
        var names = new JsonArray();
        if (string.IsNullOrEmpty(query)) return names;
        foreach (var pair in query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            var name = pair.Split('=', 2)[0];
            if (name.Length > 0) names.Add(Uri.UnescapeDataString(name));
        }
        return names;
    }

    private static async Task<(byte[] Body, bool Oversized)> ReadBoundedAsync(
        HttpResponseMessage response,
        int maximum,
        CancellationToken cancellationToken)
    {
        if (response.Content is null) return (Array.Empty<byte>(), false);
        await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
        using var buffer = new MemoryStream();
        var chunk = new byte[8192];
        int read;
        while ((read = await stream.ReadAsync(chunk.AsMemory(0, chunk.Length), cancellationToken).ConfigureAwait(false)) > 0)
        {
            if (buffer.Length + read > maximum) return (buffer.ToArray(), true);
            buffer.Write(chunk, 0, read);
        }
        return (buffer.ToArray(), false);
    }

    private static string? ResponseHeader(HttpResponseMessage response, string name)
    {
        if (response.Headers.TryGetValues(name, out var values)) return string.Join(", ", values);
        if (response.Content is not null && response.Content.Headers.TryGetValues(name, out var contentValues))
            return string.Join(", ", contentValues);
        return null;
    }

    private static string Sha256Bytes(byte[] bytes) =>
        $"sha256:{Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant()}";

    private static string TransportDispositionFor(HttpRequestException error) => error.InnerException switch
    {
        System.Net.Sockets.SocketException socket => socket.SocketErrorCode switch
        {
            System.Net.Sockets.SocketError.HostNotFound => "dns-failed",
            System.Net.Sockets.SocketError.TryAgain => "dns-failed",
            System.Net.Sockets.SocketError.ConnectionRefused => "connect-failed",
            System.Net.Sockets.SocketError.ConnectionReset => "connect-failed",
            System.Net.Sockets.SocketError.HostUnreachable => "connect-failed",
            System.Net.Sockets.SocketError.NetworkUnreachable => "connect-failed",
            _ => "transmission-failed"
        },
        System.Security.Authentication.AuthenticationException => "tls-failed",
        _ => "transmission-failed"
    };

    private static string? GetString(JsonObject? obj, string key) =>
        obj?[key] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    private static string? GetString(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    private static int? GetInt(JsonObject? obj, string key) =>
        obj?[key] is JsonValue value && value.TryGetValue<int>(out var number) ? number : null;

    private static long? GetLong(JsonObject? obj, string key)
    {
        if (obj?[key] is not JsonValue value) return null;
        if (value.TryGetValue<int>(out var intNumber)) return intNumber;
        if (value.TryGetValue<long>(out var longNumber)) return longNumber;
        return null;
    }

    private static string[] StringArray(JsonNode? node) => node is JsonArray array
        ? array.Select(GetString).Where(item => item is not null).Select(item => item!).ToArray()
        : Array.Empty<string>();
}
