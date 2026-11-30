package scenario.kernel.platform;

import java.util.LinkedHashMap;
import java.util.Map;
import scenario.kernel.kernel.bootstrap.DeclarationCache;
import scenario.kernel.kernel.bootstrap.DeliveryScope;

/**
 * The kernel's built-in delivery ports (python
 * {@code platform/delivery_port_providers.py}, csharp
 * {@code bootstrap/DeliveryPortProviders.cs}), bound through the built-in
 * registry's overlay rules: sda-kernel-delivery-part.v1 writes its input as one
 * part of the current delivery (resident delivery R3);
 * sda-kernel-detached-delivery.v1 admits its input, a
 * detached-delivery-request.v1, as a delivery that runs after the current
 * envelope ends (R4); sda-kernel-host-invocation.v1 has the kernel's host execute
 * its input, a host-invocation-request.v1, on a kernel of the named language
 * while the delivery waits, and answers that delivery's declared scenario output
 * (R5). Outside a resident delivery each refuses.
 */
public final class DeliveryPortProviders {
    private DeliveryPortProviders() {}

    public static SemanticExecutionGraphScheduler.Provider createDeliveryPartProvider(Map<String, Object> host) {
        return (input, context) -> {
            DeliveryScope.Scope scope = DeliveryScope.current();
            if (scope == null) throw new IllegalStateException("DELIVERY_PART_NOT_BOUND");
            Map<String, Object> written = new LinkedHashMap<>();
            written.put("sequence", scope.writePart(DeclarationCache.copyJson(input)));
            return new SemanticExecutionGraphScheduler.ProviderOutcome(written);
        };
    }

    public static SemanticExecutionGraphScheduler.Provider createDetachedDeliveryProvider(Map<String, Object> host) {
        return (input, context) -> {
            DeliveryScope.Scope scope = DeliveryScope.current();
            if (scope == null) throw new IllegalStateException("DETACHED_DELIVERY_NOT_BOUND");
            if (!(input instanceof Map<?, ?>)) throw new IllegalStateException("DETACHED_DELIVERY_REQUEST_INVALID");
            return new SemanticExecutionGraphScheduler.ProviderOutcome(scope.detach(copy(input)));
        };
    }

    public static SemanticExecutionGraphScheduler.Provider createHostInvocationProvider(Map<String, Object> host) {
        return (input, context) -> {
            DeliveryScope.Scope scope = DeliveryScope.current();
            if (scope == null) throw new IllegalStateException("HOST_INVOCATION_NOT_BOUND");
            if (!(input instanceof Map<?, ?>)) throw new IllegalStateException("HOST_INVOCATION_REQUEST_INVALID");
            return new SemanticExecutionGraphScheduler.ProviderOutcome(scope.invoke(copy(input)));
        };
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> copy(Object input) {
        return (Map<String, Object>) DeclarationCache.copyJson(input);
    }
}
