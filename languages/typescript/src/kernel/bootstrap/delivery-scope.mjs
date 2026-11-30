import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';

// The resident delivery an envelope step belongs to (resident delivery R3-R6):
// where its parts are written, where its detached deliveries are admitted, how
// it has its host execute an invocation on a kernel of another language, and
// the crossings its request declares. The resident loop runs each envelope step
// inside it; the kernel's part, detached-delivery and host-invocation providers
// and the request-named capability invocation read it. Outside a resident
// delivery there is none, and the providers refuse, as the built-in read step
// refuses outside the declared-read port (D14).
export const deliveryScope = new AsyncLocalStorage();

// The language of this kernel, as the host-invocation request and the declared
// crossings name kernel languages (R5, R6).
export const KERNEL_LANGUAGE = 'node';

export const DETACHED_DELIVERY_REQUEST_SCHEMA = 'kernel/schemas/detached-delivery-request.v1.schema.json';
export const HOST_INVOCATION_REQUEST_SCHEMA = 'kernel/schemas/host-invocation-request.v1.schema.json';
export const DELIVERY_CROSSINGS_SCHEMA = 'kernel/schemas/delivery-crossings.v1.schema.json';
export const PROVIDER_REQUIREMENTS_REQUEST_SCHEMA = 'kernel/schemas/provider-requirements-request.v1.schema.json';

// A declared kernel schema, admitted by the schema engine; anything outside it
// is refused with the declared code.
const validators = new Map();
export function admitBySchema(sdaRoot, schemaPath, declared, code) {
  const key = `${sdaRoot}\u0000${schemaPath}`;
  if (!validators.has(key)) {
    const schema = JSON.parse(readFileSync(path.join(sdaRoot, schemaPath), 'utf8'));
    validators.set(key, new Ajv2020({ strict: false, allErrors: false }).compile(schema));
  }
  if (!validators.get(key)(declared)) throw new Error(code);
  return declared;
}

// The declared shape of a detached-delivery request (R4).
export function admitDetachedRequest(sdaRoot, declared) {
  return admitBySchema(sdaRoot, DETACHED_DELIVERY_REQUEST_SCHEMA, declared, 'DETACHED_DELIVERY_REQUEST_INVALID');
}

// The crossings a delivery's request declares (R6): delivery-crossings.v1, each
// capability once. A request that declares none has none.
export function admitDeliveryCrossings(sdaRoot, request) {
  if (request === null || typeof request !== 'object' || Array.isArray(request) || !Object.hasOwn(request, 'crossings')) return [];
  const crossings = admitBySchema(sdaRoot, DELIVERY_CROSSINGS_SCHEMA, request.crossings, 'HOST_CROSSINGS_INVALID');
  if (new Set(crossings.map(entry => entry.capabilityId)).size !== crossings.length) throw new Error('HOST_CROSSINGS_INVALID');
  return structuredClone(crossings);
}
