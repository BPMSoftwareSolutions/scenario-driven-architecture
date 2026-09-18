import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Boot configuration: the delivery's own database ground. This is resolver (0)
// boot config (target-architecture.md:69), not declared capability meaning. The
// kernel names exactly one environment-variable name for the connection string;
// the secret itself stays in the host environment, and no database checkout is
// named here. The kernel resolves its own root from this module's location.
export const SDA_KERNEL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
export const DEFAULT_CONNECTION_ENVIRONMENT_VARIABLE = 'sidefx-connection-string';
export const DEFAULT_QUERY_ROW_LIMIT = 1000;
export const DEFAULT_REQUEST_TIMEOUT_MS = 600000;

export function readKernelBootConfiguration() {
  return { sdaRoot: SDA_KERNEL_ROOT,
    connectionEnvironmentVariable: DEFAULT_CONNECTION_ENVIRONMENT_VARIABLE,
    queryRowLimit: DEFAULT_QUERY_ROW_LIMIT, requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS };
}

// A lifecycle caller may still supply a boot file; only the keys above are boot
// config, and a relative `sdaRoot` resolves against the file. Unknown keys are
// not retained: a former database checkout path has no boot meaning.
export async function readRuntimeConfiguration(configurationFile) {
  if (configurationFile === undefined) return readKernelBootConfiguration();
  const configFile = path.resolve(configurationFile);
  const declared = JSON.parse(await fs.readFile(configFile, 'utf8'));
  if (declared.configurationType !== 'sfx-database-memory-runtime.v1') throw new Error('RUNTIME_CONFIGURATION_REJECTED');
  const config = readKernelBootConfiguration();
  if (typeof declared.sdaRoot === 'string') config.sdaRoot = path.resolve(path.dirname(configFile), declared.sdaRoot);
  for (const key of ['connectionEnvironmentVariable', 'queryRowLimit', 'requestTimeoutMs']) {
    if (declared[key] !== undefined) config[key] = declared[key];
  }
  return config;
}
