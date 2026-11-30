using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The kernel's built-in delivery ports, bound through the built-in registry's
/// overlay rules: <c>sda-kernel-delivery-part.v1</c> writes its input as one
/// part of the current delivery (R3); <c>sda-kernel-detached-delivery.v1</c>
/// admits its input, a detached-delivery-request.v1, as a delivery that runs
/// after the current envelope ends (R4); <c>sda-kernel-host-invocation.v1</c> has
/// the host execute its input, a host-invocation-request.v1, on a kernel of the
/// named language and answers the delivery it returns (R5).
/// </summary>
public static class DeliveryPortProviders
{
    public static GraphProvider CreateDeliveryPartProvider(CarrierContext? carrier) =>
        (input, context, cancellationToken) =>
        {
            var scope = DeliveryScope.Current ?? throw new InvalidOperationException("DELIVERY_PART_NOT_BOUND");
            var sequence = scope.WritePart(input?.DeepClone());
            return ValueTask.FromResult(new GraphProviderOutcome(new JsonObject { ["sequence"] = sequence }));
        };

    public static GraphProvider CreateDetachedDeliveryProvider(CarrierContext? carrier) =>
        (input, context, cancellationToken) =>
        {
            var scope = DeliveryScope.Current ?? throw new InvalidOperationException("DETACHED_DELIVERY_NOT_BOUND");
            if (input is not JsonObject declared) throw new InvalidOperationException("DETACHED_DELIVERY_REQUEST_INVALID");
            return ValueTask.FromResult(new GraphProviderOutcome(scope.Detach((JsonObject)declared.DeepClone())));
        };

    public static GraphProvider CreateHostInvocationProvider(CarrierContext? carrier) =>
        async (input, context, cancellationToken) =>
        {
            var scope = DeliveryScope.Current ?? throw new InvalidOperationException("HOST_INVOCATION_NOT_BOUND");
            if (input is not JsonObject declared) throw new InvalidOperationException("HOST_INVOCATION_REQUEST_INVALID");
            return new GraphProviderOutcome(await scope.Invoke((JsonObject)declared.DeepClone(), cancellationToken));
        };
}
