package scenario.kernel.kernel.bootstrap;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import scenario.kernel.adapters.CanonicalRecord;

/**
 * The Java binding of the declared trusted invocation authority
 * (kernel/semantic-authority/execution/trusted-invocation-authority.semantic-authority.json,
 * law {@code opaque-context-bounded-decision}): an opaque sealed context and
 * the resolved invocation framing go in, one bounded allow/deny decision comes
 * out.
 *
 * <p>The seal is the verified-channel proof: the channel mints the context with
 * {@link #sealTrustedInvocationContext} and a key only it holds; the request,
 * the model and catalog text can never manufacture it. The seal and every
 * digest are computed over the canonical semantic record
 * ({@link CanonicalRecord#write}), so one context has one sealed byte sequence
 * and one digest on every host. Refusals use the declared vocabulary exactly
 * and are decisions, never thrown outcomes; {@link Refusal} converts a deny
 * decision into a non-execution outcome.
 *
 * <p>The verification material (seal key, revocations, issuers, audience,
 * consumed budgets) is supplied by the caller: the trusted channel is a
 * host/consumer provider (ADR-0016, KV-005), so this binding reads no
 * environment, credential store or vault.
 *
 * <p>Mirrors python {@code kernel/bootstrap/trusted_invocation_authority.py},
 * node {@code kernel/bootstrap/trusted-invocation-authority.mjs} and C#
 * {@code bootstrap/TrustedInvocationAuthority.cs}: same sealed context shape,
 * same check order, same decision shapes.
 */
public final class TrustedInvocationAuthority {
    public static final String TRUSTED_INVOCATION_CONTEXT_VERSION = "sda-trusted-invocation-authority.v1";
    public static final String TRUSTED_INVOCATION_INHERITANCE_VERSION = "trusted-invocation-inheritance.v1";
    public static final String TRUSTED_INVOCATION_ALLOWED = "TRUSTED_INVOCATION_ALLOWED";

    public static final String TRUSTED_CONTEXT_MISSING = "TRUSTED_CONTEXT_MISSING";
    public static final String TRUSTED_CONTEXT_EXPIRED = "TRUSTED_CONTEXT_EXPIRED";
    public static final String TRUSTED_CONTEXT_REVOKED = "TRUSTED_CONTEXT_REVOKED";
    public static final String TRUSTED_CONTEXT_INVALID = "TRUSTED_CONTEXT_INVALID";
    public static final String TRUSTED_CONTEXT_SCOPE_MISMATCH = "TRUSTED_CONTEXT_SCOPE_MISMATCH";
    public static final String TRUSTED_AUTHORITY_STALE = "TRUSTED_AUTHORITY_STALE";
    public static final String TRUSTED_BUDGET_EXHAUSTED = "TRUSTED_BUDGET_EXHAUSTED";
    public static final List<String> TRUSTED_INVOCATION_REFUSALS = List.of(
        TRUSTED_CONTEXT_MISSING,
        TRUSTED_CONTEXT_EXPIRED,
        TRUSTED_CONTEXT_REVOKED,
        TRUSTED_CONTEXT_INVALID,
        TRUSTED_CONTEXT_SCOPE_MISMATCH,
        TRUSTED_AUTHORITY_STALE,
        TRUSTED_BUDGET_EXHAUSTED);

    private static final String SEAL_ALGORITHM = "hmac-sha256";
    private static final String DIGEST_ALGORITHM = "sha256";
    private static final List<String> SCOPE_MEMBERS = List.of("namespace", "capabilityId", "scenarioId", "operation");
    private static final List<String> BUDGET_MEMBERS = List.of("effects", "steps", "timeMs");
    private static final List<String> SEALED_MEMBERS = List.of(
        "contextRef", "version", "subject", "session", "issuer", "audience",
        "issuedAt", "expiresAt", "scope", "authority", "budgets", "policy",
        "delegation", "seal");
    private static final List<String> INHERITANCE_MEMBERS = List.of(
        "delegationType", "inheritedFrom", "scope", "budgets", "authority", "parent");
    private static final int MAXIMUM_INHERITANCE_DEPTH = 8;
    private static final Pattern SIGNATURE_PATTERN = Pattern.compile("[a-f0-9]{64}");
    private static final DateTimeFormatter DECIDED_AT =
        DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC);

    private TrustedInvocationAuthority() {}

    // ------------------------------------------------------------------ minting

    /**
     * The request digest binds a trusted context to the exact target request.
     * The {@code trustedContext} member is excluded: the channel binds business
     * request data, never the context that carries it.
     */
    public static String trustedInvocationRequestDigest(Object request) {
        if (!(request instanceof Map<?, ?> map)) throw new Refusal(denial(TRUSTED_CONTEXT_INVALID));
        Map<String, Object> business = new LinkedHashMap<>();
        for (Map.Entry<?, ?> entry : map.entrySet()) {
            if (!"trustedContext".equals(entry.getKey())) business.put(String.valueOf(entry.getKey()), entry.getValue());
        }
        return digestOf(business);
    }

    /** Mints one sealed context with the default key id {@code trusted-channel}. */
    public static Map<String, Object> sealTrustedInvocationContext(Object claim, Object channelKey) {
        return sealTrustedInvocationContext(claim, channelKey, "trusted-channel");
    }

    /**
     * Mints one sealed trusted context over the declared claim. The channel that
     * owns the verified key calls this; the runtime and the caller never do. The
     * signature covers every declared member including the seal identity and
     * not the signature itself.
     */
    public static Map<String, Object> sealTrustedInvocationContext(Object claim, Object channelKey, Object keyId) {
        if (!(claim instanceof Map<?, ?>) || !channelKeyUsable(channelKey)) {
            throw new Refusal(denial(TRUSTED_CONTEXT_INVALID));
        }
        Map<String, Object> payload = object(deepCopy(claim));
        Object declaredKeyId = keyId;
        if (payload.get("seal") instanceof Map<?, ?> existing && existing.get("keyId") != null) {
            declaredKeyId = existing.get("keyId");
        }
        Map<String, Object> seal = new LinkedHashMap<>();
        seal.put("algorithm", SEAL_ALGORITHM);
        seal.put("keyId", declaredKeyId);
        seal.put("signature", "");
        payload.put("seal", seal);
        seal.put("signature", signatureOver(payload, channelKey));
        return payload;
    }

    // ------------------------------------------------------------------ verification

    /**
     * Verifies one trusted context against the resolved invocation framing and
     * the freshly read authority generation and request digest. The check order
     * is fixed: missing, validity, expiry, revocation, issuer and audience,
     * authority freshness, framing scope and request digest, remaining budgets.
     * The result is always a bounded decision.
     */
    public static Map<String, Object> verifyTrustedInvocation(
        Object trustedContext, Object framing, Object authority, Object verification
    ) {
        Object nowValue = verification instanceof Map<?, ?> map ? map.get("now") : null;
        Long nowInstant = nowValue == null ? Long.valueOf(System.currentTimeMillis()) : nowInstant(nowValue);
        String decidedAt = isoFromMillis(nowInstant != null ? nowInstant : System.currentTimeMillis());
        if (trustedContext == null) return denyDecision(TRUSTED_CONTEXT_MISSING, decidedAt);
        Material material = verificationMaterial(verification, nowInstant);
        if (material == null) return denyDecision(TRUSTED_CONTEXT_INVALID, decidedAt);
        Chain chain = resolveContextChain(trustedContext, material);
        if (chain.reason() != null) return denyDecision(chain.reason(), decidedAt);
        Map<String, Object> effective = chain.effective();
        Long expiresAt = instant(effective.get("expiresAt"));
        if (expiresAt != null && nowInstant != null && expiresAt <= nowInstant) {
            return denyDecision(TRUSTED_CONTEXT_EXPIRED, decidedAt);
        }
        if (material.revokedContextRefs().contains(effective.get("contextRef"))
            || material.revokedSessions().contains(effective.get("session"))
            || material.revokedSubjects().contains(effective.get("subject"))) {
            return denyDecision(TRUSTED_CONTEXT_REVOKED, decidedAt);
        }
        if (material.trustedIssuers() != null && !material.trustedIssuers().contains(effective.get("issuer"))) {
            return denyDecision(TRUSTED_CONTEXT_INVALID, decidedAt);
        }
        if (material.audience() != null && !material.audience().equals(effective.get("audience"))) {
            return denyDecision(TRUSTED_CONTEXT_INVALID, decidedAt);
        }
        Map<String, Object> presented = presentedAuthorityShape(authority);
        if (presented == null) return denyDecision(TRUSTED_CONTEXT_INVALID, decidedAt);
        Map<String, Object> effectiveAuthority = object(effective.get("authority"));
        if (!presented.get("generation").equals(effectiveAuthority.get("generation"))) {
            return denyDecision(TRUSTED_AUTHORITY_STALE, decidedAt);
        }
        Map<String, Object> resolvedFraming = framingShape(framing);
        if (resolvedFraming == null) return denyDecision(TRUSTED_CONTEXT_INVALID, decidedAt);
        if (!scopeAdmits(object(effective.get("scope")), resolvedFraming)) {
            return denyDecision(TRUSTED_CONTEXT_SCOPE_MISMATCH, decidedAt);
        }
        if (!presented.get("requestDigest").equals(effectiveAuthority.get("requestDigest"))) {
            return denyDecision(TRUSTED_CONTEXT_SCOPE_MISMATCH, decidedAt);
        }
        Map<String, Object> budgets = object(effective.get("budgets"));
        Map<String, Object> remaining = new LinkedHashMap<>();
        for (String member : BUDGET_MEMBERS) {
            remaining.put(member, subtract(budgets.get(member), material.consumed().get(member)));
        }
        for (String member : BUDGET_MEMBERS) {
            if (decimal(remaining.get(member)).signum() <= 0) return denyDecision(TRUSTED_BUDGET_EXHAUSTED, decidedAt);
        }
        return allowDecision(effective, resolvedFraming, presented, remaining, decidedAt);
    }

    /**
     * The verification material a channel provisions for this process: the seal
     * key and an optional key id, supplied by the host's trusted channel. An
     * absent or empty key returns {@code null}: a carried context then refuses
     * with the declared invalid refusal, never trusted by possession.
     */
    public static Map<String, Object> verificationFromChannel(Object channelKey, Object keyId) {
        if (!(channelKey instanceof String key) || key.isEmpty()) return null;
        Map<String, Object> material = new LinkedHashMap<>();
        material.put("channelKey", key);
        if (keyId instanceof String id && !id.isEmpty()) material.put("keyId", id);
        return material;
    }

    // ------------------------------------------------------------------ delegation

    /**
     * Builds the inherited wrapper for one nested invocation out of a parent's
     * verified record ({@code {decision, context}}). The requested scope and
     * budgets are checked against the parent's granted delegation and remaining
     * budgets; a target or budget outside the grant is refused with the declared
     * scope refusal before any child read.
     */
    public static Map<String, Object> narrowTrustedInvocationContext(Object verified, Object narrowing) {
        Map<?, ?> request = narrowing == null ? Map.of() : narrowing instanceof Map<?, ?> map ? map : null;
        Object decisionValue = verified instanceof Map<?, ?> map ? map.get("decision") : null;
        Object contextValue = verified instanceof Map<?, ?> map ? map.get("context") : null;
        if (!(decisionValue instanceof Map<?, ?> decision)
            || !"allow".equals(decision.get("disposition"))
            || !(contextValue instanceof Map<?, ?>)
            || !nonEmptyString(decision.get("contextRef"))
            || !(decision.get("budgets") instanceof Map<?, ?>)
            || !nonEmptyString(decision.get("authorityGeneration"))) {
            throw new Refusal(denial(TRUSTED_CONTEXT_INVALID));
        }
        if (!(decision.get("delegated") instanceof Map<?, ?> grant) || !(grant.get("scope") instanceof Map<?, ?> grantScope)) {
            throw new Refusal(denial(TRUSTED_CONTEXT_SCOPE_MISMATCH));
        }
        Map<String, Object> requestedScope = new LinkedHashMap<>();
        for (String member : SCOPE_MEMBERS) requestedScope.put(member, null);
        if (request != null && request.containsKey("scope")) {
            if (!(request.get("scope") instanceof Map<?, ?> scope)) throw new Refusal(denial(TRUSTED_CONTEXT_INVALID));
            for (String member : SCOPE_MEMBERS) {
                Object value = scope.get(member);
                if (!scopeValue(value)) throw new Refusal(denial(TRUSTED_CONTEXT_INVALID));
                requestedScope.put(member, value);
            }
        }
        for (String member : SCOPE_MEMBERS) {
            if (!grantAdmits(grantScope.get(member), requestedScope.get(member))) {
                throw new Refusal(denial(TRUSTED_CONTEXT_SCOPE_MISMATCH));
            }
        }
        Map<?, ?> grantedBudgets = grant.get("budgets") instanceof Map<?, ?> budgets ? budgets : null;
        Map<?, ?> decisionBudgets = (Map<?, ?>) decision.get("budgets");
        Map<String, Object> requestedBudgets = object(deepCopy(decisionBudgets));
        if (request != null && request.containsKey("budgets")) {
            if (!budgetsShape(request.get("budgets"))) throw new Refusal(denial(TRUSTED_CONTEXT_INVALID));
            Map<?, ?> budgets = (Map<?, ?>) request.get("budgets");
            for (String member : BUDGET_MEMBERS) requestedBudgets.put(member, budgets.get(member));
        } else {
            for (String member : BUDGET_MEMBERS) {
                Object ceiling = grantedBudgets != null ? grantedBudgets.get(member) : null;
                if (ceiling != null && compare(ceiling, requestedBudgets.get(member)) < 0) {
                    requestedBudgets.put(member, ceiling);
                }
            }
        }
        for (String member : BUDGET_MEMBERS) {
            if (compare(requestedBudgets.get(member), decisionBudgets.get(member)) > 0) {
                throw new Refusal(denial(TRUSTED_CONTEXT_SCOPE_MISMATCH));
            }
            Object ceiling = grantedBudgets != null ? grantedBudgets.get(member) : null;
            if (ceiling != null && compare(requestedBudgets.get(member), ceiling) > 0) {
                throw new Refusal(denial(TRUSTED_CONTEXT_SCOPE_MISMATCH));
            }
        }
        Object requestDigest = request != null ? request.get("requestDigest") : null;
        if (!nonEmptyString(requestDigest)) throw new Refusal(denial(TRUSTED_CONTEXT_INVALID));
        Map<String, Object> authority = new LinkedHashMap<>();
        authority.put("generation", decision.get("authorityGeneration"));
        authority.put("requestDigest", requestDigest);
        Map<String, Object> wrapper = new LinkedHashMap<>();
        wrapper.put("delegationType", TRUSTED_INVOCATION_INHERITANCE_VERSION);
        wrapper.put("inheritedFrom", decision.get("contextRef"));
        wrapper.put("scope", requestedScope);
        wrapper.put("budgets", requestedBudgets);
        wrapper.put("authority", authority);
        wrapper.put("parent", deepCopy(contextValue));
        return wrapper;
    }

    // ------------------------------------------------------------------ refusal

    /**
     * A deny decision as a non-execution outcome: the message is the exact
     * declared refusal and the bounded decision is retained on its details.
     */
    public static final class Refusal extends RuntimeException {
        private static final long serialVersionUID = 1L;
        private final String reason;
        private final transient Object decision;

        public Refusal(Object decision) {
            this(bounded(decision), true);
        }

        private Refusal(Object bounded, boolean marker) {
            super(reasonOf(bounded));
            this.reason = reasonOf(bounded);
            this.decision = bounded;
        }

        public String reason() {
            return reason;
        }

        public Object decision() {
            return decision;
        }

        public Map<String, Object> details() {
            Map<String, Object> details = new LinkedHashMap<>();
            details.put("decision", decision);
            return details;
        }

        private static Object bounded(Object decision) {
            if (decision == null) return denial(TRUSTED_CONTEXT_INVALID);
            return decision instanceof Map<?, ?> ? deepCopy(decision) : decision;
        }

        private static String reasonOf(Object bounded) {
            Object reason = bounded instanceof Map<?, ?> map ? map.get("reason") : null;
            return nonEmptyString(reason) ? (String) reason : TRUSTED_CONTEXT_INVALID;
        }
    }

    /** Converts a deny decision into its non-execution outcome. */
    public static Refusal trustedInvocationRefusal(Object decision) {
        return new Refusal(decision);
    }

    // ------------------------------------------------------------------ chain

    private record Chain(String reason, Map<String, Object> effective) {}

    private record Material(
        Object channelKey,
        String keyId,
        Set<String> revokedContextRefs,
        Set<String> revokedSessions,
        Set<String> revokedSubjects,
        Set<String> trustedIssuers,
        String audience,
        Map<String, Object> consumed) {}

    private static Chain resolveContextChain(Object trustedContext, Material material) {
        List<Map<?, ?>> levels = new ArrayList<>();
        Object current = trustedContext;
        int depth = 0;
        while (true) {
            if (!(current instanceof Map<?, ?> level)) return new Chain(TRUSTED_CONTEXT_INVALID, null);
            if (level.containsKey("delegationType")) {
                if (depth >= MAXIMUM_INHERITANCE_DEPTH || !inheritanceShape(level)) {
                    return new Chain(TRUSTED_CONTEXT_INVALID, null);
                }
                levels.add(level);
                current = level.get("parent");
                depth++;
                continue;
            }
            Chain root = validatedSealedContext(level, material);
            if (root.reason() != null) return root;
            Map<String, Object> effective = root.effective();
            for (int index = levels.size() - 1; index >= 0; index--) {
                String contained = narrowingContained(effective, levels.get(index));
                if (contained != null) return new Chain(contained, null);
                effective = applyNarrowing(effective, levels.get(index));
            }
            return new Chain(null, effective);
        }
    }

    private static Chain validatedSealedContext(Map<?, ?> value, Material material) {
        if (!sealedShape(value) || !sealMatches(value, material)) return new Chain(TRUSTED_CONTEXT_INVALID, null);
        Map<String, Object> effective = new LinkedHashMap<>();
        for (String member : List.of("contextRef", "subject", "session", "issuer", "audience", "issuedAt", "expiresAt")) {
            effective.put(member, value.get(member));
        }
        effective.put("scope", shallow(value.get("scope")));
        effective.put("authority", shallow(value.get("authority")));
        effective.put("budgets", shallow(value.get("budgets")));
        effective.put("policy", shallow(value.get("policy")));
        Object delegation = value.get("delegation");
        if (delegation == null) {
            effective.put("delegation", null);
        } else {
            Map<?, ?> grant = (Map<?, ?>) delegation;
            Map<String, Object> copy = new LinkedHashMap<>();
            copy.put("scope", shallow(grant.get("scope")));
            copy.put("budgets", grant.get("budgets") == null ? null : shallow(grant.get("budgets")));
            effective.put("delegation", copy);
        }
        return new Chain(null, effective);
    }

    /**
     * A delegation may only narrow: every requested scope member falls inside
     * the parent's grant, every requested budget stays within the parent's
     * remaining budgets and the granted ceilings, and the authority generation
     * is never rebound.
     */
    private static String narrowingContained(Map<String, Object> parent, Map<?, ?> wrapper) {
        if (!java.util.Objects.equals(wrapper.get("inheritedFrom"), parent.get("contextRef"))) return TRUSTED_CONTEXT_INVALID;
        if (!(parent.get("delegation") instanceof Map<?, ?> grant) || !(grant.get("scope") instanceof Map<?, ?> grantScope)) {
            return TRUSTED_CONTEXT_SCOPE_MISMATCH;
        }
        Map<?, ?> wrapperScope = (Map<?, ?>) wrapper.get("scope");
        for (String member : SCOPE_MEMBERS) {
            if (!grantAdmits(grantScope.get(member), wrapperScope.get(member))) return TRUSTED_CONTEXT_SCOPE_MISMATCH;
        }
        Map<?, ?> grantBudgets = grant.get("budgets") instanceof Map<?, ?> budgets ? budgets : null;
        Map<?, ?> wrapperBudgets = (Map<?, ?>) wrapper.get("budgets");
        Map<?, ?> parentBudgets = (Map<?, ?>) parent.get("budgets");
        for (String member : BUDGET_MEMBERS) {
            if (compare(wrapperBudgets.get(member), parentBudgets.get(member)) > 0) return TRUSTED_CONTEXT_SCOPE_MISMATCH;
            Object ceiling = grantBudgets != null ? grantBudgets.get(member) : null;
            if (ceiling != null && compare(wrapperBudgets.get(member), ceiling) > 0) return TRUSTED_CONTEXT_SCOPE_MISMATCH;
        }
        Object generation = ((Map<?, ?>) wrapper.get("authority")).get("generation");
        if (!java.util.Objects.equals(generation, ((Map<?, ?>) parent.get("authority")).get("generation"))) {
            return TRUSTED_CONTEXT_SCOPE_MISMATCH;
        }
        return null;
    }

    private static Map<String, Object> applyNarrowing(Map<String, Object> parent, Map<?, ?> wrapper) {
        Map<String, Object> effective = new LinkedHashMap<>(parent);
        effective.put("scope", shallow(wrapper.get("scope")));
        effective.put("budgets", shallow(wrapper.get("budgets")));
        Map<String, Object> authority = new LinkedHashMap<>();
        authority.put("generation", ((Map<?, ?>) parent.get("authority")).get("generation"));
        authority.put("requestDigest", ((Map<?, ?>) wrapper.get("authority")).get("requestDigest"));
        effective.put("authority", authority);
        effective.put("inheritedFrom", wrapper.get("inheritedFrom"));
        return effective;
    }

    /** A null grant admits any target; a null request is only narrower than a null grant. */
    private static boolean grantAdmits(Object grant, Object value) {
        if (value == null) return grant == null;
        if (grant == null) return true;
        if (grant instanceof String text) return value.equals(text);
        return grant instanceof List<?> list && list.contains(value);
    }

    // ------------------------------------------------------------------ material

    private static Material verificationMaterial(Object verification, Long nowInstant) {
        if (!(verification instanceof Map<?, ?> map) || nowInstant == null || !channelKeyUsable(map.get("channelKey"))) {
            return null;
        }
        Set<String> revokedContextRefs = stringSet(map.get("revokedContextRefs"));
        Set<String> revokedSessions = stringSet(map.get("revokedSessions"));
        Set<String> revokedSubjects = stringSet(map.get("revokedSubjects"));
        if (revokedContextRefs == null || revokedSessions == null || revokedSubjects == null) return null;
        Set<String> trustedIssuers = null;
        if (map.get("trustedIssuers") != null) {
            trustedIssuers = stringSet(map.get("trustedIssuers"));
            if (trustedIssuers == null) return null;
        }
        String audience = null;
        if (map.get("audience") != null) {
            if (!nonEmptyString(map.get("audience"))) return null;
            audience = (String) map.get("audience");
        }
        Map<String, Object> consumed = new LinkedHashMap<>();
        for (String member : BUDGET_MEMBERS) consumed.put(member, 0L);
        Object consumedValue = map.get("consumed");
        if (consumedValue != null) {
            if (!(consumedValue instanceof Map<?, ?> declared)) return null;
            for (String member : BUDGET_MEMBERS) {
                Object value = declared.get(member);
                if (value == null) continue;
                if (!budgetValue(value)) return null;
                consumed.put(member, value);
            }
        }
        String keyId = nonEmptyString(map.get("keyId")) ? (String) map.get("keyId") : null;
        return new Material(map.get("channelKey"), keyId, revokedContextRefs, revokedSessions,
            revokedSubjects, trustedIssuers, audience, consumed);
    }

    private static Set<String> stringSet(Object value) {
        if (value == null) return new HashSet<>();
        if (!(value instanceof List<?> list)) return null;
        Set<String> result = new HashSet<>();
        for (Object item : list) {
            if (!nonEmptyString(item)) return null;
            result.add((String) item);
        }
        return result;
    }

    // ------------------------------------------------------------------ seal

    private static boolean sealMatches(Map<?, ?> payload, Material material) {
        Map<?, ?> seal = (Map<?, ?>) payload.get("seal");
        if (material.keyId() != null && !material.keyId().equals(seal.get("keyId"))) return false;
        String expected = signatureOver(payload, material.channelKey());
        if (!(seal.get("signature") instanceof String actual) || !SIGNATURE_PATTERN.matcher(actual).matches()) return false;
        return MessageDigest.isEqual(expected.getBytes(StandardCharsets.US_ASCII), actual.getBytes(StandardCharsets.US_ASCII));
    }

    private static String signatureOver(Map<?, ?> payload, Object channelKey) {
        Map<?, ?> seal = (Map<?, ?>) payload.get("seal");
        Map<String, Object> covered = new LinkedHashMap<>();
        for (Map.Entry<?, ?> entry : payload.entrySet()) {
            if (!"seal".equals(entry.getKey())) covered.put(String.valueOf(entry.getKey()), entry.getValue());
        }
        Map<String, Object> identity = new LinkedHashMap<>();
        identity.put("algorithm", seal.get("algorithm"));
        identity.put("keyId", seal.get("keyId"));
        covered.put("seal", identity);
        byte[] key;
        if (channelKey instanceof String text) key = text.getBytes(StandardCharsets.UTF_8);
        else if (channelKey instanceof byte[] bytes) key = bytes.clone();
        else throw new Refusal(denial(TRUSTED_CONTEXT_INVALID));
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(key, "HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal(canonical(covered)));
        } catch (java.security.GeneralSecurityException error) {
            throw new IllegalStateException("HmacSHA256 is unavailable", error);
        }
    }

    private static boolean channelKeyUsable(Object key) {
        return nonEmptyString(key) || (key instanceof byte[] bytes && bytes.length > 0);
    }

    // ------------------------------------------------------------------ shapes

    private static boolean sealedShape(Map<?, ?> value) {
        return exactMembers(value, SEALED_MEMBERS)
            && TRUSTED_INVOCATION_CONTEXT_VERSION.equals(value.get("version"))
            && nonEmptyString(value.get("contextRef"))
            && nonEmptyString(value.get("subject"))
            && nonEmptyString(value.get("session"))
            && nonEmptyString(value.get("issuer"))
            && nonEmptyString(value.get("audience"))
            && instant(value.get("issuedAt")) != null
            && instant(value.get("expiresAt")) != null
            && scopeShape(value.get("scope"))
            && authorityShape(value.get("authority"))
            && budgetsShape(value.get("budgets"))
            && policyShape(value.get("policy"))
            && delegationShape(value.get("delegation"))
            && sealShape(value.get("seal"));
    }

    private static boolean inheritanceShape(Map<?, ?> value) {
        return exactMembers(value, INHERITANCE_MEMBERS)
            && TRUSTED_INVOCATION_INHERITANCE_VERSION.equals(value.get("delegationType"))
            && nonEmptyString(value.get("inheritedFrom"))
            && scopeShape(value.get("scope"))
            && budgetsShape(value.get("budgets"))
            && authorityShape(value.get("authority"));
    }

    private static boolean scopeShape(Object value) {
        if (!exactMembers(value, SCOPE_MEMBERS)) return false;
        for (String member : SCOPE_MEMBERS) if (!scopeValue(((Map<?, ?>) value).get(member))) return false;
        return true;
    }

    private static boolean grantScopeShape(Object value) {
        if (!exactMembers(value, SCOPE_MEMBERS)) return false;
        for (String member : SCOPE_MEMBERS) if (!grantValue(((Map<?, ?>) value).get(member))) return false;
        return true;
    }

    private static boolean grantValue(Object value) {
        if (scopeValue(value)) return true;
        if (!(value instanceof List<?> list) || list.isEmpty()) return false;
        for (Object item : list) if (!nonEmptyString(item)) return false;
        return true;
    }

    private static boolean authorityShape(Object value) {
        return exactMembers(value, List.of("generation", "requestDigest"))
            && nonEmptyString(((Map<?, ?>) value).get("generation"))
            && nonEmptyString(((Map<?, ?>) value).get("requestDigest"));
    }

    private static boolean budgetsShape(Object value) {
        if (!exactMembers(value, BUDGET_MEMBERS)) return false;
        for (String member : BUDGET_MEMBERS) if (!budgetValue(((Map<?, ?>) value).get(member))) return false;
        return true;
    }

    private static boolean policyShape(Object value) {
        if (!exactMembers(value, List.of("policyId", "revision"))) return false;
        Map<?, ?> policy = (Map<?, ?>) value;
        return nonEmptyString(policy.get("policyId"))
            && (policy.get("revision") == null || nonEmptyString(policy.get("revision")));
    }

    private static boolean delegationShape(Object value) {
        if (value == null) return true;
        if (!exactMembers(value, List.of("scope", "budgets"))) return false;
        Map<?, ?> delegation = (Map<?, ?>) value;
        return grantScopeShape(delegation.get("scope"))
            && (delegation.get("budgets") == null || budgetsShape(delegation.get("budgets")));
    }

    private static boolean sealShape(Object value) {
        if (!exactMembers(value, List.of("algorithm", "keyId", "signature"))) return false;
        Map<?, ?> seal = (Map<?, ?>) value;
        return SEAL_ALGORITHM.equals(seal.get("algorithm"))
            && nonEmptyString(seal.get("keyId"))
            && seal.get("signature") instanceof String signature
            && SIGNATURE_PATTERN.matcher(signature).matches();
    }

    private static boolean exactMembers(Object value, List<String> members) {
        if (!(value instanceof Map<?, ?> map) || map.size() != members.size()) return false;
        for (String member : members) if (!map.containsKey(member)) return false;
        return true;
    }

    private static Map<String, Object> framingShape(Object framing) {
        if (!(framing instanceof Map<?, ?> map)) return null;
        Map<String, Object> normalized = new LinkedHashMap<>();
        for (String member : SCOPE_MEMBERS) {
            Object value = map.get(member);
            if (value == null) normalized.put(member, null);
            else if (nonEmptyString(value)) normalized.put(member, value);
            else return null;
        }
        return normalized;
    }

    private static Map<String, Object> presentedAuthorityShape(Object authority) {
        if (!(authority instanceof Map<?, ?> map)
            || !nonEmptyString(map.get("generation"))
            || !nonEmptyString(map.get("requestDigest"))) {
            return null;
        }
        Map<String, Object> presented = new LinkedHashMap<>();
        presented.put("generation", map.get("generation"));
        presented.put("requestDigest", map.get("requestDigest"));
        return presented;
    }

    private static boolean scopeAdmits(Map<String, Object> scope, Map<String, Object> framing) {
        for (String member : SCOPE_MEMBERS) {
            Object bound = scope.get(member);
            if (bound == null) continue;
            if (framing.get(member) == null || !framing.get(member).equals(bound)) return false;
        }
        return true;
    }

    // ------------------------------------------------------------------ decisions

    private static Map<String, Object> denial(String reason) {
        Map<String, Object> decision = new LinkedHashMap<>();
        decision.put("disposition", "deny");
        decision.put("reason", reason);
        return decision;
    }

    private static Map<String, Object> denyDecision(String reason, String decidedAt) {
        Map<String, Object> record = denial(reason);
        record.put("decidedAt", decidedAt);
        record.put("decisionRef", digestOf(record));
        return record;
    }

    private static Map<String, Object> allowDecision(
        Map<String, Object> effective,
        Map<String, Object> framing,
        Map<String, Object> presented,
        Map<String, Object> remaining,
        String decidedAt
    ) {
        Map<String, Object> record = new LinkedHashMap<>();
        record.put("disposition", "allow");
        record.put("reason", TRUSTED_INVOCATION_ALLOWED);
        for (String member : List.of("contextRef", "subject", "session", "issuer", "audience", "issuedAt", "expiresAt")) {
            record.put(member, effective.get(member));
        }
        record.put("revocation", "active");
        for (String member : SCOPE_MEMBERS) record.put(member, framing.get(member));
        record.put("authorityGeneration", presented.get("generation"));
        record.put("requestDigest", presented.get("requestDigest"));
        record.put("budgets", new LinkedHashMap<>(remaining));
        record.put("delegated", deepCopy(effective.get("delegation")));
        record.put("policy", deepCopy(effective.get("policy")));
        record.put("decidedAt", decidedAt);
        if (effective.containsKey("inheritedFrom")) record.put("inheritedFrom", effective.get("inheritedFrom"));
        record.put("decisionRef", digestOf(record));
        return record;
    }

    // ------------------------------------------------------------------ values

    private static boolean nonEmptyString(Object value) {
        return value instanceof String text && !text.isEmpty();
    }

    private static boolean scopeValue(Object value) {
        return value == null || nonEmptyString(value);
    }

    /** A non-negative integer budget: an integer, or a finite integral decimal. */
    private static boolean budgetValue(Object value) {
        if (value instanceof Boolean || !(value instanceof Number)) return false;
        if (value instanceof Double number && !Double.isFinite(number)) return false;
        if (value instanceof Float number && !Float.isFinite(number)) return false;
        BigDecimal decimal = decimal(value);
        return decimal.signum() >= 0 && decimal.stripTrailingZeros().scale() <= 0;
    }

    private static BigDecimal decimal(Object value) {
        if (value instanceof BigDecimal decimal) return decimal;
        if (value instanceof Double || value instanceof Float) return BigDecimal.valueOf(((Number) value).doubleValue());
        return BigDecimal.valueOf(((Number) value).longValue());
    }

    private static int compare(Object left, Object right) {
        return decimal(left).compareTo(decimal(right));
    }

    /** Budget subtraction: integers stay integers; a decimal operand yields a double, as in python. */
    private static Object subtract(Object left, Object right) {
        boolean integral = isInteger(left) && isInteger(right);
        BigDecimal difference = decimal(left).subtract(decimal(right));
        if (integral) {
            try {
                return difference.longValueExact();
            } catch (ArithmeticException overflow) {
                return difference;
            }
        }
        return difference.doubleValue();
    }

    private static boolean isInteger(Object value) {
        return value instanceof Long || value instanceof Integer || value instanceof Short || value instanceof Byte;
    }

    /**
     * The epoch milliseconds of a parseable instant, else {@code null}. An
     * instant without an offset is read as UTC, as the canonical record reads
     * its timestamps.
     */
    static Long instant(Object value) {
        if (!(value instanceof String text)) return null;
        String normalized = text.endsWith("Z") || text.endsWith("z") ? text.substring(0, text.length() - 1) + "+00:00" : text;
        try {
            return OffsetDateTime.parse(normalized, DateTimeFormatter.ISO_OFFSET_DATE_TIME).toInstant().toEpochMilli();
        } catch (DateTimeParseException notOffset) {
            // An instant without an offset is UTC.
        }
        try {
            return LocalDateTime.parse(normalized, DateTimeFormatter.ISO_LOCAL_DATE_TIME).toInstant(ZoneOffset.UTC).toEpochMilli();
        } catch (DateTimeParseException notLocal) {
            // A calendar date is its UTC midnight.
        }
        try {
            return LocalDate.parse(normalized, DateTimeFormatter.ISO_LOCAL_DATE).atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli();
        } catch (DateTimeParseException notDate) {
            return null;
        }
    }

    private static Long nowInstant(Object value) {
        if (value instanceof Boolean) return null;
        if (value instanceof Instant moment) return moment.toEpochMilli();
        if (value instanceof OffsetDateTime moment) return moment.toInstant().toEpochMilli();
        if (value instanceof Number number) {
            if ((value instanceof Double || value instanceof Float) && !Double.isFinite(number.doubleValue())) return null;
            return decimal(value).longValue();
        }
        return instant(value);
    }

    private static String isoFromMillis(long milliseconds) {
        return DECIDED_AT.format(Instant.ofEpochMilli(milliseconds));
    }

    // ------------------------------------------------------------------ canonical

    private static String digestOf(Object value) {
        try {
            return DIGEST_ALGORITHM + ":" + HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(canonical(value)));
        } catch (java.security.NoSuchAlgorithmException error) {
            throw new IllegalStateException("SHA-256 is unavailable", error);
        }
    }

    /**
     * The canonical semantic record bytes. A parsed decimal is carried as the
     * double the canonical writer formats, so a budget of {@code 1.0} writes as
     * {@code 1} exactly as python's float does.
     */
    private static byte[] canonical(Object value) {
        return CanonicalRecord.write(canonicalValue(value));
    }

    private static Object canonicalValue(Object value) {
        if (value instanceof BigDecimal decimal) {
            try {
                return decimal.longValueExact();
            } catch (ArithmeticException notIntegral) {
                return decimal.doubleValue();
            }
        }
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> result = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) result.put(String.valueOf(entry.getKey()), canonicalValue(entry.getValue()));
            return result;
        }
        if (value instanceof List<?> list) {
            List<Object> result = new ArrayList<>(list.size());
            for (Object item : list) result.add(canonicalValue(item));
            return result;
        }
        return value;
    }

    private static Object deepCopy(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> result = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) result.put(String.valueOf(entry.getKey()), deepCopy(entry.getValue()));
            return result;
        }
        if (value instanceof List<?> list) {
            List<Object> result = new ArrayList<>(list.size());
            for (Object item : list) result.add(deepCopy(item));
            return result;
        }
        return value;
    }

    private static Map<String, Object> shallow(Object value) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (Map.Entry<?, ?> entry : ((Map<?, ?>) value).entrySet()) result.put(String.valueOf(entry.getKey()), entry.getValue());
        return result;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> object(Object value) {
        return (Map<String, Object>) value;
    }
}
