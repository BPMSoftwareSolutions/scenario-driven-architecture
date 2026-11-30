package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.expectThrows;
import static scenario.kernel.conformance.Conformance.object;
import static scenario.kernel.kernel.bootstrap.TrustedInvocationAuthority.TRUSTED_AUTHORITY_STALE;
import static scenario.kernel.kernel.bootstrap.TrustedInvocationAuthority.TRUSTED_BUDGET_EXHAUSTED;
import static scenario.kernel.kernel.bootstrap.TrustedInvocationAuthority.TRUSTED_CONTEXT_EXPIRED;
import static scenario.kernel.kernel.bootstrap.TrustedInvocationAuthority.TRUSTED_CONTEXT_INVALID;
import static scenario.kernel.kernel.bootstrap.TrustedInvocationAuthority.TRUSTED_CONTEXT_MISSING;
import static scenario.kernel.kernel.bootstrap.TrustedInvocationAuthority.TRUSTED_CONTEXT_REVOKED;
import static scenario.kernel.kernel.bootstrap.TrustedInvocationAuthority.TRUSTED_CONTEXT_SCOPE_MISMATCH;
import static scenario.kernel.kernel.bootstrap.TrustedInvocationAuthority.TRUSTED_INVOCATION_ALLOWED;
import static scenario.kernel.kernel.bootstrap.TrustedInvocationAuthority.TRUSTED_INVOCATION_REFUSALS;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.ExecutionFactEnvelope;
import scenario.kernel.kernel.bootstrap.TrustedInvocationAuthority;
import scenario.kernel.kernel.bootstrap.TrustedInvocationAuthority.Refusal;

/**
 * The declared trusted invocation authority in the Java binding
 * (kernel/semantic-authority/execution/trusted-invocation-authority.semantic-authority.json):
 * a sealed context and the resolved framing in, one bounded allow/deny decision
 * out. The cases are python's test_trusted_invocation_authority.py, node's and
 * C#'s TrustedInvocationAuthorityTests, plus the cross-host digests the law
 * requires (one context, one sealed byte sequence and one digest on every
 * host), pinned from the python and node bindings.
 *
 * <p>Not ported here: python's environment-material case (the channel key is a
 * host/consumer provider concern, KV-005; Java takes it from the channel through
 * {@code verificationFromChannel}). Of the six carrier cases, the three at the
 * boot's gate are {@link InvocationBootConformanceSuite}'s; the three that drive
 * the request-named invocation provider are {@link NestedInvocationConformanceSuite}'s.
 */
public final class TrustedInvocationAuthorityConformanceSuite {
    private static final String CHANNEL_KEY = "conformance-channel-key-0001";
    private static final String KEY_ID = "conformance-channel";
    private static final String NOW = "2026-10-14T00:30:00.000Z";
    private static final Pattern RFC3339_UTC = Pattern.compile("\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z");
    private static final Pattern DIGEST = Pattern.compile("sha256:[a-f0-9]{64}");

    // Pinned from python (trusted_invocation_authority.py) and node
    // (trusted-invocation-authority.mjs), which agree byte for byte.
    private static final String PINNED_REQUEST_DIGEST =
        "sha256:ecc2905acbe1c937f1308c7c5ff4fb35b249e1e0fc24af1fb0647b6b984c2a4c";
    private static final String PINNED_SIGNATURE = "b0e0810c5dda7597955cb9c352dc092c19b9ec995665afd5b32b5dcf2debee48";
    private static final String PINNED_ALLOW_REF =
        "sha256:a44b81dd0661860cc58eb16b7f8f39887487a2edd6ac610a702e542f79560c8f";
    private static final String PINNED_MISSING_REF =
        "sha256:8100afb8bcfe34bdb800351ef889b6db7e6226f067c2d231b27a19ec62957510";
    private static final String PINNED_CHILD_REF =
        "sha256:3c3e3dc617200ea0ff27c7d4c1c15056f84ee64ec0219b928487a43b040d3a74";
    private static final String PINNED_DEPTH_REFUSAL_REF =
        "sha256:33fae15e6ce2a8ebe1724099cdca555de7c929b3e7b61be3063a7fd93a8b1ba4";

    private static final Map<String, Object> BUSINESS = json(
        "{\"object\":\"capability\",\"verb\":\"invoke\",\"subject\":\"read-project-tracker\","
            + "\"namespace\":\"sidefx:capabilities\",\"input\":{\"view\":\"active\"}}");
    private static final String REQUEST_DIGEST = TrustedInvocationAuthority.trustedInvocationRequestDigest(BUSINESS);
    private static final Map<String, Object> FRAMING = framing("read-project-tracker");
    private static final Map<String, Object> PRESENTED = authority("generation:7", REQUEST_DIGEST);
    private static final Map<String, Object> SEALED =
        TrustedInvocationAuthority.sealTrustedInvocationContext(claim(), CHANNEL_KEY, KEY_ID);
    private static final String CHILD_DIGEST = "sha256:" + "d".repeat(64);
    private static final Map<String, Object> CHILD_SCOPE = framing("apply-declared-change");

    private TrustedInvocationAuthorityConformanceSuite() {}

    public static void main(String[] args) {
        Conformance suite = new Conformance("TRUSTED INVOCATION AUTHORITY");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) {
        suite.run("the declared authority pins the refusal vocabulary and the trustedContext member", () -> {
            Map<String, Object> rule = object(object(Conformance.json(
                "kernel/semantic-authority/execution/trusted-invocation-authority.semantic-authority.json")).get("rule"));
            assertJson(object(rule.get("refusals")).get("vocabulary"), TRUSTED_INVOCATION_REFUSALS, "vocabulary");
            assertEquals("trustedContext", object(rule.get("channel")).get("member"), "channel member");
            assertEquals(Set.of(TRUSTED_CONTEXT_MISSING, TRUSTED_CONTEXT_EXPIRED, TRUSTED_CONTEXT_REVOKED,
                TRUSTED_CONTEXT_INVALID, TRUSTED_CONTEXT_SCOPE_MISMATCH, TRUSTED_AUTHORITY_STALE,
                TRUSTED_BUDGET_EXHAUSTED), Set.copyOf(TRUSTED_INVOCATION_REFUSALS), "refusal set");
            assertEquals("verifyTrustedInvocation",
                object(object(rule.get("implementations")).get("java")).get("entry"), "declared java entry");
        });

        suite.run("a sealed context is admitted with the declared binding and no credential material", () -> {
            Map<String, Object> decision = verify(Map.of());
            assertEquals("allow", decision.get("disposition"), "disposition");
            assertEquals(TRUSTED_INVOCATION_ALLOWED, decision.get("reason"), "reason");
            check(DIGEST.matcher((String) decision.get("decisionRef")).matches(), "decisionRef is a digest");
            assertEquals("context:subject-alpha:session-1", decision.get("contextRef"), "contextRef");
            assertEquals("subject:alpha", decision.get("subject"), "subject");
            assertEquals("session:alpha:1", decision.get("session"), "session");
            assertEquals("https://identity.example.test", decision.get("issuer"), "issuer");
            assertEquals("sda-public-api", decision.get("audience"), "audience");
            assertEquals("sidefx:capabilities", decision.get("namespace"), "namespace");
            assertEquals("read-project-tracker", decision.get("capabilityId"), "capabilityId");
            check(decision.containsKey("scenarioId") && decision.get("scenarioId") == null, "scenarioId is null");
            assertEquals("invoke", decision.get("operation"), "operation");
            assertEquals("generation:7", decision.get("authorityGeneration"), "authorityGeneration");
            assertEquals(REQUEST_DIGEST, decision.get("requestDigest"), "requestDigest");
            assertJson(json("{\"effects\":2,\"steps\":10,\"timeMs\":60000}"), decision.get("budgets"), "budgets");
            assertEquals("active", decision.get("revocation"), "revocation");
            assertEquals("policy:mcp-tooling", object(decision.get("policy")).get("policyId"), "policyId");
            String written = JsonDocuments.canonicalize(decision);
            check(!written.contains("seal") && !written.contains("signature"), "no seal material in the decision");
            check(RFC3339_UTC.matcher((String) decision.get("decidedAt")).matches(), "decidedAt is RFC 3339 UTC");
        });

        suite.run("an absent context is missing and a forged or malformed context is invalid", () -> {
            Map<String, Object> verification = verification(Map.of());
            verification.remove("keyId");
            assertEquals(TRUSTED_CONTEXT_MISSING,
                TrustedInvocationAuthority.verifyTrustedInvocation(null, FRAMING, PRESENTED, verification).get("reason"),
                "missing");
            Map<String, Object> forged = TrustedInvocationAuthority.sealTrustedInvocationContext(
                claim(), "a-different-channel-key", KEY_ID);
            assertEquals(TRUSTED_CONTEXT_INVALID, reason(forged, verification), "forged key");
            Map<String, Object> handBuilt = object(copy(SEALED));
            object(handBuilt.get("seal")).put("signature", "b".repeat(64));
            assertEquals(TRUSTED_CONTEXT_INVALID, reason(handBuilt, verification), "hand-built signature");
            Map<String, Object> extraClaim = claim();
            extraClaim.put("callerSuppliedLabel", "pretend-authoritative");
            Map<String, Object> extra = TrustedInvocationAuthority.sealTrustedInvocationContext(extraClaim, CHANNEL_KEY, KEY_ID);
            assertEquals(TRUSTED_CONTEXT_INVALID, reason(extra, verification), "closed shape violation");
            Map<String, Object> noChannel = new LinkedHashMap<>();
            noChannel.put("now", NOW);
            assertEquals(TRUSTED_CONTEXT_INVALID, reason(SEALED, noChannel), "no channel material");
        });

        suite.run("an expired context is expired and a revoked context, session or subject is revoked", () -> {
            assertEquals(TRUSTED_CONTEXT_EXPIRED, verify(Map.of("now", "2026-10-14T01:00:01.000Z")).get("reason"), "expired");
            assertEquals(TRUSTED_CONTEXT_REVOKED,
                verify(Map.of("revokedContextRefs", List.of("context:subject-alpha:session-1"))).get("reason"), "context");
            assertEquals(TRUSTED_CONTEXT_REVOKED, verify(Map.of("revokedSessions", List.of("session:alpha:1"))).get("reason"), "session");
            assertEquals(TRUSTED_CONTEXT_REVOKED, verify(Map.of("revokedSubjects", List.of("subject:alpha"))).get("reason"), "subject");
        });

        suite.run("an untrusted issuer or a mismatched audience is invalid", () -> {
            assertEquals(TRUSTED_CONTEXT_INVALID,
                verify(Map.of("trustedIssuers", List.of("https://identity.other.test"))).get("reason"), "issuer");
            assertEquals(TRUSTED_CONTEXT_INVALID, verify(Map.of("audience", "some-other-api")).get("reason"), "audience");
            assertEquals("allow", verify(Map.of(
                "trustedIssuers", List.of("https://identity.example.test"), "audience", "sda-public-api"))
                .get("disposition"), "admitted");
        });

        suite.run("a stale authority generation is stale", () -> assertEquals(TRUSTED_AUTHORITY_STALE,
            TrustedInvocationAuthority.verifyTrustedInvocation(SEALED, FRAMING,
                authority("generation:8", REQUEST_DIGEST), verification(Map.of())).get("reason"), "stale"));

        suite.run("a target outside the granted scope or a rebound request digest is a scope mismatch", () -> {
            assertEquals(TRUSTED_CONTEXT_SCOPE_MISMATCH,
                TrustedInvocationAuthority.verifyTrustedInvocation(SEALED, framing("apply-declared-change"),
                    PRESENTED, verification(Map.of())).get("reason"), "elsewhere");
            assertEquals(TRUSTED_CONTEXT_SCOPE_MISMATCH,
                TrustedInvocationAuthority.verifyTrustedInvocation(SEALED, FRAMING,
                    authority("generation:7", "sha256:" + "c".repeat(64)), verification(Map.of())).get("reason"), "rebound");
        });

        suite.run("consumed budgets exhaust the grant and remaining budgets are reported", () -> {
            assertEquals(TRUSTED_BUDGET_EXHAUSTED, verify(Map.of("consumed", Map.of("effects", 2L))).get("reason"), "exhausted");
            Map<String, Object> spent = verify(Map.of("consumed", Map.of("effects", 1L, "steps", 3L, "timeMs", 1000L)));
            assertEquals("allow", spent.get("disposition"), "spent disposition");
            assertJson(json("{\"effects\":1,\"steps\":7,\"timeMs\":59000}"), spent.get("budgets"), "remaining");
        });

        suite.run("a nested context may only narrow scope and budgets, never broaden", () -> {
            Map<String, Object> allow = verify(Map.of());
            Map<String, Object> wrapper = narrow(allow, CHILD_SCOPE, budgets(1, 4, 20000), CHILD_DIGEST);
            Map<String, Object> child = TrustedInvocationAuthority.verifyTrustedInvocation(
                wrapper, CHILD_SCOPE, authority("generation:7", CHILD_DIGEST), channel());
            assertEquals("allow", child.get("disposition"), "child disposition");
            assertEquals("context:subject-alpha:session-1", child.get("inheritedFrom"), "inheritedFrom");
            assertEquals(wrapper.get("inheritedFrom"), child.get("contextRef"), "child contextRef");
            assertEquals("apply-declared-change", child.get("capabilityId"), "child capabilityId");
            assertJson(budgets(1, 4, 20000), child.get("budgets"), "child budgets");

            Map<String, Object> notGrantedScope = new LinkedHashMap<>(CHILD_SCOPE);
            notGrantedScope.put("capabilityId", "not-granted");
            assertEquals(TRUSTED_CONTEXT_SCOPE_MISMATCH, expectThrows(Refusal.class,
                () -> narrow(allow, notGrantedScope, budgets(1, 1, 1000), CHILD_DIGEST), "not granted").getMessage(), "not granted");
            assertEquals(TRUSTED_CONTEXT_SCOPE_MISMATCH, expectThrows(Refusal.class,
                () -> narrow(allow, CHILD_SCOPE, budgets(3, 1, 1000), CHILD_DIGEST), "broadened budget").getMessage(),
                "broadened budget");
            assertEquals(TRUSTED_CONTEXT_INVALID, expectThrows(Refusal.class,
                () -> narrow(allow, CHILD_SCOPE, budgets(1, 1, 1000), null), "missing digest").getMessage(), "missing digest");

            Map<String, Object> broadened = object(copy(wrapper));
            object(broadened.get("scope")).put("capabilityId", "not-granted");
            assertEquals(TRUSTED_CONTEXT_SCOPE_MISMATCH, TrustedInvocationAuthority.verifyTrustedInvocation(
                broadened, notGrantedScope, authority("generation:7", CHILD_DIGEST), channel()).get("reason"), "broadened wrapper");
        });

        suite.run("a wrapper naming another parent is invalid and a rebound generation is a scope mismatch", () -> {
            Map<String, Object> wrapper = narrow(verify(Map.of()), CHILD_SCOPE, budgets(1, 4, 20000), CHILD_DIGEST);
            Map<String, Object> otherParent = object(copy(wrapper));
            otherParent.put("inheritedFrom", "context:other");
            assertEquals(TRUSTED_CONTEXT_INVALID, TrustedInvocationAuthority.verifyTrustedInvocation(
                otherParent, CHILD_SCOPE, authority("generation:7", CHILD_DIGEST), channel()).get("reason"), "other parent");
            Map<String, Object> rebound = object(copy(wrapper));
            object(rebound.get("authority")).put("generation", "generation:9");
            assertEquals(TRUSTED_CONTEXT_SCOPE_MISMATCH, TrustedInvocationAuthority.verifyTrustedInvocation(
                rebound, CHILD_SCOPE, authority("generation:9", CHILD_DIGEST), channel()).get("reason"), "rebound generation");
        });

        suite.run("an inheritance chain of eight levels verifies and a ninth level is invalid", () -> {
            Map<String, Object> wrapper = narrow(verify(Map.of()), CHILD_SCOPE, budgets(1, 4, 20000), CHILD_DIGEST);
            Map<String, Object> eight = nest(wrapper, 8);
            Map<String, Object> eightDecision = TrustedInvocationAuthority.verifyTrustedInvocation(
                eight, CHILD_SCOPE, authority("generation:7", CHILD_DIGEST), channel());
            assertEquals("allow", eightDecision.get("disposition"), "eight levels");
            assertEquals(PINNED_CHILD_REF, eightDecision.get("decisionRef"), "eight-level decisionRef");
            Map<String, Object> nine = TrustedInvocationAuthority.verifyTrustedInvocation(
                nest(wrapper, 9), CHILD_SCOPE, authority("generation:7", CHILD_DIGEST), channel());
            assertEquals(TRUSTED_CONTEXT_INVALID, nine.get("reason"), "nine levels");
            assertEquals(PINNED_DEPTH_REFUSAL_REF, nine.get("decisionRef"), "nine-level decisionRef");
        });

        suite.run("the request digest binds business data only, never the trusted context", () -> {
            Map<String, Object> carried = new LinkedHashMap<>(BUSINESS);
            carried.put("trustedContext", SEALED);
            assertEquals(REQUEST_DIGEST, TrustedInvocationAuthority.trustedInvocationRequestDigest(carried), "context excluded");
            Map<String, Object> other = new LinkedHashMap<>(BUSINESS);
            other.put("input", Map.of("view", "other"));
            check(!REQUEST_DIGEST.equals(TrustedInvocationAuthority.trustedInvocationRequestDigest(other)), "business bound");
        });

        suite.run("every refusal is a declared vocabulary value and converts to a non-execution outcome", () -> {
            List<Map<String, Object>> denials = List.of(
                TrustedInvocationAuthority.verifyTrustedInvocation(null, FRAMING, PRESENTED, channel()),
                verify(Map.of("now", "2026-10-14T02:00:00.000Z")),
                verify(Map.of("revokedSessions", List.of("session:alpha:1"))),
                verify(Map.of("consumed", Map.of("steps", 10L))),
                TrustedInvocationAuthority.verifyTrustedInvocation(SEALED, FRAMING,
                    authority("generation:1", REQUEST_DIGEST), channel()),
                TrustedInvocationAuthority.verifyTrustedInvocation(SEALED, FRAMING, PRESENTED, Map.of("now", NOW)),
                TrustedInvocationAuthority.verifyTrustedInvocation(SEALED, framing("elsewhere"), PRESENTED, channel()));
            for (Map<String, Object> decision : denials) {
                assertEquals("deny", decision.get("disposition"), "disposition");
                check(TRUSTED_INVOCATION_REFUSALS.contains(decision.get("reason")), "declared: " + decision.get("reason"));
                check(DIGEST.matcher((String) decision.get("decisionRef")).matches(), "decisionRef");
            }
            Refusal refusal = TrustedInvocationAuthority.trustedInvocationRefusal(denials.get(0));
            assertEquals(denials.get(0).get("reason"), refusal.getMessage(), "refusal message");
            assertJson(denials.get(0), refusal.details().get("decision"), "refusal details");
            assertEquals(TRUSTED_CONTEXT_INVALID, TrustedInvocationAuthority.trustedInvocationRefusal(null).reason(), "default");
        });

        suite.run("verification material comes from the host channel and fails closed when absent", () -> {
            check(TrustedInvocationAuthority.verificationFromChannel(null, null) == null, "absent key");
            check(TrustedInvocationAuthority.verificationFromChannel("", KEY_ID) == null, "empty key");
            assertJson(Map.of("channelKey", CHANNEL_KEY), TrustedInvocationAuthority.verificationFromChannel(CHANNEL_KEY, null),
                "key only");
            assertJson(Map.of("channelKey", CHANNEL_KEY, "keyId", KEY_ID),
                TrustedInvocationAuthority.verificationFromChannel(CHANNEL_KEY, KEY_ID), "key and key id");
        });

        suite.run("one context has one sealed byte sequence and one digest on every host", () -> {
            assertEquals(PINNED_REQUEST_DIGEST, REQUEST_DIGEST, "request digest");
            assertEquals(PINNED_SIGNATURE, object(SEALED.get("seal")).get("signature"), "seal signature");
            assertEquals(PINNED_ALLOW_REF, verify(Map.of()).get("decisionRef"), "allow decisionRef");
            assertEquals(PINNED_MISSING_REF, TrustedInvocationAuthority.verifyTrustedInvocation(
                null, FRAMING, PRESENTED, Map.of("channelKey", "x", "now", NOW)).get("decisionRef"), "missing decisionRef");
            Map<String, Object> wrapper = narrow(verify(Map.of()), CHILD_SCOPE, budgets(1, 4, 20000), CHILD_DIGEST);
            assertEquals(PINNED_CHILD_REF, TrustedInvocationAuthority.verifyTrustedInvocation(
                wrapper, CHILD_SCOPE, authority("generation:7", CHILD_DIGEST), channel()).get("decisionRef"), "child decisionRef");
        });

        suite.run("a decimal budget seals and decides as its integer does", () -> {
            Map<String, Object> decimalClaim = object(JsonDocuments.parse(JsonDocuments.canonicalize(claim())
                .replace("\"effects\":2,", "\"effects\":2.0,")));
            check(decimalClaim.toString().contains("effects=2.0"), "the claim carries a decimal budget");
            Map<String, Object> sealed = TrustedInvocationAuthority.sealTrustedInvocationContext(decimalClaim, CHANNEL_KEY, KEY_ID);
            assertEquals(PINNED_SIGNATURE, object(sealed.get("seal")).get("signature"), "decimal seal");
            Map<String, Object> decision = TrustedInvocationAuthority.verifyTrustedInvocation(
                sealed, FRAMING, PRESENTED, verification(Map.of()));
            assertEquals("allow", decision.get("disposition"), "decimal disposition");
            assertEquals(PINNED_ALLOW_REF, decision.get("decisionRef"), "decimal decisionRef");
        });

        suite.run("verification never mutates the sealed context, the framing or the material", () -> {
            Object sealed = copy(SEALED);
            Object framing = copy(FRAMING);
            Map<String, Object> verification = verification(Map.of("consumed", Map.of("effects", 1L)));
            Object material = copy(verification);
            TrustedInvocationAuthority.verifyTrustedInvocation(SEALED, FRAMING, PRESENTED, verification);
            assertJson(sealed, SEALED, "sealed context");
            assertJson(framing, FRAMING, "framing");
            assertJson(material, verification, "material");
        });

        suite.run("a verified decision carries the session into the correlation capture (R4)", () -> {
            Map<String, Object> record = ExecutionFactEnvelope.correlationCaptureRecord("root:1", verify(Map.of()));
            assertJson(json("{\"observationType\":\"execution-correlation-capture.v1\",\"rootExecutionId\":\"root:1\","
                + "\"correlationRef\":\"session:alpha:1\"}"), record, "correlation capture");
            check(ExecutionFactEnvelope.correlationCaptureRecord("root:1", verify(Map.of("audience", "other"))) == null,
                "a deny decision captures no correlation");
            check(ExecutionFactEnvelope.correlationCaptureRecord("root:1", null) == null, "no decision, no correlation");
        });
    }

    // ------------------------------------------------------------------ fixtures

    private static Map<String, Object> claim() {
        Map<String, Object> claim = json("{\"contextRef\":\"context:subject-alpha:session-1\","
            + "\"version\":\"sda-trusted-invocation-authority.v1\",\"subject\":\"subject:alpha\","
            + "\"session\":\"session:alpha:1\",\"issuer\":\"https://identity.example.test\","
            + "\"audience\":\"sda-public-api\",\"issuedAt\":\"2026-10-14T00:00:00.000Z\","
            + "\"expiresAt\":\"2026-10-14T01:00:00.000Z\","
            + "\"scope\":{\"namespace\":\"sidefx:capabilities\",\"capabilityId\":\"read-project-tracker\","
            + "\"scenarioId\":null,\"operation\":\"invoke\"},"
            + "\"budgets\":{\"effects\":2,\"steps\":10,\"timeMs\":60000},"
            + "\"policy\":{\"policyId\":\"policy:mcp-tooling\",\"revision\":\"1\"},"
            + "\"delegation\":{\"scope\":{\"namespace\":\"sidefx:capabilities\","
            + "\"capabilityId\":[\"read-project-tracker\",\"apply-declared-change\"],\"scenarioId\":null,"
            + "\"operation\":\"invoke\"},\"budgets\":{\"effects\":1,\"steps\":5,\"timeMs\":30000}}}");
        claim.put("authority", authority("generation:7", REQUEST_DIGEST));
        return claim;
    }

    private static Map<String, Object> framing(String capabilityId) {
        Map<String, Object> framing = new LinkedHashMap<>();
        framing.put("namespace", "sidefx:capabilities");
        framing.put("capabilityId", capabilityId);
        framing.put("scenarioId", null);
        framing.put("operation", "invoke");
        return framing;
    }

    private static Map<String, Object> authority(String generation, String requestDigest) {
        Map<String, Object> authority = new LinkedHashMap<>();
        authority.put("generation", generation);
        authority.put("requestDigest", requestDigest);
        return authority;
    }

    private static Map<String, Object> budgets(long effects, long steps, long timeMs) {
        Map<String, Object> budgets = new LinkedHashMap<>();
        budgets.put("effects", effects);
        budgets.put("steps", steps);
        budgets.put("timeMs", timeMs);
        return budgets;
    }

    private static Map<String, Object> verification(Map<String, Object> overrides) {
        Map<String, Object> verification = new LinkedHashMap<>();
        verification.put("channelKey", CHANNEL_KEY);
        verification.put("keyId", KEY_ID);
        verification.put("now", NOW);
        verification.putAll(overrides);
        return verification;
    }

    private static Map<String, Object> channel() {
        Map<String, Object> verification = new LinkedHashMap<>();
        verification.put("channelKey", CHANNEL_KEY);
        verification.put("now", NOW);
        return verification;
    }

    private static Map<String, Object> verify(Map<String, Object> overrides) {
        return TrustedInvocationAuthority.verifyTrustedInvocation(SEALED, FRAMING, PRESENTED, verification(overrides));
    }

    private static Object reason(Map<String, Object> context, Map<String, Object> verification) {
        return TrustedInvocationAuthority.verifyTrustedInvocation(context, FRAMING, PRESENTED, verification).get("reason");
    }

    private static Map<String, Object> narrow(
        Map<String, Object> decision, Map<String, Object> scope, Map<String, Object> budgets, String requestDigest
    ) {
        Map<String, Object> verified = new LinkedHashMap<>();
        verified.put("decision", decision);
        verified.put("context", SEALED);
        Map<String, Object> narrowing = new LinkedHashMap<>();
        narrowing.put("scope", scope);
        narrowing.put("budgets", budgets);
        if (requestDigest != null) narrowing.put("requestDigest", requestDigest);
        return TrustedInvocationAuthority.narrowTrustedInvocationContext(verified, narrowing);
    }

    /** {@code levels} copies of the wrapper, each the parent of the next, over the sealed root. */
    private static Map<String, Object> nest(Map<String, Object> wrapper, int levels) {
        Object context = SEALED;
        for (int level = 0; level < levels; level++) {
            Map<String, Object> next = object(copy(wrapper));
            next.put("parent", context);
            context = next;
        }
        return object(context);
    }

    private static Map<String, Object> json(String text) {
        return object(JsonDocuments.parse(text));
    }
}
