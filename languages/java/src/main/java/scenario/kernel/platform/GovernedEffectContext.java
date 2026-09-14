package scenario.kernel.platform;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.function.Supplier;

/**
 * Per-execution governed effect context. Credential bindings are minted and
 * consumed within one graph execution; the reader, clock, identifier and the
 * loopback conformance boundary are injectable.
 */
public final class GovernedEffectContext {
    public static final int DEFAULT_CREDENTIAL_LIFETIME_MILLISECONDS = 120000;

    public record CredentialBinding(
        String credential,
        String invocationIdentity,
        String requestingCapabilityId,
        String endpointAuthorityDigest,
        String effectScope,
        String credentialInjectionRuleId,
        String headerName,
        long expiresAtMilliseconds
    ) {}

    private final Map<String, CredentialBinding> credentialBindings;
    private final Function<String, String> credentialReader;
    private final Supplier<String> randomId;
    private final Supplier<Instant> now;
    private final boolean allowLoopbackHttpForConformance;

    private GovernedEffectContext(Builder builder) {
        this.credentialBindings = builder.credentialBindings;
        this.credentialReader = builder.credentialReader;
        this.randomId = builder.randomId;
        this.now = builder.now;
        this.allowLoopbackHttpForConformance = builder.allowLoopbackHttpForConformance;
    }

    public Map<String, CredentialBinding> credentialBindings() {
        return credentialBindings;
    }

    public Function<String, String> credentialReader() {
        return credentialReader;
    }

    public Supplier<String> randomId() {
        return randomId;
    }

    public Supplier<Instant> now() {
        return now;
    }

    public boolean allowLoopbackHttpForConformance() {
        return allowLoopbackHttpForConformance;
    }

    public static Builder builder() {
        return new Builder();
    }

    public static GovernedEffectContext create() {
        return builder().build();
    }

    public static GovernedEffectContext create(Map<String, Object> overrides) {
        Builder builder = builder();
        if (overrides != null) {
            if (overrides.get("credentialReader") instanceof Function<?, ?> reader) builder.credentialReader(castReader(reader));
            if (overrides.get("randomId") instanceof Supplier<?> identifier) builder.randomId(castSupplier(identifier));
            if (overrides.get("now") instanceof Supplier<?> clock) builder.now(castClock(clock));
            if (overrides.get("credentialBindings") instanceof Map<?, ?> bindings) {
                builder.credentialBindings = castBindings(bindings);
            }
            builder.allowLoopbackHttpForConformance =
                Boolean.TRUE.equals(overrides.get("allowLoopbackHttpForConformance"));
        }
        return builder.build();
    }

    public static final class Builder {
        private Map<String, CredentialBinding> credentialBindings = new LinkedHashMap<>();
        private Function<String, String> credentialReader = System::getenv;
        private Supplier<String> randomId = () -> UUID.randomUUID().toString();
        private Supplier<Instant> now = Instant::now;
        private boolean allowLoopbackHttpForConformance;

        private Builder() {}

        public Builder credentialBindings(Map<String, CredentialBinding> value) {
            this.credentialBindings = value == null ? new LinkedHashMap<>() : value;
            return this;
        }

        public Builder credentialReader(Function<String, String> value) {
            if (value != null) this.credentialReader = value;
            return this;
        }

        public Builder randomId(Supplier<String> value) {
            if (value != null) this.randomId = value;
            return this;
        }

        public Builder now(Supplier<Instant> value) {
            if (value != null) this.now = value;
            return this;
        }

        public Builder allowLoopbackHttpForConformance(boolean value) {
            this.allowLoopbackHttpForConformance = value;
            return this;
        }

        public GovernedEffectContext build() {
            return new GovernedEffectContext(this);
        }
    }

    @SuppressWarnings("unchecked")
    private static Function<String, String> castReader(Function<?, ?> reader) {
        return (Function<String, String>) reader;
    }

    @SuppressWarnings("unchecked")
    private static Supplier<String> castSupplier(Supplier<?> supplier) {
        return (Supplier<String>) supplier;
    }

    @SuppressWarnings("unchecked")
    private static Supplier<Instant> castClock(Supplier<?> supplier) {
        return (Supplier<Instant>) supplier;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, CredentialBinding> castBindings(Map<?, ?> bindings) {
        return (Map<String, CredentialBinding>) bindings;
    }
}
