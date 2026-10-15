using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;
using ScenarioKernel.Adapters.Json;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The C# binding of the declared trusted invocation authority
/// (kernel/semantic-authority/execution/trusted-invocation-authority.semantic-authority.json):
/// an opaque sealed context and the resolved invocation framing in, one bounded
/// allow/deny decision out. The seal is the verified-channel proof - the
/// request, the model, catalog text and the caller's business input can never
/// manufacture it. Refusals use the declared vocabulary exactly, and a nested
/// invocation inherits a wrapper that may only narrow scope and budgets, never
/// broaden them. Bearer credentials never ride the context: its shape is closed,
/// and the decision copies the declared binding members only.
/// </summary>
public static class TrustedInvocationAuthority
{
    public const string ContextVersion = "sda-trusted-invocation-authority.v1";
    public const string InheritanceVersion = "trusted-invocation-inheritance.v1";
    public const string Allowed = "TRUSTED_INVOCATION_ALLOWED";
    public const string Allow = "allow";
    public const string Deny = "deny";

    public const string ContextMissing = "TRUSTED_CONTEXT_MISSING";
    public const string ContextExpired = "TRUSTED_CONTEXT_EXPIRED";
    public const string ContextRevoked = "TRUSTED_CONTEXT_REVOKED";
    public const string ContextInvalid = "TRUSTED_CONTEXT_INVALID";
    public const string ContextScopeMismatch = "TRUSTED_CONTEXT_SCOPE_MISMATCH";
    public const string AuthorityStale = "TRUSTED_AUTHORITY_STALE";
    public const string BudgetExhausted = "TRUSTED_BUDGET_EXHAUSTED";

    public const string SealAlgorithm = "hmac-sha256";

    private const int MaximumInheritanceDepth = 8;
    private const string DigestPrefix = "sha256:";

    private static readonly string[] ScopeMembers = ["namespace", "capabilityId", "scenarioId", "operation"];
    private static readonly string[] BudgetMembers = ["effects", "steps", "timeMs"];
    private static readonly string[] SealedMembers =
        ["contextRef", "version", "subject", "session", "issuer", "audience", "issuedAt", "expiresAt",
         "scope", "authority", "budgets", "policy", "delegation", "seal"];
    private static readonly string[] InheritanceMembers =
        ["delegationType", "inheritedFrom", "scope", "budgets", "authority", "parent"];

    /// <summary>
    /// The invocation framing the verifier binds a context to: the exact
    /// namespace, capability, selected root scenario and operation.
    /// </summary>
    public static JsonObject InvocationFraming(
        string capabilityId, string? namespaceId, string? scenarioId, string? operation)
    {
        var framing = new JsonObject { ["capabilityId"] = capabilityId };
        if (namespaceId is not null) framing["namespace"] = namespaceId;
        if (scenarioId is not null) framing["scenarioId"] = scenarioId;
        if (operation is not null) framing["operation"] = operation;
        return framing;
    }

    /// <summary>
    /// The request digest the framing binds: the canonical digest of the
    /// business request alone. The trusted context is its own member and is
    /// never part of the request it authorizes.
    /// </summary>
    public static string RequestDigest(JsonObject request)
    {
        var bound = (JsonObject)request.DeepClone();
        bound.Remove("trustedContext");
        return CanonicalDocumentDigest.Sha256(bound);
    }

    /// <summary>
    /// The verification material the trusted channel provisions for the
    /// runtime: the seal key (and optional key id), the current revocation
    /// sets, the accepted issuers and audience, and the budgets already
    /// consumed. The channel's deployment supplies it; absent material means a
    /// carried context cannot verify and is refused - never trusted by
    /// possession.
    /// </summary>
    public static JsonObject? VerificationFromEnvironment()
    {
        var key = Environment.GetEnvironmentVariable("SDA_TRUSTED_INVOCATION_CHANNEL_KEY");
        if (string.IsNullOrEmpty(key)) return null;
        var material = new JsonObject { ["channelKey"] = key };
        var keyId = Environment.GetEnvironmentVariable("SDA_TRUSTED_INVOCATION_KEY_ID");
        if (!string.IsNullOrEmpty(keyId)) material["keyId"] = keyId;
        return material;
    }

    /// <summary>
    /// Mints one sealed context over the declared claim. The verified channel
    /// owns the key and calls this; the runtime and the caller never do. The
    /// signature covers every declared member including the seal identity and
    /// not the signature itself.
    /// </summary>
    public static JsonObject SealTrustedInvocationContext(JsonObject claim, string channelKey, string keyId)
    {
        if (string.IsNullOrEmpty(channelKey)) throw new InvalidOperationException(ContextInvalid);
        var payload = (JsonObject)claim.DeepClone();
        var declaredKeyId = payload["seal"] is JsonObject existing && Text(existing, "keyId") is { } existingKeyId
            ? existingKeyId
            : keyId;
        payload["seal"] = new JsonObject
        {
            ["algorithm"] = SealAlgorithm,
            ["keyId"] = declaredKeyId,
            ["signature"] = string.Empty
        };
        ((JsonObject)payload["seal"]!)["signature"] = SignatureOver(payload, channelKey);
        return payload;
    }

    /// <summary>
    /// Verifies one sealed context against the resolved invocation framing and
    /// the freshly read execution/contract authority generation and request
    /// digest, and returns the bounded decision. The check order is fixed:
    /// missing, material, chain, expiry, revocation, issuer/audience, presented
    /// authority, generation, framing, scope, request digest, remaining
    /// budgets. A refusal is a decision, never a thrown outcome.
    /// </summary>
    public static JsonObject VerifyTrustedInvocation(
        JsonNode? trustedContext,
        JsonObject framing,
        JsonNode? authority,
        JsonObject? verification,
        DateTimeOffset? now = null)
    {
        var instant = now ?? DateTimeOffset.UtcNow;
        var decidedAt = instant.UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
        if (trustedContext is null) return DenyDecision(ContextMissing, decidedAt);
        var material = VerificationMaterial(verification);
        if (material is null) return DenyDecision(ContextInvalid, decidedAt);
        var chain = ResolveContextChain(trustedContext, material);
        if (!chain.Ok) return DenyDecision(chain.Reason!, decidedAt);
        var effective = chain.Effective!;
        var expiresAt = Instant(effective, "expiresAt");
        if (expiresAt <= instant) return DenyDecision(ContextExpired, decidedAt);
        var contextRef = Text(effective, "contextRef")!;
        var session = Text(effective, "session")!;
        var subject = Text(effective, "subject")!;
        if (material.RevokedContextRefs.Contains(contextRef)
            || material.RevokedSessions.Contains(session)
            || material.RevokedSubjects.Contains(subject))
            return DenyDecision(ContextRevoked, decidedAt);
        var issuer = Text(effective, "issuer")!;
        if (material.TrustedIssuers is not null && !material.TrustedIssuers.Contains(issuer))
            return DenyDecision(ContextInvalid, decidedAt);
        var audience = Text(effective, "audience")!;
        if (material.Audience is not null && material.Audience != audience)
            return DenyDecision(ContextInvalid, decidedAt);
        var presented = PresentedAuthority(authority);
        if (presented is null) return DenyDecision(ContextInvalid, decidedAt);
        var effectiveAuthority = (JsonObject)effective["authority"]!;
        if (presented["generation"]!.GetValue<string>() != effectiveAuthority["generation"]!.GetValue<string>())
            return DenyDecision(AuthorityStale, decidedAt);
        var resolvedFraming = FramingShape(framing);
        if (resolvedFraming is null) return DenyDecision(ContextInvalid, decidedAt);
        var scope = (JsonObject)effective["scope"]!;
        if (!ScopeAdmits(scope, resolvedFraming)) return DenyDecision(ContextScopeMismatch, decidedAt);
        if (presented["requestDigest"]!.GetValue<string>() != effectiveAuthority["requestDigest"]!.GetValue<string>())
            return DenyDecision(ContextScopeMismatch, decidedAt);
        var budgets = (JsonObject)effective["budgets"]!;
        var remaining = new JsonObject();
        foreach (var member in BudgetMembers)
        {
            if (budgets[member] is not JsonValue budgetValue || !TryLong(budgetValue, out var budget))
                return DenyDecision(ContextInvalid, decidedAt);
            var value = budget - material.Consumed[member];
            remaining[member] = value;
            if (value <= 0) return DenyDecision(BudgetExhausted, decidedAt);
        }
        return AllowDecision(effective, resolvedFraming, presented, remaining, decidedAt);
    }

    /// <summary>
    /// Builds the inherited wrapper for one nested invocation from the parent's
    /// verified record. The requested scope and budgets are checked against the
    /// parent's granted delegation and remaining budgets; a target or budget
    /// outside the grant - and an omitted scope member against a named grant -
    /// is refused with the declared scope code before any child read.
    /// </summary>
    public static JsonObject NarrowTrustedInvocation(
        JsonObject context,
        JsonObject decision,
        JsonObject childFraming,
        string childRequestDigest)
    {
        if (decision["disposition"]?.GetValue<string>() != Allow)
            throw new InvalidOperationException(decision["reason"]?.GetValue<string>() ?? ContextInvalid);
        var grant = decision["delegated"] as JsonObject;
        if (grant is null || grant["scope"] is not JsonObject grantScope)
            throw new InvalidOperationException(ContextScopeMismatch);
        var requestedScope = new JsonObject();
        foreach (var member in ScopeMembers)
        {
            var value = childFraming[member];
            requestedScope[member] = value is JsonValue scalar && scalar.TryGetValue<string>(out var text) && text.Length > 0
                ? text
                : null;
        }
        foreach (var member in ScopeMembers)
            if (!GrantAdmits(grantScope[member], requestedScope[member]))
                throw new InvalidOperationException(ContextScopeMismatch);
        if (string.IsNullOrEmpty(childRequestDigest)) throw new InvalidOperationException(ContextInvalid);
        var parentBudgets = decision["budgets"] as JsonObject ?? throw new InvalidOperationException(ContextInvalid);
        var grantBudgets = grant["budgets"] as JsonObject;
        var requestedBudgets = new JsonObject();
        foreach (var member in BudgetMembers)
        {
            if (parentBudgets[member] is not JsonValue parentValue || !TryLong(parentValue, out var value))
                throw new InvalidOperationException(ContextInvalid);
            if (grantBudgets?[member] is JsonValue ceiling && TryLong(ceiling, out var limit) && limit < value)
                value = limit;
            requestedBudgets[member] = value;
        }
        var parentRef = Text(context, "contextRef") ?? throw new InvalidOperationException(ContextInvalid);
        return new JsonObject
        {
            ["delegationType"] = InheritanceVersion,
            ["inheritedFrom"] = parentRef,
            ["scope"] = requestedScope,
            ["budgets"] = requestedBudgets,
            ["authority"] = new JsonObject
            {
                ["generation"] = decision["authorityGeneration"]!.DeepClone(),
                ["requestDigest"] = childRequestDigest
            },
            ["parent"] = context.DeepClone()
        };
    }

    private sealed record Material(
        string ChannelKey,
        string? KeyId,
        HashSet<string> RevokedContextRefs,
        HashSet<string> RevokedSessions,
        HashSet<string> RevokedSubjects,
        HashSet<string>? TrustedIssuers,
        string? Audience,
        Dictionary<string, long> Consumed);

    private sealed record ChainResult(bool Ok, JsonObject? Effective, string? Reason);

    private static Material? VerificationMaterial(JsonObject? verification)
    {
        if (verification is null) return null;
        var channelKey = Text(verification, "channelKey");
        if (channelKey is null) return null;
        var revokedContextRefs = StringSet(verification["revokedContextRefs"]);
        var revokedSessions = StringSet(verification["revokedSessions"]);
        var revokedSubjects = StringSet(verification["revokedSubjects"]);
        if (revokedContextRefs is null || revokedSessions is null || revokedSubjects is null) return null;
        HashSet<string>? trustedIssuers = null;
        if (verification["trustedIssuers"] is not null)
        {
            trustedIssuers = StringSet(verification["trustedIssuers"]);
            if (trustedIssuers is null) return null;
        }
        string? audience = null;
        if (verification["audience"] is not null)
        {
            audience = Text(verification, "audience");
            if (audience is null) return null;
        }
        var consumed = new Dictionary<string, long>(StringComparer.Ordinal);
        foreach (var member in BudgetMembers) consumed[member] = 0;
        if (verification["consumed"] is JsonObject consumedObject)
        {
            foreach (var member in BudgetMembers)
            {
                if (consumedObject[member] is null) continue;
                if (consumedObject[member] is not JsonValue value || !TryLong(value, out var number) || number < 0) return null;
                consumed[member] = number;
            }
        }
        else if (verification["consumed"] is not null) return null;
        return new Material(channelKey, Text(verification, "keyId"), revokedContextRefs, revokedSessions,
            revokedSubjects, trustedIssuers, audience, consumed);
    }

    private static HashSet<string>? StringSet(JsonNode? node)
    {
        if (node is null) return new HashSet<string>(StringComparer.Ordinal);
        if (node is not JsonArray array) return null;
        var set = new HashSet<string>(StringComparer.Ordinal);
        foreach (var item in array)
        {
            if (item is not JsonValue value || !value.TryGetValue<string>(out var text) || text.Length == 0) return null;
            set.Add(text);
        }
        return set;
    }

    private static ChainResult ResolveContextChain(JsonNode trustedContext, Material material)
    {
        var levels = new List<JsonObject>();
        JsonNode? current = trustedContext;
        for (var depth = 0; ; depth++)
        {
            if (current is not JsonObject context) return new ChainResult(false, null, ContextInvalid);
            if (context.ContainsKey("delegationType"))
            {
                if (depth >= MaximumInheritanceDepth || !InheritanceShape(context))
                    return new ChainResult(false, null, ContextInvalid);
                levels.Add(context);
                current = context["parent"];
                continue;
            }
            if (!SealedShape(context)) return new ChainResult(false, null, ContextInvalid);
            if (!SealMatches(context, material)) return new ChainResult(false, null, ContextInvalid);
            var effective = EffectiveContext(context);
            for (var index = levels.Count - 1; index >= 0; index--)
            {
                var contained = NarrowingContained(effective, levels[index]);
                if (contained is not null) return new ChainResult(false, null, contained);
                effective = ApplyNarrowing(effective, levels[index]);
            }
            return new ChainResult(true, effective, null);
        }
    }

    private static JsonObject EffectiveContext(JsonObject sealedContext) => new()
    {
        ["contextRef"] = sealedContext["contextRef"]!.DeepClone(),
        ["subject"] = sealedContext["subject"]!.DeepClone(),
        ["session"] = sealedContext["session"]!.DeepClone(),
        ["issuer"] = sealedContext["issuer"]!.DeepClone(),
        ["audience"] = sealedContext["audience"]!.DeepClone(),
        ["issuedAt"] = sealedContext["issuedAt"]!.DeepClone(),
        ["expiresAt"] = sealedContext["expiresAt"]!.DeepClone(),
        ["scope"] = sealedContext["scope"]!.DeepClone(),
        ["authority"] = sealedContext["authority"]!.DeepClone(),
        ["budgets"] = sealedContext["budgets"]!.DeepClone(),
        ["policy"] = sealedContext["policy"]!.DeepClone(),
        ["delegation"] = sealedContext["delegation"] is null ? null : sealedContext["delegation"]!.DeepClone()
    };

    private static string? NarrowingContained(JsonObject parent, JsonObject wrapper)
    {
        if (Text(wrapper, "inheritedFrom") != Text(parent, "contextRef")) return ContextInvalid;
        if (parent["delegation"] is not JsonObject grant || grant["scope"] is not JsonObject grantScope)
            return ContextScopeMismatch;
        var wrapperScope = (JsonObject)wrapper["scope"]!;
        foreach (var member in ScopeMembers)
            if (!GrantAdmits(grantScope[member], wrapperScope[member]))
                return ContextScopeMismatch;
        var wrapperBudgets = (JsonObject)wrapper["budgets"]!;
        var parentBudgets = (JsonObject)parent["budgets"]!;
        var grantBudgets = grant["budgets"] as JsonObject;
        foreach (var member in BudgetMembers)
        {
            if (wrapperBudgets[member] is not JsonValue wrapperValue || !TryLong(wrapperValue, out var requested))
                return ContextInvalid;
            if (parentBudgets[member] is not JsonValue parentValue || !TryLong(parentValue, out var available))
                return ContextInvalid;
            if (requested > available) return ContextScopeMismatch;
            if (grantBudgets?[member] is JsonValue ceiling && TryLong(ceiling, out var limit) && requested > limit)
                return ContextScopeMismatch;
        }
        var wrapperAuthority = (JsonObject)wrapper["authority"]!;
        var parentAuthority = (JsonObject)parent["authority"]!;
        if (wrapperAuthority["generation"]!.GetValue<string>() != parentAuthority["generation"]!.GetValue<string>())
            return ContextScopeMismatch;
        return null;
    }

    private static JsonObject ApplyNarrowing(JsonObject parent, JsonObject wrapper)
    {
        var effective = (JsonObject)parent.DeepClone();
        effective["scope"] = wrapper["scope"]!.DeepClone();
        effective["budgets"] = wrapper["budgets"]!.DeepClone();
        effective["authority"] = new JsonObject
        {
            ["generation"] = parent["authority"]!["generation"]!.DeepClone(),
            ["requestDigest"] = wrapper["authority"]!["requestDigest"]!.DeepClone()
        };
        effective["inheritedFrom"] = wrapper["inheritedFrom"]!.DeepClone();
        return effective;
    }

    private static bool SealedShape(JsonObject context)
    {
        if (!ExactMembers(context, SealedMembers)) return false;
        if (Text(context, "version") != ContextVersion) return false;
        if (Text(context, "contextRef") is null || Text(context, "subject") is null || Text(context, "session") is null
            || Text(context, "issuer") is null || Text(context, "audience") is null) return false;
        if (Instant(context, "issuedAt") is null || Instant(context, "expiresAt") is null) return false;
        if (!ScopeShape(context["scope"], grant: false)) return false;
        if (!AuthorityShape(context["authority"] as JsonObject)) return false;
        if (!BudgetsShape(context["budgets"] as JsonObject)) return false;
        if (!PolicyShape(context["policy"] as JsonObject)) return false;
        if (context["delegation"] is JsonObject delegation)
        {
            if (!ExactMembers(delegation, ["scope", "budgets"])) return false;
            if (!ScopeShape(delegation["scope"], grant: true)) return false;
            if (delegation["budgets"] is JsonObject delegationBudgets && !BudgetsShape(delegationBudgets)) return false;
            if (delegation["budgets"] is not null and not JsonObject) return false;
        }
        else if (context["delegation"] is not null) return false;
        if (context["seal"] is not JsonObject seal) return false;
        if (!ExactMembers(seal, ["algorithm", "keyId", "signature"])) return false;
        if (Text(seal, "algorithm") != SealAlgorithm) return false;
        if (Text(seal, "keyId") is null) return false;
        var signature = Text(seal, "signature");
        return signature is not null && signature.Length == 64
            && signature.All(character => (character >= '0' && character <= '9') || (character >= 'a' && character <= 'f'));
    }

    private static bool InheritanceShape(JsonObject wrapper)
    {
        if (!ExactMembers(wrapper, InheritanceMembers)) return false;
        if (Text(wrapper, "delegationType") != InheritanceVersion) return false;
        if (Text(wrapper, "inheritedFrom") is null) return false;
        if (!ScopeShape(wrapper["scope"], grant: false)) return false;
        if (!BudgetsShape(wrapper["budgets"] as JsonObject)) return false;
        return AuthorityShape(wrapper["authority"] as JsonObject);
    }

    private static bool ScopeShape(JsonNode? scope, bool grant)
    {
        if (scope is not JsonObject shape || !ExactMembers(shape, ScopeMembers)) return false;
        foreach (var member in ScopeMembers)
        {
            var value = shape[member];
            if (value is null) continue;
            if (grant)
            {
                if (value is JsonArray array)
                {
                    if (array.Count == 0) return false;
                    foreach (var item in array)
                        if (item is not JsonValue scalar || !scalar.TryGetValue<string>(out var text) || text.Length == 0)
                            return false;
                }
                else if (value is not JsonValue grantScalar || !grantScalar.TryGetValue<string>(out var grantText)
                    || grantText.Length == 0) return false;
            }
            else if (value is not JsonValue scalar || !scalar.TryGetValue<string>(out var text) || text.Length == 0) return false;
        }
        return true;
    }

    private static bool AuthorityShape(JsonObject? authority) =>
        authority is not null && ExactMembers(authority, ["generation", "requestDigest"])
        && Text(authority, "generation") is not null && Text(authority, "requestDigest") is not null;

    private static bool BudgetsShape(JsonObject? budgets)
    {
        if (budgets is null || !ExactMembers(budgets, BudgetMembers)) return false;
        foreach (var member in BudgetMembers)
        {
            if (budgets[member] is not JsonValue value || !TryLong(value, out var number) || number < 0) return false;
        }
        return true;
    }

    private static bool PolicyShape(JsonObject? policy) =>
        policy is not null && ExactMembers(policy, ["policyId", "revision"])
        && Text(policy, "policyId") is not null
        && (policy["revision"] is null || Text(policy, "revision") is not null);

    private static bool GrantAdmits(JsonNode? grant, JsonNode? value)
    {
        if (value is null || value.GetValueKind() == System.Text.Json.JsonValueKind.Null)
            return grant is null || grant.GetValueKind() == System.Text.Json.JsonValueKind.Null;
        if (grant is null || grant.GetValueKind() == System.Text.Json.JsonValueKind.Null) return true;
        var requested = value.GetValue<string>();
        if (grant is JsonValue scalar) return scalar.GetValue<string>() == requested;
        if (grant is JsonArray array)
            return array.Any(item => item is JsonValue candidate && candidate.GetValue<string>() == requested);
        return false;
    }

    private static JsonObject? FramingShape(JsonObject framing)
    {
        var normalized = new JsonObject();
        foreach (var member in ScopeMembers)
        {
            var value = framing[member];
            if (value is null) { normalized[member] = null; continue; }
            if (value is JsonValue scalar && scalar.TryGetValue<string>(out var text) && text.Length > 0)
            {
                normalized[member] = text;
                continue;
            }
            return null;
        }
        return normalized;
    }

    private static JsonObject? PresentedAuthority(JsonNode? authority) =>
        authority is JsonObject presented && Text(presented, "generation") is not null
            && Text(presented, "requestDigest") is not null
            ? new JsonObject { ["generation"] = presented["generation"]!.DeepClone(), ["requestDigest"] = presented["requestDigest"]!.DeepClone() }
            : null;

    private static bool ScopeAdmits(JsonObject scope, JsonObject framing)
    {
        foreach (var member in ScopeMembers)
        {
            if (scope[member] is null || scope[member]!.GetValueKind() == System.Text.Json.JsonValueKind.Null) continue;
            var bound = scope[member]!.GetValue<string>();
            var target = framing[member];
            if (target is null || target.GetValueKind() == System.Text.Json.JsonValueKind.Null) return false;
            if (target.GetValue<string>() != bound) return false;
        }
        return true;
    }

    private static bool SealMatches(JsonObject context, Material material)
    {
        var seal = (JsonObject)context["seal"]!;
        if (material.KeyId is not null && Text(seal, "keyId") != material.KeyId) return false;
        var expected = SignatureOver(context, material.ChannelKey);
        var actual = Text(seal, "signature")!;
        return expected.Length == actual.Length
            && CryptographicOperations.FixedTimeEquals(
                Encoding.UTF8.GetBytes(expected), Encoding.UTF8.GetBytes(actual));
    }

    private static string SignatureOver(JsonObject payload, string channelKey)
    {
        var covered = (JsonObject)payload.DeepClone();
        var seal = (JsonObject)covered["seal"]!;
        covered["seal"] = new JsonObject { ["algorithm"] = seal["algorithm"]!.DeepClone(), ["keyId"] = seal["keyId"]!.DeepClone() };
        var canonical = CanonicalRecord.Normalize(covered.ToJsonString());
        return Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(channelKey), canonical)).ToLowerInvariant();
    }

    private static JsonObject AllowDecision(
        JsonObject effective, JsonObject framing, JsonObject presented, JsonObject remaining, string decidedAt)
    {
        var record = new JsonObject
        {
            ["disposition"] = Allow,
            ["reason"] = Allowed,
            ["contextRef"] = effective["contextRef"]!.DeepClone(),
            ["subject"] = effective["subject"]!.DeepClone(),
            ["session"] = effective["session"]!.DeepClone(),
            ["issuer"] = effective["issuer"]!.DeepClone(),
            ["audience"] = effective["audience"]!.DeepClone(),
            ["issuedAt"] = effective["issuedAt"]!.DeepClone(),
            ["expiresAt"] = effective["expiresAt"]!.DeepClone(),
            ["revocation"] = "active",
            ["namespace"] = framing["namespace"]?.DeepClone(),
            ["capabilityId"] = framing["capabilityId"]?.DeepClone(),
            ["scenarioId"] = framing["scenarioId"]?.DeepClone(),
            ["operation"] = framing["operation"]?.DeepClone(),
            ["authorityGeneration"] = presented["generation"]!.DeepClone(),
            ["requestDigest"] = presented["requestDigest"]!.DeepClone(),
            ["budgets"] = remaining.DeepClone(),
            ["delegated"] = effective["delegation"] is null ? null : effective["delegation"]!.DeepClone(),
            ["policy"] = effective["policy"]!.DeepClone(),
            ["decidedAt"] = decidedAt
        };
        if (effective["inheritedFrom"] is JsonNode inheritedFrom) record["inheritedFrom"] = inheritedFrom.DeepClone();
        record["decisionRef"] = CanonicalDocumentDigest.Sha256(record);
        return record;
    }

    private static JsonObject DenyDecision(string reason, string decidedAt)
    {
        var record = new JsonObject { ["disposition"] = Deny, ["reason"] = reason, ["decidedAt"] = decidedAt };
        record["decisionRef"] = CanonicalDocumentDigest.Sha256(record);
        return record;
    }

    private static bool ExactMembers(JsonObject value, string[] members)
    {
        if (value.Count != members.Length) return false;
        return members.All(member => value.ContainsKey(member));
    }

    private static string? Text(JsonObject source, string member) =>
        source[member] is JsonValue value && value.TryGetValue<string>(out var text) && text.Length > 0 ? text : null;

    private static bool TryLong(JsonValue value, out long number)
    {
        if (value.TryGetValue<long>(out number)) return true;
        if (value.TryGetValue<int>(out var integer)) { number = integer; return true; }
        if (value.TryGetValue<double>(out var real) && real == Math.Floor(real)) { number = (long)real; return true; }
        number = 0;
        return false;
    }

    private static DateTimeOffset? Instant(JsonObject source, string member) =>
        Text(source, member) is { } text
        && DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var value)
            ? value
            : null;
}
