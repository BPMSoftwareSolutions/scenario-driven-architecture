import { resolveAuthConfig, type AuthConfig } from './auth.js';
import { declaredLaneRules } from './authority.js';
import { HostConfigError, resolveEstateCli, type EstateCli } from './estate.js';

// The lane bound and the key-preserved fields are declared interface authority
// (limits.eventPayloadByteBound, eventKeyPreservation.fields); they are read, not restated.
export const HOST_EVENT_PAYLOAD_BYTE_BOUND = declaredLaneRules().eventPayloadByteBound;

export const EVENT_KEY_PRESERVED_FIELDS: readonly string[] = declaredLaneRules().keyPreservedFields;

// The compile-only capability graph is a whole document served outside the bounded lane; its
// bound is declared (limits.capabilityGraphByteCap) and is not the lean scenario-output cap.
export const HOST_CAPABILITY_GRAPH_BYTE_CAP = declaredLaneRules().capabilityGraphByteCap;

export interface HostConfig {
  host: string;
  port: number;
  requestByteCap: number;
  outputByteCap: number;
  capabilityGraphByteCap: number;
  eventPayloadByteBound: number;
  eventKeyPreservedFields: readonly string[];
  maxEvents: number;
  runTimeoutMs: number;
  runRetention: number;
  auth: AuthConfig;
  cli: EstateCli;
}

function readInt(env: NodeJS.ProcessEnv, name: string, fallback: number, minimum: number, maximum: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim().length === 0) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new HostConfigError('CONFIG_INVALID', `${name} must be an integer in [${minimum}, ${maximum}].`);
  }
  return value;
}

// The declared delivery the host invokes is selected by SDA_DELIVERY_ID from
// sfx.config.json deliveries; it defaults to database-memory. The delivery's
// declared `type` (process or resident) selects the invocation protocol, read
// by resolveEstateCli.
export function resolveHostConfig(env: NodeJS.ProcessEnv = process.env): HostConfig {
  return {
    host: env.SDA_API_HOST?.trim() || '127.0.0.1',
    port: readInt(env, 'SDA_API_PORT', 8799, 0, 65535),
    requestByteCap: readInt(env, 'SDA_REQUEST_BYTE_CAP', 1048576, 1, 67108864),
    outputByteCap: readInt(env, 'SDA_OUTPUT_BYTE_CAP', 1048576, 1, 67108864),
    capabilityGraphByteCap: readInt(env, 'SDA_CAPABILITY_GRAPH_BYTE_CAP', HOST_CAPABILITY_GRAPH_BYTE_CAP, 64, 67108864),
    eventPayloadByteBound: readInt(env, 'SDA_EVENT_PAYLOAD_BYTE_BOUND', HOST_EVENT_PAYLOAD_BYTE_BOUND, 64, 1048576),
    eventKeyPreservedFields: EVENT_KEY_PRESERVED_FIELDS,
    maxEvents: readInt(env, 'SDA_RUN_EVENT_RETENTION', 1000, 1, 1000000),
    runTimeoutMs: readInt(env, 'SDA_RUN_TIMEOUT_MS', 300000, 1, 2147483647),
    runRetention: readInt(env, 'SDA_RUN_RETENTION', 200, 1, 100000),
    auth: resolveAuthConfig(env),
    cli: resolveEstateCli(env)
  };
}
