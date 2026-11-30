import { deliveryScope } from '../../src/kernel/bootstrap/delivery-scope.mjs';

// The kernel's built-in delivery ports, bound through the built-in registry's
// overlay rules: sda-kernel-delivery-part.v1 writes its input as one part of
// the current delivery (resident delivery R3); sda-kernel-detached-delivery.v1
// admits its input, a detached-delivery-request.v1, as a delivery that runs
// after the current envelope ends (R4); sda-kernel-host-invocation.v1 has the
// kernel's host execute its input, a host-invocation-request.v1, on a kernel of
// the named language while the delivery waits, and answers that delivery's
// declared scenario output (R5).
export function createDeliveryPartProvider() {
  return async input => {
    const scope = deliveryScope.getStore();
    if (scope === undefined) throw new Error('DELIVERY_PART_NOT_BOUND');
    return { outcomeValue: { sequence: scope.writePart(structuredClone(input)) } };
  };
}

export function createDetachedDeliveryProvider() {
  return async input => {
    const scope = deliveryScope.getStore();
    if (scope === undefined) throw new Error('DETACHED_DELIVERY_NOT_BOUND');
    if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new Error('DETACHED_DELIVERY_REQUEST_INVALID');
    return { outcomeValue: scope.detach(structuredClone(input)) };
  };
}

export function createHostInvocationProvider() {
  return async input => {
    const scope = deliveryScope.getStore();
    if (scope === undefined) throw new Error('HOST_INVOCATION_NOT_BOUND');
    return { outcomeValue: await scope.invoke(structuredClone(input)) };
  };
}
