import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readKernelBootConfiguration, readRuntimeConfiguration } from './runtime-configuration.mjs';
import { createDatabaseConnectBoundary, connectionString, sql } from './database-connect-boundary.mjs';
import { resolveChangeInTransaction, executeDeclaredChangeInTransaction, withDeclaredChangeScope } from './execute-declared-change.mjs';
import { invokeFromTransaction } from './invoke-from-transaction.mjs';

export async function runDeclaredChange({ requestFile, mode = 'dry-run', bootConfiguration, capabilityId, inputFile }) {
  if (!['prepare', 'dry-run', 'preflight', 'install'].includes(mode)) throw new Error('DECLARED_CHANGE_MODE_INVALID');
  const request = JSON.parse(await fs.readFile(requestFile, 'utf8'));
  const config = bootConfiguration ?? readKernelBootConfiguration();
  if (mode === 'preflight') {
    if (!capabilityId || !inputFile) throw new Error('DECLARED_CHANGE_PREFLIGHT_INPUT_REQUIRED');
    const outcome = await invokeFromTransaction({ declaredChangeFile: requestFile, capabilityId, inputFile, bootConfiguration: config });
    if (outcome.error) throw new Error(outcome.error.message);
    return { disposition: 'ROLLED_BACK', changeId: request.changeId, outcome: outcome.result };
  }
  const connect = createDatabaseConnectBoundary({ sql, connectionString: await connectionString(config),
    connectionName: config.connectionCredentialReference, requestTimeoutMs: config.requestTimeoutMs });
  return withDeclaredChangeScope({ connect, sql }, async transaction => {
    if (mode === 'prepare') {
      const { plan, modelId } = await resolveChangeInTransaction({ transaction, sql, request, prepare: true });
      return { disposition: 'PREPARED', changeId: request.changeId, authorityDigest: plan.authorityDigest,
        parametersDigest: plan.parametersDigest, modelId };
    }
    const result = await executeDeclaredChangeInTransaction({ transaction, sql, request });
    return { ...result, disposition: mode === 'install' ? 'COMMITTED' : 'ROLLED_BACK' };
  }, { commit: mode === 'install' });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [mode, requestFile, ...args] = process.argv.slice(2);
    if (!mode || !requestFile) throw new Error('usage: run-declared-change.mjs <prepare|dry-run|preflight|install> <request.json> [--config file] [--capability id --input file]');
    const options = {};
    for (let i = 0; i < args.length; i += 2) {
      if (!['--config', '--capability', '--input'].includes(args[i]) || !args[i + 1] || Object.hasOwn(options, args[i]))
        throw new Error('DECLARED_CHANGE_ARGUMENT_INVALID');
      options[args[i]] = args[i + 1];
    }
    const result = await runDeclaredChange({ mode, requestFile, bootConfiguration: await readRuntimeConfiguration(options['--config']),
      capabilityId: options['--capability'], inputFile: options['--input'] });
    console.log('DECLARED_CHANGE', JSON.stringify(result));
  } catch (error) {
    console.error('DECLARED CHANGE FAILED:', error.message);
    process.exitCode = 1;
  }
}
