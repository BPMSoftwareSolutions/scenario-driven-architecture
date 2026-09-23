import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RunRequest } from './types.js';

export class HostConfigError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'HostConfigError';
    this.code = code;
  }
}

export interface EstateCli {
  estateDir: string;
  command: string;
  cwd: string;
  baseArgs: string[];
}

interface DeliveryConfig {
  command?: unknown;
  cwd?: unknown;
  args?: unknown;
}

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
  const delivery = config.deliveries?.['database-memory'];
  if (!delivery || typeof delivery.command !== 'string' || typeof delivery.cwd !== 'string') {
    throw new HostConfigError(
      'DELIVERY_NOT_CONFIGURED',
      'sfx.config.json deliveries.database-memory.command and .cwd are required.'
    );
  }
  const declaredArgs = Array.isArray(delivery.args)
    ? delivery.args.filter((arg): arg is string => typeof arg === 'string')
    : [];
  const baseArgs = declaredArgs.filter((arg) => arg !== '--stdin-envelope');
  if (!baseArgs.includes('--config')) baseArgs.push('--config', 'kernel-host.json');
  return { estateDir, command: delivery.command, cwd: delivery.cwd, baseArgs };
}

export function buildObservationArgv(cli: EstateCli, request: RunRequest): string[] {
  const args = [...cli.baseArgs, request.object, request.operation, request.subject];
  if (request.namespace) args.push('--namespace', request.namespace);
  args.push('--input', JSON.stringify(request.input ?? {}), '--input-type', 'json', '--json', '--trace');
  return args;
}
