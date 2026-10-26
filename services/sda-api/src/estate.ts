import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RunRequest } from './types.js';

export class HostConfigError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'HostConfigError';
    this.code = code;
  }
}

export const COMMAND_DELIVERY_TYPE = 'sfx-command-delivery.v1';

export type DeliveryType = 'process' | 'resident';

export interface EstateCli {
  estateDir: string;
  command: string;
  cwd: string;
  // Process argv building uses baseArgs; a resident delivery spawns deliveryArgs.
  // deliveryType is absent for a process delivery (the default, unchanged path).
  baseArgs: string[];
  deliveryType?: DeliveryType;
  deliveryArgs?: string[];
  target?: string;
}

interface DeliveryConfig {
  type?: unknown;
  target?: unknown;
  command?: unknown;
  cwd?: unknown;
  args?: unknown;
}

/**
 * The closed `sfx-command-delivery.v1` envelope. The consumer authority
 * (kernel/semantic-authority/consumer/command-envelope.sej.v1.json) declares the
 * member set: deliveryType, operation and request. The request values mirror
 * exactly what the argv path sets for the same invocation.
 */
export interface CommandEnvelope {
  deliveryType: typeof COMMAND_DELIVERY_TYPE;
  operation: string;
  request: Record<string, unknown>;
}

const DELIVERY_MODE_FLAGS = ['--stdin-envelope', '--resident-envelopes'];

/**
 * Resolve the declared delivery the host invokes. SDA_DELIVERY_ID selects the
 * sfx.config.json deliveries entry; SDA_DELIVERY_TARGET selects the unique
 * delivery whose declared target matches. It defaults to `database-memory`.
 * The delivery's declared `type` selects process argv or the resident envelope
 * protocol; an absent type is the unchanged process delivery.
 */
export function resolveEstateCli(env: NodeJS.ProcessEnv = process.env): EstateCli {
  const estateDir = env.SDA_ESTATE_DIR;
  if (!estateDir || estateDir.trim().length === 0) {
    throw new HostConfigError(
      'ESTATE_NOT_CONFIGURED',
      'SDA_ESTATE_DIR must name the estate directory holding sfx.config.json.'
    );
  }
  const configPath = join(estateDir, 'sfx.config.json');
  let config: { deliveries?: Record<string, DeliveryConfig> };
  try {
    config = JSON.parse(readFileSync(configPath, 'utf8')) as { deliveries?: Record<string, DeliveryConfig> };
  } catch (error) {
    throw new HostConfigError('ESTATE_NOT_CONFIGURED', `Cannot read ${configPath}: ${(error as Error).message}`);
  }
  const requestedId = env.SDA_DELIVERY_ID?.trim();
  const requestedTarget = env.SDA_DELIVERY_TARGET?.trim();
  let deliveryId = requestedId;
  if (!deliveryId && requestedTarget) {
    const matches = Object.entries(config.deliveries ?? {}).filter(
      ([, candidate]) => typeof candidate.target === 'string' && candidate.target === requestedTarget);
    if (matches.length === 0) {
      throw new HostConfigError(
        'DELIVERY_TARGET_NOT_CONFIGURED',
        `sfx.config.json has no delivery for target ${requestedTarget}.`
      );
    }
    if (matches.length > 1) {
      throw new HostConfigError(
        'DELIVERY_TARGET_AMBIGUOUS',
        `sfx.config.json has multiple deliveries for target ${requestedTarget}.`
      );
    }
    deliveryId = matches[0]![0];
  }
  deliveryId ||= 'database-memory';
  const delivery = config.deliveries?.[deliveryId];
  if (!delivery || typeof delivery.command !== 'string' || typeof delivery.cwd !== 'string') {
    throw new HostConfigError(
      'DELIVERY_NOT_CONFIGURED',
      `sfx.config.json deliveries.${deliveryId}.command and .cwd are required.`
    );
  }
  const deliveryType: DeliveryType | undefined =
    delivery.type === undefined
      ? 'process'
      : delivery.type === 'process' || delivery.type === 'resident'
        ? delivery.type
        : undefined;
  if (deliveryType === undefined) {
    throw new HostConfigError(
      'DELIVERY_NOT_CONFIGURED',
      `sfx.config.json deliveries.${deliveryId}.type must be process or resident.`
    );
  }
  const declaredArgs = Array.isArray(delivery.args)
    ? delivery.args.filter((arg): arg is string => typeof arg === 'string')
    : [];
  const deliveryArgs = [...declaredArgs];
  if (!deliveryArgs.includes('--config')) deliveryArgs.push('--config', 'kernel-host.json');
  const baseArgs = deliveryArgs.filter((arg) => !DELIVERY_MODE_FLAGS.includes(arg));
  return { estateDir, command: delivery.command, cwd: delivery.cwd, baseArgs, deliveryType, deliveryArgs,
    target: typeof delivery.target === 'string' ? delivery.target : undefined };
}

export function buildObservationArgv(cli: EstateCli, request: RunRequest): string[] {
  const args = [...cli.baseArgs, request.object, request.operation, request.subject];
  if (request.namespace) args.push('--namespace', request.namespace);
  args.push('--input', JSON.stringify(request.input ?? {}), '--input-type', 'json', '--json', '--trace');
  return args;
}

/**
 * The observe invocation as a closed envelope. Every member the argv path sets
 * (`buildObservationArgv`) is carried unchanged: the object/verb/subject
 * positionals, the optional namespace, the JSON input, the JSON input type and
 * the trace observation altitudes the kernel derives from `--trace`.
 */
export function buildObservationEnvelope(request: RunRequest, observationAltitudes: readonly string[]): CommandEnvelope {
  return {
    deliveryType: COMMAND_DELIVERY_TYPE,
    operation: request.operation,
    request: {
      object: request.object,
      verb: request.operation,
      subject: request.subject,
      ...(request.namespace === undefined ? {} : { namespace: request.namespace }),
      input: request.input ?? {},
      inputType: 'json',
      observationAltitudes: [...observationAltitudes]
    }
  };
}

/**
 * The compile-only capability read as a closed envelope. The declared compile
 * operation stops at the compiled plan (`stopWhen.stateMember`, declared on its
 * sda-kernel-command-operations.v1 row); the argv path invokes the same
 * `capability compile <id> --input {} --input-type json --json`.
 */
export function buildCapabilityCompileEnvelope(
  capabilityId: string,
  namespace: string | undefined
): CommandEnvelope {
  return {
    deliveryType: COMMAND_DELIVERY_TYPE,
    operation: 'compile',
    request: {
      object: 'capability',
      verb: 'compile',
      subject: capabilityId,
      ...(namespace === undefined ? {} : { namespace }),
      input: {},
      inputType: 'json'
    }
  };
}

const REPOSITORY_ROOT_URL = new URL('../../../../', import.meta.url);
const DEFAULT_CLI_INVOCATION_CONTRACT_URL = new URL(
  'kernel/contracts/cli/cli-invocation-contract.v1.json',
  REPOSITORY_ROOT_URL
);

let cachedTraceObservationAltitudes: readonly string[] | undefined;

/**
 * The declared trace observation altitudes (`--trace`): the kernel's CLI
 * invocation contract declares them, and the resident envelope carries them
 * where the argv path passes the flag.
 */
export function declaredTraceObservationAltitudes(): readonly string[] {
  if (cachedTraceObservationAltitudes) return cachedTraceObservationAltitudes;
  let contract: { traceObservationAltitudes?: unknown };
  try {
    contract = JSON.parse(readFileSync(fileURLToPath(DEFAULT_CLI_INVOCATION_CONTRACT_URL), 'utf8')) as {
      traceObservationAltitudes?: unknown;
    };
  } catch (error) {
    throw new HostConfigError(
      'CLI_CONTRACT_NOT_DECLARED',
      `Cannot read the declared CLI invocation contract: ${(error as Error).message}`
    );
  }
  const altitudes = contract.traceObservationAltitudes;
  if (
    !Array.isArray(altitudes) ||
    altitudes.length === 0 ||
    !altitudes.every((altitude) => typeof altitude === 'string' && altitude.length > 0)
  ) {
    throw new HostConfigError(
      'CLI_CONTRACT_INVALID',
      'The CLI invocation contract traceObservationAltitudes must be a non-empty string array.'
    );
  }
  cachedTraceObservationAltitudes = Object.freeze([...altitudes] as string[]);
  return cachedTraceObservationAltitudes;
}
