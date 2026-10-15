using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The trusted invocation authority
/// (kernel/semantic-authority/execution/trusted-invocation-authority.semantic-authority.json),
/// C# binding: a sealed context and the resolved framing in, one bounded
/// allow/deny decision out. The seal is the verified-channel proof; the request,
/// the model and catalog text can never manufacture it. Refusals use the
/// declared vocabulary exactly, and a nested invocation may only narrow scope
/// and budgets, never broaden them. The same law holds in Node and Python.
/// </summary>
public sealed class TrustedInvocationAuthorityTests
{
    private const string ChannelKey = "conformance-channel-key-0001";
    private const string KeyId = "conformance-channel";
    private static readonly DateTimeOffset Now = DateTimeOffset.Parse("2026-10-14T00:30:00.000Z");
    private static readonly string[] RefusalVocabulary =
    [
        "TRUSTED_CONTEXT_MISSING", "TRUSTED_CONTEXT_EXPIRED", "TRUSTED_CONTEXT_REVOKED",
        "TRUSTED_CONTEXT_INVALID", "TRUSTED_CONTEXT_SCOPE_MISMATCH", "TRUSTED_AUTHORITY_STALE",
        "TRUSTED_BUDGET_EXHAUSTED"
    ];

    private static readonly JsonObject Business = new()
    {
        ["object"] = "capability",
        ["verb"] = "invoke",
        ["subject"] = "read-project-tracker",
        ["namespace"] = "sidefx:capabilities",
        ["input"] = new JsonObject { ["view"] = "active" }
    };

    private static JsonObject Claim() => new()
    {
        ["contextRef"] = "context:subject-alpha:session-1",
        ["version"] = "sda-trusted-invocation-authority.v1",
        ["subject"] = "subject:alpha",
        ["session"] = "session:alpha:1",
        ["issuer"] = "https://identity.example.test",
        ["audience"] = "sda-public-api",
        ["issuedAt"] = "2026-10-14T00:00:00.000Z",
        ["expiresAt"] = "2026-10-14T01:00:00.000Z",
        ["scope"] = new JsonObject
        {
            ["namespace"] = "sidefx:capabilities",
            ["capabilityId"] = "read-project-tracker",
            ["scenarioId"] = null,
            ["operation"] = "invoke"
        },
        ["authority"] = new JsonObject
        {
            ["generation"] = "generation:7",
            ["requestDigest"] = TrustedInvocationAuthority.RequestDigest(Business)
        },
        ["budgets"] = new JsonObject { ["effects"] = 2, ["steps"] = 10, ["timeMs"] = 60000 },
        ["policy"] = new JsonObject { ["policyId"] = "policy:mcp-tooling", ["revision"] = "1" },
        ["delegation"] = new JsonObject
        {
            ["scope"] = new JsonObject
            {
                ["namespace"] = "sidefx:capabilities",
                ["capabilityId"] = new JsonArray("read-project-tracker", "apply-declared-change"),
                ["scenarioId"] = null,
                ["operation"] = "invoke"
            },
            ["budgets"] = new JsonObject { ["effects"] = 1, ["steps"] = 5, ["timeMs"] = 30000 }
        }
    };

    private static JsonObject Sealed() => TrustedInvocationAuthority.SealTrustedInvocationContext(Claim(), ChannelKey, KeyId);

    private static JsonObject Framing() =>
        TrustedInvocationAuthority.InvocationFraming("read-project-tracker", "sidefx:capabilities", null, "invoke");

    private static JsonObject Presented() => new()
    {
        ["generation"] = "generation:7",
        ["requestDigest"] = TrustedInvocationAuthority.RequestDigest(Business)
    };

    private static JsonObject Verification(JsonObject? overrides = null)
    {
        var verification = new JsonObject { ["channelKey"] = ChannelKey, ["keyId"] = KeyId };
        if (overrides is not null)
            foreach (var member in overrides) verification[member.Key] = member.Value?.DeepClone();
        return verification;
    }

    private static JsonObject Verify(JsonNode? context = null, JsonObject? framing = null,
        JsonObject? authority = null, JsonObject? verification = null, DateTimeOffset? now = null) =>
        TrustedInvocationAuthority.VerifyTrustedInvocation(
            context ?? Sealed(), framing ?? Framing(), authority ?? Presented(),
            verification ?? Verification(), now ?? Now);

    [Fact]
    public void A_sealed_context_is_admitted_with_the_declared_binding_and_no_credential_material()
    {
        var decision = Verify();
        Assert.Equal("allow", decision["disposition"]!.GetValue<string>());
        Assert.Equal(TrustedInvocationAuthority.Allowed, decision["reason"]!.GetValue<string>());
        Assert.StartsWith("sha256:", decision["decisionRef"]!.GetValue<string>());
        Assert.Equal("context:subject-alpha:session-1", decision["contextRef"]!.GetValue<string>());
        Assert.Equal("subject:alpha", decision["subject"]!.GetValue<string>());
        Assert.Equal("session:alpha:1", decision["session"]!.GetValue<string>());
        Assert.Equal("sidefx:capabilities", decision["namespace"]!.GetValue<string>());
        Assert.Equal("read-project-tracker", decision["capabilityId"]!.GetValue<string>());
        Assert.Equal("generation:7", decision["authorityGeneration"]!.GetValue<string>());
        Assert.Equal(2L, decision["budgets"]!["effects"]!.GetValue<long>());
        Assert.Equal("policy:mcp-tooling", decision["policy"]!["policyId"]!.GetValue<string>());
        var written = decision.ToJsonString();
        Assert.DoesNotContain("seal", written);
        Assert.DoesNotContain("signature", written);
    }

    [Fact]
    public void An_absent_context_is_missing_and_a_forged_or_malformed_context_is_invalid()
    {
        var missing = TrustedInvocationAuthority.VerifyTrustedInvocation(
            null, Framing(), Presented(), Verification(), Now);
        Assert.Equal("TRUSTED_CONTEXT_MISSING", missing["reason"]!.GetValue<string>());

        var forged = TrustedInvocationAuthority.SealTrustedInvocationContext(Claim(), "a-different-channel-key", KeyId);
        Assert.Equal("TRUSTED_CONTEXT_INVALID", Verify(context: forged)["reason"]!.GetValue<string>());

        var handBuilt = (JsonObject)Sealed().DeepClone();
        ((JsonObject)handBuilt["seal"]!)["signature"] = new string('b', 64);
        Assert.Equal("TRUSTED_CONTEXT_INVALID", Verify(context: handBuilt)["reason"]!.GetValue<string>());

        var claim = Claim();
        claim["callerSuppliedLabel"] = "pretend-authoritative";
        var extra = TrustedInvocationAuthority.SealTrustedInvocationContext(claim, ChannelKey, KeyId);
        Assert.Equal("TRUSTED_CONTEXT_INVALID", Verify(context: extra)["reason"]!.GetValue<string>());

        var noKey = new JsonObject { ["keyId"] = KeyId };
        Assert.Equal("TRUSTED_CONTEXT_INVALID", Verify(verification: noKey)["reason"]!.GetValue<string>());
    }

    [Fact]
    public void An_expired_context_is_expired_and_a_revoked_context_session_or_subject_is_revoked()
    {
        Assert.Equal("TRUSTED_CONTEXT_EXPIRED",
            Verify(now: DateTimeOffset.Parse("2026-10-14T01:00:01.000Z"))["reason"]!.GetValue<string>());
        Assert.Equal("TRUSTED_CONTEXT_REVOKED",
            Verify(verification: Verification(new JsonObject { ["revokedContextRefs"] = new JsonArray("context:subject-alpha:session-1") }))["reason"]!.GetValue<string>());
        Assert.Equal("TRUSTED_CONTEXT_REVOKED",
            Verify(verification: Verification(new JsonObject { ["revokedSessions"] = new JsonArray("session:alpha:1") }))["reason"]!.GetValue<string>());
        Assert.Equal("TRUSTED_CONTEXT_REVOKED",
            Verify(verification: Verification(new JsonObject { ["revokedSubjects"] = new JsonArray("subject:alpha") }))["reason"]!.GetValue<string>());
    }

    [Fact]
    public void An_untrusted_issuer_or_a_mismatched_audience_is_invalid()
    {
        Assert.Equal("TRUSTED_CONTEXT_INVALID",
            Verify(verification: Verification(new JsonObject { ["trustedIssuers"] = new JsonArray("https://identity.other.test") }))["reason"]!.GetValue<string>());
        Assert.Equal("TRUSTED_CONTEXT_INVALID",
            Verify(verification: Verification(new JsonObject { ["audience"] = "some-other-api" }))["reason"]!.GetValue<string>());
        var admitted = Verify(verification: Verification(new JsonObject
        {
            ["trustedIssuers"] = new JsonArray("https://identity.example.test"),
            ["audience"] = "sda-public-api"
        }));
        Assert.Equal("allow", admitted["disposition"]!.GetValue<string>());
    }

    [Fact]
    public void A_stale_authority_generation_is_stale()
    {
        var stale = TrustedInvocationAuthority.VerifyTrustedInvocation(
            Sealed(), Framing(),
            new JsonObject { ["generation"] = "generation:8", ["requestDigest"] = TrustedInvocationAuthority.RequestDigest(Business) },
            Verification(), Now);
        Assert.Equal("TRUSTED_AUTHORITY_STALE", stale["reason"]!.GetValue<string>());
    }

    [Fact]
    public void A_target_outside_the_granted_scope_or_a_rebound_request_digest_is_a_scope_mismatch()
    {
        var elsewhere = TrustedInvocationAuthority.VerifyTrustedInvocation(
            Sealed(),
            TrustedInvocationAuthority.InvocationFraming("apply-declared-change", "sidefx:capabilities", null, "invoke"),
            Presented(), Verification(), Now);
        Assert.Equal("TRUSTED_CONTEXT_SCOPE_MISMATCH", elsewhere["reason"]!.GetValue<string>());

        var rebound = TrustedInvocationAuthority.VerifyTrustedInvocation(
            Sealed(), Framing(),
            new JsonObject { ["generation"] = "generation:7", ["requestDigest"] = "sha256:" + new string('c', 64) },
            Verification(), Now);
        Assert.Equal("TRUSTED_CONTEXT_SCOPE_MISMATCH", rebound["reason"]!.GetValue<string>());
    }

    [Fact]
    public void Consumed_budgets_exhaust_the_grant_and_remaining_budgets_are_reported()
    {
        var exhausted = Verify(verification: Verification(new JsonObject
        {
            ["consumed"] = new JsonObject { ["effects"] = 2 }
        }));
        Assert.Equal("TRUSTED_BUDGET_EXHAUSTED", exhausted["reason"]!.GetValue<string>());

        var spent = Verify(verification: Verification(new JsonObject
        {
            ["consumed"] = new JsonObject { ["effects"] = 1, ["steps"] = 3, ["timeMs"] = 1000 }
        }));
        Assert.Equal("allow", spent["disposition"]!.GetValue<string>());
        Assert.Equal(1, spent["budgets"]!["effects"]!.GetValue<long>());
        Assert.Equal(7, spent["budgets"]!["steps"]!.GetValue<long>());
        Assert.Equal(59000, spent["budgets"]!["timeMs"]!.GetValue<long>());
    }

    [Fact]
    public void A_nested_context_may_only_narrow_scope_and_budgets_never_broaden()
    {
        var allow = Verify();
        var childFraming = TrustedInvocationAuthority.InvocationFraming(
            "apply-declared-change", "sidefx:capabilities", null, "invoke");
        var childRequest = new JsonObject
        {
            ["object"] = "capability", ["verb"] = "invoke", ["subject"] = "apply-declared-change",
            ["namespace"] = "sidefx:capabilities"
        };
        var childDigest = TrustedInvocationAuthority.RequestDigest(childRequest);
        var wrapper = TrustedInvocationAuthority.NarrowTrustedInvocation(
            Sealed(), allow, childFraming, childDigest);

        var child = TrustedInvocationAuthority.VerifyTrustedInvocation(
            wrapper, childFraming,
            new JsonObject { ["generation"] = "generation:7", ["requestDigest"] = childDigest },
            Verification(), Now);
        Assert.Equal("allow", child["disposition"]!.GetValue<string>());
        Assert.Equal("context:subject-alpha:session-1", child["inheritedFrom"]!.GetValue<string>());
        Assert.Equal("apply-declared-change", child["capabilityId"]!.GetValue<string>());
        Assert.Equal(1, child["budgets"]!["effects"]!.GetValue<long>());

        var notGranted = TrustedInvocationAuthority.InvocationFraming(
            "not-granted", "sidefx:capabilities", null, "invoke");
        Assert.Throws<InvalidOperationException>(() => TrustedInvocationAuthority.NarrowTrustedInvocation(
            Sealed(), allow, notGranted, childDigest));

        Assert.Throws<InvalidOperationException>(() => TrustedInvocationAuthority.NarrowTrustedInvocation(
            Sealed(), allow, childFraming, string.Empty));
    }

    [Fact]
    public void The_request_digest_binds_business_data_only_never_the_trusted_context()
    {
        var withContext = (JsonObject)Business.DeepClone();
        withContext["trustedContext"] = Sealed();
        Assert.Equal(TrustedInvocationAuthority.RequestDigest(Business),
            TrustedInvocationAuthority.RequestDigest(withContext));
        var otherInput = (JsonObject)Business.DeepClone();
        otherInput["input"] = new JsonObject { ["view"] = "other" };
        Assert.NotEqual(TrustedInvocationAuthority.RequestDigest(Business),
            TrustedInvocationAuthority.RequestDigest(otherInput));
    }

    [Fact]
    public void Every_refusal_is_a_declared_vocabulary_value_with_a_decision_ref()
    {
        var denials = new[]
        {
            TrustedInvocationAuthority.VerifyTrustedInvocation(null, Framing(), Presented(), Verification(), Now),
            TrustedInvocationAuthority.SealTrustedInvocationContext(Claim(), "another-key", KeyId) is var forged
                ? Verify(context: forged) : new JsonObject(),
            Verify(now: DateTimeOffset.Parse("2026-10-14T02:00:00.000Z")),
            Verify(verification: Verification(new JsonObject { ["revokedSessions"] = new JsonArray("session:alpha:1") })),
            Verify(verification: Verification(new JsonObject { ["consumed"] = new JsonObject { ["steps"] = 10 } })),
            TrustedInvocationAuthority.VerifyTrustedInvocation(Sealed(), Framing(),
                new JsonObject { ["generation"] = "generation:1", ["requestDigest"] = TrustedInvocationAuthority.RequestDigest(Business) },
                Verification(), Now),
            TrustedInvocationAuthority.VerifyTrustedInvocation(Sealed(),
                TrustedInvocationAuthority.InvocationFraming("read-project-tracker", "sidefx:capabilities", null, "invoke"),
                Presented(), new JsonObject { ["keyId"] = KeyId }, Now)
        };
        foreach (var decision in denials)
        {
            Assert.Equal("deny", decision["disposition"]!.GetValue<string>());
            Assert.Contains(decision["reason"]!.GetValue<string>(), RefusalVocabulary);
            Assert.StartsWith("sha256:", decision["decisionRef"]!.GetValue<string>());
        }
    }
}
