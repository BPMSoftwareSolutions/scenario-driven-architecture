package scenario.kernel.kernel.bootstrap;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.platform.RequestNamedCapabilityInvocationProvider;
import scenario.kernel.platform.SemanticContractCatalogAdmission;

/**
 * The resident delivery an envelope step belongs to (resident delivery R3 to
 * R6; python {@code kernel/bootstrap/delivery_scope.py}, csharp
 * {@code bootstrap/DeliveryScope.cs}).
 *
 * <p>Where its parts are written, where its detached deliveries are admitted,
 * how it has its host execute an invocation on a kernel of another language,
 * and which crossings its request declares. The resident loop runs each
 * envelope step inside it; the kernel's part, detached-delivery and
 * host-invocation providers, and the request-named capability invocation, read
 * it. Outside a resident delivery there is none, and the providers refuse, as
 * the declared-read port refuses with nothing bound (D17).
 *
 * <p>The scope is ambient as the command timeline's span is: a thread the step
 * starts, the delivery's own bounded worker among them, inherits it.
 */
public final class DeliveryScope {
    /** The language of this kernel, as a host invocation and a declared crossing name it (R5, R6). */
    public static final String KERNEL_LANGUAGE = "java";

    public static final String DETACHED_DELIVERY_REQUEST_SCHEMA = "kernel/schemas/detached-delivery-request.v1.schema.json";
    public static final String HOST_INVOCATION_REQUEST_SCHEMA = "kernel/schemas/host-invocation-request.v1.schema.json";
    public static final String DELIVERY_CROSSINGS_SCHEMA = "kernel/schemas/delivery-crossings.v1.schema.json";
    public static final String PROVIDER_REQUIREMENTS_REQUEST_SCHEMA =
        "kernel/schemas/provider-requirements-request.v1.schema.json";

    private static final InheritableThreadLocal<Scope> CURRENT = new InheritableThreadLocal<>();
    private static final Map<String, Object> SCHEMAS = new ConcurrentHashMap<>();

    private DeliveryScope() {}

    /** What a resident delivery offers the step that runs in it. */
    public interface Scope {
        /** Writes one part of the delivery (R3) and answers its sequence. */
        long writePart(Object value);

        /** Admits a detached-delivery-request.v1 (R4) and answers the admission. */
        Map<String, Object> detach(Map<String, Object> declared);

        /** Has the host execute a host-invocation-request.v1 (R5) and answers the step's value. */
        Object invoke(Map<String, Object> declared) throws Exception;

        /** The crossings the current envelope's request declares (R6), admitted. */
        List<Map<String, Object>> crossings();
    }

    /** The scope of the step this thread runs in, or null outside a resident delivery. */
    public static Scope current() {
        return CURRENT.get();
    }

    /** Runs the work inside the scope: every thread it starts inherits it. */
    public static <T> T within(Scope scope, Work<T> work) throws Exception {
        Scope previous = CURRENT.get();
        CURRENT.set(scope);
        try {
            return work.call();
        } finally {
            if (previous == null) CURRENT.remove();
            else CURRENT.set(previous);
        }
    }

    /** Work run inside a scope. */
    @FunctionalInterface
    public interface Work<T> {
        T call() throws Exception;
    }

    /**
     * A declared kernel schema, admitted by the generic schema adapter; anything
     * outside it, or anything the adapter cannot judge, is refused with the
     * declared code.
     */
    public static Map<String, Object> admitBySchema(Path sdaRoot, String schemaPath, Object declared, String code) {
        if (!(declared instanceof Map<?, ?> map) || !admits(sdaRoot, schemaPath, declared)) throw new IllegalStateException(code);
        return AuthorityRead.cast(map);
    }

    /** The declared shape of a detached-delivery request (R4). */
    public static Map<String, Object> admitDetachedRequest(Path sdaRoot, Object declared) {
        return admitBySchema(sdaRoot, DETACHED_DELIVERY_REQUEST_SCHEMA, declared, "DETACHED_DELIVERY_REQUEST_INVALID");
    }

    /** The declared shape of a host-invocation request (R5). */
    public static Map<String, Object> admitHostInvocationRequest(Path sdaRoot, Object declared) {
        return admitBySchema(sdaRoot, HOST_INVOCATION_REQUEST_SCHEMA, declared, "HOST_INVOCATION_REQUEST_INVALID");
    }

    /**
     * The crossings a delivery's request declares (R6): none when it declares
     * none; crossings outside delivery-crossings.v1, or naming one capability
     * more than once, fail the delivery.
     */
    public static List<Map<String, Object>> admitCrossings(Path sdaRoot, Object request) {
        if (!(request instanceof Map<?, ?> map) || !map.containsKey("crossings")) return List.of();
        Object declared = map.get("crossings");
        if (!(declared instanceof List<?> entries) || !admits(sdaRoot, DELIVERY_CROSSINGS_SCHEMA, declared)) {
            throw new IllegalStateException("HOST_CROSSINGS_INVALID");
        }
        Set<Object> named = new HashSet<>();
        List<Map<String, Object>> crossings = new ArrayList<>();
        for (Object entry : entries) {
            Map<String, Object> crossing = AuthorityRead.cast(DeclarationCache.copyJson(entry));
            if (!named.add(crossing.get("capabilityId"))) throw new IllegalStateException("HOST_CROSSINGS_INVALID");
            crossings.add(crossing);
        }
        return List.copyOf(crossings);
    }

    /** The language the current delivery declares a crossing to for the capability, if any (R6). */
    public static String declaredCrossing(String capabilityId) {
        Scope scope = CURRENT.get();
        if (scope == null) return null;
        for (Map<String, Object> crossing : scope.crossings()) {
            if (capabilityId.equals(crossing.get("capabilityId"))) {
                return crossing.get("language") instanceof String language ? language : null;
            }
        }
        return null;
    }

    /**
     * A failed delivery's failure, crossed unchanged: its errorCode and its
     * error's message (R5).
     */
    public static final class HostInvocationFailure extends RuntimeException {
        private static final long serialVersionUID = 1L;
        private final String code;

        public HostInvocationFailure(String code, String message) {
            super(message);
            this.code = code;
        }

        public String code() {
            return code;
        }
    }

    /**
     * The step value a host's answered delivery makes (R5): a delivery that
     * carries an outcome answers the outcome's declared scenario output, as an
     * in-process nested delivery does; a failed delivery fails with its errorCode
     * and its error's message; any other answer is HOST_INVOCATION_ANSWER_INVALID.
     */
    public static Object answeredValue(Object delivery) {
        if (delivery instanceof Map<?, ?> answered) {
            if ("failed".equals(answered.get("disposition"))) {
                if (answered.get("errorCode") instanceof String code && !code.isEmpty()) {
                    String message = answered.get("error") instanceof Map<?, ?> error && error.get("message") instanceof String text
                        ? text : code;
                    throw new HostInvocationFailure(code, message);
                }
            } else if (answered.get("outcome") instanceof Map<?, ?>) {
                return RequestNamedCapabilityInvocationProvider.scenarioOutput(answered.get("outcome"));
            }
        }
        throw new IllegalStateException("HOST_INVOCATION_ANSWER_INVALID");
    }

    private static boolean admits(Path sdaRoot, String schemaPath, Object declared) {
        if (sdaRoot == null) return false;
        Object schema = SCHEMAS.computeIfAbsent(sdaRoot.toAbsolutePath().normalize() + "\0" + schemaPath, ignored -> read(sdaRoot, schemaPath));
        return SemanticContractCatalogAdmission.admitsSchema(schema, declared);
    }

    private static Object read(Path sdaRoot, String schemaPath) {
        try {
            return JsonDocuments.read(sdaRoot.resolve(schemaPath));
        } catch (java.io.IOException error) {
            throw new IllegalStateException("KERNEL_SCHEMA_NOT_FOUND:" + schemaPath);
        }
    }
}
