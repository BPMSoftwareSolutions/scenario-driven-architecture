import fs from 'node:fs/promises';
import path from 'node:path';

// Boot configuration: the delivery's own runtime roots. This is resolver (0)
// boot config (target-architecture.md:69), not declared capability meaning.
export async function readRuntimeConfiguration(configurationFile) {
  const configFile = path.resolve(configurationFile);
  const config = JSON.parse(await fs.readFile(configFile, 'utf8'));
  if (config.configurationType !== 'sfx-database-memory-runtime.v1'
    || typeof config.databaseRoot !== 'string' || typeof config.sdaRoot !== 'string') throw new Error('RUNTIME_CONFIGURATION_REJECTED');
  for (const key of ['databaseRoot', 'sdaRoot']) config[key] = path.resolve(path.dirname(configFile), config[key]);
  return config;
}
