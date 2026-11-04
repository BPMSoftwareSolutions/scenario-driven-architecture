import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';

// The resident delivery an envelope step belongs to (resident delivery R3, R4):
// where its parts are written and where its detached deliveries are admitted.
// The resident loop runs each envelope step inside it; the kernel's part and
// detached-delivery providers read it. Outside a resident delivery there is
// none, and both providers refuse, as the built-in read step refuses outside the
// declared-read port (D14).
export const deliveryScope = new AsyncLocalStorage();

export const DETACHED_DELIVERY_REQUEST_SCHEMA = 'kernel/schemas/detached-delivery-request.v1.schema.json';

// The declared shape of a detached-delivery request, admitted by the schema engine.
const validators = new Map();
export function admitDetachedRequest(sdaRoot, declared) {
  if (!validators.has(sdaRoot)) {
    const schema = JSON.parse(readFileSync(path.join(sdaRoot, DETACHED_DELIVERY_REQUEST_SCHEMA), 'utf8'));
    validators.set(sdaRoot, new Ajv2020({ strict: false, allErrors: false }).compile(schema));
  }
  if (!validators.get(sdaRoot)(declared)) throw new Error('DETACHED_DELIVERY_REQUEST_INVALID');
  return declared;
}
