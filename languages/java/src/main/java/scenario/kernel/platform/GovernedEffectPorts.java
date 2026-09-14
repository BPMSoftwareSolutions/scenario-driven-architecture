package scenario.kernel.platform;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.ConnectException;
import java.net.NoRouteToHostException;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import javax.net.ssl.SSLException;

/**
 * Java embodiment of the two declared platform effect ports. The credential
 * reference binding mints a one-use opaque binding; the governed HTTPS exchange
 * consumes it exactly once. Mirrors the Python and C# reference ports so the
 * scheduler-shaped effect seam can dispatch them without a new primitive.
 */
public final class GovernedEffectPorts {
    public static final String EXTERNAL_CREDENTIAL_REFERENCE_BINDING_PORT =
        "sda-external-credential-reference-binding-port.v1";
    public static final String GOVERNED_HTTP_EXCHANGE_PORT = "sda-governed-http-exchange-port.v1";

    private static final String BIND_INPUT_CONTRACT = "bind-external-credential-reference-input.v1";
    private static final String OBSERVE_INPUT_CONTRACT = "observe-governed-http-exchange-input.v1";
    private static final String BIND_EVIDENCE_CONTRACT = "external-credential-binding-evidence.v1";
    private static final String EXCHANGE_EVIDENCE_CONTRACT = "governed-http-exchange-evidence.v1";
    private static final String DEFAULT_ROOT_EXECUTION_ID = "platform-effect.execution";
    private static final Set<String> CREDENTIAL_HEADER_NAMES =
        Set.of("authorization", "proxy-authorization", "x-api-key", "x-goog-api-key");

    private static final HttpClient HTTP_CLIENT = HttpClient.newBuilder()
        .followRedirects(HttpClient.Redirect.NEVER)
        .version(HttpClient.Version.HTTP_1_1)
        .connectTimeout(Duration.ofSeconds(10))
        .build();

    @FunctionalInterface
    public interface GovernedEffectPort {
        Object invoke(
            Map<String, Object> configuration,
            Object input,
            SemanticExecutionGraphScheduler.ExecutionContext context,
            GovernedEffectContext effectContext) throws Exception;
    }

    public static final Map<String, GovernedEffectPort> PLATFORM_EFFECT_PORTS = Map.of(
        EXTERNAL_CREDENTIAL_REFERENCE_BINDING_PORT, GovernedEffectPorts::bindExternalCredentialReference,
        GOVERNED_HTTP_EXCHANGE_PORT, GovernedEffectPorts::observeGovernedHttpExchange);

    private GovernedEffectPorts() {}

    public static GovernedEffectPort port(String capabilityId) {
        return capabilityId == null ? null : PLATFORM_EFFECT_PORTS.get(capabilityId);
    }

    public static boolean isEffectPort(String capabilityId) {
        return capabilityId != null && PLATFORM_EFFECT_PORTS.containsKey(capabilityId);
    }

    public static Map<String, Object> bindExternalCredentialReference(
        Map<String, Object> configuration,
        Object input,
        SemanticExecutionGraphScheduler.ExecutionContext context,
        GovernedEffectContext effectContext
    ) {
        GovernedEffectContext resolvedContext = effectContext != null ? effectContext : GovernedEffectContext.create();
        Map<String, Object> config = configuration != null ? configuration : Map.of();
        Map<String, Object> payload = unwrapEffectPayload(input, BIND_INPUT_CONTRACT);
        for (String field : List.of(
            "credentialReference", "invocationIdentity", "requestingCapabilityId",
            "endpointAuthorityDigest", "effectScope")) {
            if (!(payload.get(field) instanceof String value) || value.isEmpty()) {
                return credentialBindingEvidence(payload, context, "CREDENTIAL_NOT_AVAILABLE",
                    values("detail", "required binding authority is absent"));
            }
        }
        String referenceName = text(payload.get("credentialReference"));
        Map<String, Object> authority = null;
        for (Object rawAuthority : list(config.get("credentialAuthorities"))) {
            Map<String, Object> candidate = map(rawAuthority);
            if (Objects.equals(text(candidate.get("referenceName")), referenceName)) {
                authority = candidate;
                break;
            }
        }
        if (authority == null) {
            return credentialBindingEvidence(payload, context, "UNAUTHORIZED_REFERENCE", values());
        }
        if (!containsText(authority.get("requestingCapabilityIds"), text(payload.get("requestingCapabilityId")))
            || !containsText(authority.get("endpointAuthorityDigests"), text(payload.get("endpointAuthorityDigest")))
            || !containsText(authority.get("effectScopes"), text(payload.get("effectScope")))) {
            return credentialBindingEvidence(payload, context, "IDENTITY_MISMATCH", values());
        }
        Map<String, Object> injectionRule = map(authority.get("injectionRule"));
        if (!"environment".equals(text(authority.get("source")))
            || !(injectionRule.get("id") instanceof String)
            || !(injectionRule.get("headerName") instanceof String)) {
            return credentialBindingEvidence(payload, context, "UNAUTHORIZED_REFERENCE", values());
        }
        String credential = resolvedContext.credentialReader().apply(referenceName);
        if (credential == null || credential.isEmpty()) {
            return credentialBindingEvidence(payload, context, "CREDENTIAL_NOT_AVAILABLE", values());
        }
        String opaqueBindingId = "opaque-credential-binding:" + resolvedContext.randomId().get();
        long lifetime = GovernedEffectContext.DEFAULT_CREDENTIAL_LIFETIME_MILLISECONDS;
        if (authority.get("lifetimeMilliseconds") instanceof Number declared && declared.longValue() > 0) {
            lifetime = declared.longValue();
        }
        long createdAt = effectNow(resolvedContext).toEpochMilli();
        resolvedContext.credentialBindings().put(opaqueBindingId, new GovernedEffectContext.CredentialBinding(
            credential,
            text(payload.get("invocationIdentity")),
            text(payload.get("requestingCapabilityId")),
            text(payload.get("endpointAuthorityDigest")),
            text(payload.get("effectScope")),
            text(injectionRule.get("id")),
            text(injectionRule.get("headerName")).toLowerCase(Locale.ROOT),
            createdAt + lifetime));
        return credentialBindingEvidence(payload, context, "BOUND", values(
            "opaqueBindingId", opaqueBindingId,
            "credentialInjectionRuleId", text(injectionRule.get("id")),
            "detail", "one-use external credential reference bound"));
    }

    public static Map<String, Object> observeGovernedHttpExchange(
        Map<String, Object> configuration,
        Object input,
        SemanticExecutionGraphScheduler.ExecutionContext context,
        GovernedEffectContext effectContext
    ) {
        GovernedEffectContext resolvedContext = effectContext != null ? effectContext : GovernedEffectContext.create();
        Map<String, Object> config = configuration != null ? configuration : Map.of();
        Map<String, Object> payload = unwrapEffectPayload(input, OBSERVE_INPUT_CONTRACT);
        Instant startedAt = effectNow(resolvedContext);
        String requestUrlText = text(payload.get("requestUrl"));
        URI requestUri = parseUri(requestUrlText);
        if (requestUri == null || requestUri.getScheme() == null || requestUri.getHost() == null) {
            return httpExchangeEvidence(payload, context, resolvedContext, startedAt,
                values("disposition", "rejected-endpoint", "reachedStage", "endpoint-admission"));
        }
        boolean loopbackConformance = resolvedContext.allowLoopbackHttpForConformance()
            && "http".equalsIgnoreCase(requestUri.getScheme())
            && Set.of("127.0.0.1", "localhost", "::1").contains(requestUri.getHost().toLowerCase(Locale.ROOT));
        if (!"https".equalsIgnoreCase(requestUri.getScheme()) && !loopbackConformance) {
            return httpExchangeEvidence(payload, context, resolvedContext, startedAt,
                values("disposition", "rejected-endpoint", "reachedStage", "endpoint-admission"));
        }
        Map<String, Object> endpoint = null;
        String endpointDigest = text(payload.get("endpointAuthorityDigest"));
        String method = text(payload.get("method"));
        for (Object rawEndpoint : list(config.get("endpointAuthorities"))) {
            Map<String, Object> candidate = map(rawEndpoint);
            boolean prefixMatch = false;
            for (Object prefix : list(candidate.get("urlPrefixes"))) {
                if (requestUrlText.startsWith(String.valueOf(prefix))) {
                    prefixMatch = true;
                    break;
                }
            }
            if (Objects.equals(text(candidate.get("endpointAuthorityDigest")), endpointDigest)
                && prefixMatch
                && containsText(candidate.get("methods"), method)) {
                endpoint = candidate;
                break;
            }
        }
        if (endpoint == null) {
            return httpExchangeEvidence(payload, context, resolvedContext, startedAt,
                values("disposition", "rejected-endpoint", "reachedStage", "endpoint-admission"));
        }
        String requestBodyText = text(payload.get("requestBodyText"));
        Integer timeoutMilliseconds = integer(payload.get("timeoutMilliseconds"));
        Integer maxResponseBytes = integer(payload.get("maxResponseBytes"));
        if (requestBodyText == null || timeoutMilliseconds == null || timeoutMilliseconds < 1
            || maxResponseBytes == null || maxResponseBytes < 1) {
            return httpExchangeEvidence(payload, context, resolvedContext, startedAt,
                values("disposition", "transport-failed", "reachedStage", "request-admission"));
        }
        Map<String, Object> safeHeaders = map(payload.get("safeHeaders"));
        Set<String> allowedRequestHeaders = lowerSet(endpoint.get("allowedRequestHeaders"));
        for (Map.Entry<String, Object> header : safeHeaders.entrySet()) {
            String normalized = header.getKey().toLowerCase(Locale.ROOT);
            Object value = header.getValue();
            if (!allowedRequestHeaders.contains(normalized)
                || CREDENTIAL_HEADER_NAMES.contains(normalized)
                || !(value instanceof String textValue)
                || textValue.indexOf('\r') >= 0
                || textValue.indexOf('\n') >= 0) {
                return httpExchangeEvidence(payload, context, resolvedContext, startedAt,
                    values("disposition", "rejected-credential", "reachedStage", "request-header-admission"));
            }
        }
        Set<String> allowedResponseHeaders = lowerSet(endpoint.get("allowedResponseHeaders"));
        Object declaredResponseHeadersValue = payload.get("allowedResponseHeaders");
        if (!(declaredResponseHeadersValue instanceof List<?> declaredResponseHeaders)) {
            return httpExchangeEvidence(payload, context, resolvedContext, startedAt,
                values("disposition", "transport-failed", "reachedStage", "response-header-admission"));
        }
        for (Object name : declaredResponseHeaders) {
            if (!allowedResponseHeaders.contains(String.valueOf(name).toLowerCase(Locale.ROOT))) {
                return httpExchangeEvidence(payload, context, resolvedContext, startedAt,
                    values("disposition", "transport-failed", "reachedStage", "response-header-admission"));
            }
        }
        Map<String, Object> rule = null;
        String ruleId = text(payload.get("credentialInjectionRuleId"));
        for (Object rawRule : list(config.get("credentialInjectionRules"))) {
            Map<String, Object> candidate = map(rawRule);
            if (Objects.equals(text(candidate.get("id")), ruleId)) {
                rule = candidate;
                break;
            }
        }
        String valuePrefix = "";
        if (rule != null) {
            Object prefixValue = rule.get("valuePrefix");
            if (prefixValue == null) {
                valuePrefix = "";
            } else if (prefixValue instanceof String declaredPrefix) {
                valuePrefix = declaredPrefix;
            } else {
                return httpExchangeEvidence(payload, context, resolvedContext, startedAt,
                    values("disposition", "rejected-credential", "reachedStage", "credential-rule-admission"));
            }
            if (valuePrefix.indexOf('\r') >= 0 || valuePrefix.indexOf('\n') >= 0) {
                return httpExchangeEvidence(payload, context, resolvedContext, startedAt,
                    values("disposition", "rejected-credential", "reachedStage", "credential-rule-admission"));
            }
        }
        GovernedEffectContext.CredentialBinding binding =
            rule == null ? null : consumeCredentialBinding(resolvedContext, payload, rule);
        if (binding == null) {
            return httpExchangeEvidence(payload, context, resolvedContext, startedAt,
                values("disposition", "rejected-credential", "reachedStage", "credential-binding"));
        }
        byte[] requestBody = requestBodyText.getBytes(StandardCharsets.UTF_8);
        String requestBodyHash = sha256Bytes(requestBody);
        Map<String, String> requestHeaders = new LinkedHashMap<>();
        for (Map.Entry<String, Object> header : safeHeaders.entrySet()) {
            requestHeaders.put(header.getKey(), String.valueOf(header.getValue()));
        }
        String headerName = text(rule.get("headerName")).toLowerCase(Locale.ROOT);
        requestHeaders.put(headerName, valuePrefix + binding.credential());
        String reachedStage = "request-transmission";
        try {
            HttpRequest.Builder builder = HttpRequest.newBuilder(requestUri)
                .timeout(Duration.ofMillis(timeoutMilliseconds))
                .method(method == null ? "GET" : method, requestBody.length == 0
                    ? HttpRequest.BodyPublishers.noBody()
                    : HttpRequest.BodyPublishers.ofByteArray(requestBody));
            for (Map.Entry<String, String> header : requestHeaders.entrySet()) {
                builder.header(header.getKey(), header.getValue());
            }
            HttpResponse<InputStream> response =
                HTTP_CLIENT.send(builder.build(), HttpResponse.BodyHandlers.ofInputStream());
            reachedStage = "reading-response";
            Map<String, String> responseHeaders = new LinkedHashMap<>();
            response.headers().map().forEach((name, values) ->
                responseHeaders.put(name.toLowerCase(Locale.ROOT), String.join(", ", values)));
            byte[] raw;
            try (InputStream stream = response.body()) {
                raw = readBounded(stream, maxResponseBytes + 1);
            }
            boolean oversized = raw.length > maxResponseBytes;
            if (oversized) {
                return httpExchangeEvidence(payload, context, resolvedContext, startedAt, values(
                    "disposition", "oversized-response-rejected",
                    "transportDisposition", "oversized",
                    "httpStatus", response.statusCode(),
                    "boundedBytes", (long) maxResponseBytes,
                    "requestBodyHash", requestBodyHash,
                    "reachedStage", "response-bound",
                    "exchangeCount", 1));
            }
            Map<String, Object> retainedHeaders = new LinkedHashMap<>();
            for (Object name : declaredResponseHeaders) {
                String key = String.valueOf(name).toLowerCase(Locale.ROOT);
                String value = responseHeaders.get(key);
                if (value != null) retainedHeaders.put(key, value);
            }
            int status = response.statusCode();
            boolean redirected = status >= 300 && status < 400;
            return httpExchangeEvidence(payload, context, resolvedContext, startedAt, values(
                "disposition", redirected ? "transport-failed"
                    : status >= 200 && status < 300 ? "completed" : "retained-non-success",
                "transportDisposition", redirected ? "redirection-limited" : "completed",
                "httpStatus", status,
                "allowedResponseHeaders", retainedHeaders,
                "boundedBytes", (long) raw.length,
                "requestBodyHash", requestBodyHash,
                "responseBodyHash", sha256Bytes(raw),
                "responseBodyBytes", Base64.getEncoder().encodeToString(raw),
                "reachedStage", redirected ? "redirect-policy" : "response-complete",
                "exchangeCount", 1));
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return httpExchangeEvidence(payload, context, resolvedContext, startedAt, values(
                "disposition", "cancelled",
                "transportDisposition", "cancelled",
                "requestBodyHash", requestBodyHash,
                "reachedStage", reachedStage,
                "exchangeCount", 1));
        } catch (Exception error) {
            String transportDisposition = transportDispositionFor(error, reachedStage);
            String disposition = "timed-out".equals(transportDisposition) ? "timed-out"
                : "cancelled".equals(transportDisposition) ? "cancelled" : "transport-failed";
            return httpExchangeEvidence(payload, context, resolvedContext, startedAt, values(
                "disposition", disposition,
                "transportDisposition", transportDisposition,
                "requestBodyHash", requestBodyHash,
                "reachedStage", reachedStage,
                "exchangeCount", 1));
        }
    }

    static Map<String, Object> unwrapEffectPayload(Object input, String contractId) {
        if (!(input instanceof Map<?, ?> raw)) {
            throw new IllegalStateException(errorName(contractId) + "_REQUEST_REQUIRED");
        }
        Map<String, Object> map = cast(raw);
        if (contractId.equals(text(map.get("contractId")))) {
            if (!(map.get("payload") instanceof Map<?, ?> payload)) {
                throw new IllegalStateException(errorName(contractId) + "_PAYLOAD_REQUIRED");
            }
            return cast(payload);
        }
        return map;
    }

    private static GovernedEffectContext.CredentialBinding consumeCredentialBinding(
        GovernedEffectContext context, Map<String, Object> payload, Map<String, Object> rule) {
        Map<String, Object> carrier = map(payload.get("opaqueCredentialBinding"));
        String bindingId = text(carrier.get("bindingId"));
        if (bindingId == null || bindingId.isEmpty()) return null;
        GovernedEffectContext.CredentialBinding binding = context.credentialBindings().get(bindingId);
        if (binding == null) return null;
        context.credentialBindings().remove(bindingId);
        long nowMilliseconds = effectNow(context).toEpochMilli();
        String payloadRuleId = text(payload.get("credentialInjectionRuleId"));
        String ruleHeaderName = text(rule.get("headerName"));
        if (ruleHeaderName == null) ruleHeaderName = "";
        if (binding.expiresAtMilliseconds() < nowMilliseconds
            || !Objects.equals(binding.invocationIdentity(), text(payload.get("invocationIdentity")))
            || !Objects.equals(binding.endpointAuthorityDigest(), text(payload.get("endpointAuthorityDigest")))
            || !Objects.equals(binding.credentialInjectionRuleId(), payloadRuleId)
            || !Objects.equals(text(carrier.get("credentialInjectionRuleId")), payloadRuleId)
            || !Objects.equals(binding.headerName(), ruleHeaderName.toLowerCase(Locale.ROOT))) {
            return null;
        }
        return binding;
    }

    private static Map<String, Object> credentialBindingEvidence(
        Map<String, Object> payload,
        SemanticExecutionGraphScheduler.ExecutionContext context,
        String disposition,
        Map<String, Object> details
    ) {
        Map<String, Object> evidence = new LinkedHashMap<>();
        evidence.put("contractId", BIND_EVIDENCE_CONTRACT);
        evidence.put("disposition", disposition);
        evidence.put("opaqueBindingId", details.getOrDefault("opaqueBindingId", "none"));
        evidence.put("referenceName", textOrDefault(payload.get("credentialReference"), "unavailable"));
        evidence.put("invocationIdentity", textOrDefault(payload.get("invocationIdentity"), "unavailable"));
        evidence.put("requestingCapabilityId", textOrDefault(payload.get("requestingCapabilityId"), "unavailable"));
        evidence.put("endpointAuthorityDigest", payload.get("endpointAuthorityDigest"));
        evidence.put("credentialInjectionRuleId", details.getOrDefault("credentialInjectionRuleId", "none"));
        evidence.put("nonDisclosureVerified", true);
        evidence.put("detail", details.getOrDefault("detail", disposition));
        evidence.put("effectLineage", effectLineage(payload, rootExecutionId(context)));
        return evidence;
    }

    private static Map<String, Object> httpExchangeEvidence(
        Map<String, Object> payload,
        SemanticExecutionGraphScheduler.ExecutionContext context,
        GovernedEffectContext effectContext,
        Instant startedAt,
        Map<String, Object> values
    ) {
        Instant completedAt = effectNow(effectContext);
        Map<String, Object> timing = new LinkedHashMap<>();
        timing.put("startedAt", startedAt.toString());
        timing.put("completedAt", completedAt.toString());
        timing.put("durationMilliseconds", Math.max(0L, Duration.between(startedAt, completedAt).toMillis()));
        Map<String, Object> evidence = new LinkedHashMap<>();
        evidence.put("contractId", EXCHANGE_EVIDENCE_CONTRACT);
        evidence.put("disposition", values.getOrDefault("disposition", "transport-failed"));
        evidence.put("exchangeKind", textOrDefault(payload.get("exchangeKind"), "transport-failure"));
        evidence.put("transportDisposition", values.getOrDefault("transportDisposition", "denied"));
        evidence.put("httpStatus", values.getOrDefault("httpStatus", 0));
        evidence.put("allowedResponseHeaders",
            values.getOrDefault("allowedResponseHeaders", new LinkedHashMap<String, Object>()));
        evidence.put("boundedBytes", values.getOrDefault("boundedBytes", 0));
        evidence.put("requestBodyHash", values.get("requestBodyHash"));
        evidence.put("responseBodyHash", values.get("responseBodyHash"));
        evidence.put("responseBodyBytes", values.get("responseBodyBytes"));
        evidence.put("reachedStage", values.getOrDefault("reachedStage", "admission"));
        evidence.put("exchangeCount", values.getOrDefault("exchangeCount", 0));
        evidence.put("timing", timing);
        evidence.put("redactionVerified", true);
        evidence.put("lineageId", textOrDefault(payload.get("lineageId"), "unavailable"));
        evidence.put("effectLineage", effectLineage(payload, rootExecutionId(context)));
        return evidence;
    }

    private static List<Object> effectLineage(Map<String, Object> payload, String rootExecutionId) {
        List<Object> lineage = new ArrayList<>();
        if (payload.get("effectLineage") instanceof List<?> declared) lineage.addAll(declared);
        lineage.add(rootExecutionId);
        return lineage;
    }

    private static String rootExecutionId(SemanticExecutionGraphScheduler.ExecutionContext context) {
        if (context != null && context.rootExecutionId() != null && !context.rootExecutionId().isBlank()) {
            return context.rootExecutionId();
        }
        return DEFAULT_ROOT_EXECUTION_ID;
    }

    private static Instant effectNow(GovernedEffectContext context) {
        Instant value = context.now().get();
        return value == null ? Instant.now() : value;
    }

    private static URI parseUri(String value) {
        if (value == null) return null;
        try {
            return new URI(value);
        } catch (URISyntaxException error) {
            return null;
        }
    }

    private static String transportDispositionFor(Throwable error, String reachedStage) {
        if (error instanceof HttpTimeoutException) return "timed-out";
        if (error instanceof UnknownHostException) return "dns-failed";
        if (error instanceof SSLException) return "tls-failed";
        if (error instanceof ConnectException) return "connect-failed";
        if (error instanceof NoRouteToHostException) return "connect-failed";
        if (error instanceof IOException && "reading-response".equals(reachedStage)) return "read-failed";
        return "reading-response".equals(reachedStage) ? "read-failed" : "transmission-failed";
    }

    private static byte[] readBounded(InputStream stream, int limit) throws IOException {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        byte[] chunk = new byte[8192];
        int read;
        while (buffer.size() < limit && (read = stream.read(chunk, 0, Math.min(chunk.length, limit - buffer.size()))) > 0) {
            buffer.write(chunk, 0, read);
        }
        return buffer.toByteArray();
    }

    private static String sha256Bytes(byte[] value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value);
            StringBuilder hex = new StringBuilder();
            for (byte item : digest) hex.append(String.format("%02x", item));
            return "sha256:" + hex;
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private static String errorName(String contractId) {
        return contractId.toUpperCase(Locale.ROOT).replace('-', '_');
    }

    private static String text(Object value) {
        return value instanceof String string ? string : null;
    }

    private static String textOrDefault(Object value, String fallback) {
        return value instanceof String string ? string : fallback;
    }

    private static Integer integer(Object value) {
        if (value instanceof Number number) {
            long candidate = number.longValue();
            if (number instanceof Double || number instanceof Float) {
                if (number.doubleValue() != (double) candidate) return null;
            } else if (number instanceof java.math.BigDecimal decimal) {
                if (decimal.stripTrailingZeros().scale() > 0) return null;
            }
            if (candidate < Integer.MIN_VALUE || candidate > Integer.MAX_VALUE) return null;
            return (int) candidate;
        }
        return null;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object value) {
        return value instanceof Map<?, ?> ? (Map<String, Object>) value : new LinkedHashMap<>();
    }

    @SuppressWarnings("unchecked")
    private static List<Object> list(Object value) {
        return value instanceof List<?> items ? (List<Object>) items : List.of();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }

    private static Set<String> lowerSet(Object value) {
        Set<String> result = new HashSet<>();
        for (Object item : list(value)) result.add(String.valueOf(item).toLowerCase(Locale.ROOT));
        return result;
    }

    private static boolean containsText(Object value, String target) {
        for (Object item : list(value)) {
            if (String.valueOf(item).equals(target)) return true;
        }
        return false;
    }

    private static Map<String, Object> values(Object... entries) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (int index = 0; index < entries.length; index += 2) {
            result.put((String) entries[index], entries[index + 1]);
        }
        return result;
    }
}
