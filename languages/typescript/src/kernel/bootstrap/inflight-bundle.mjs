import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readKernelBootConfiguration } from './runtime-configuration.mjs';
import { createDatabaseConnectBoundary, connectionString, sql } from './database-connect-boundary.mjs';
import { withDatabaseReadSession, digest, hash, normalizeSql, pinModel, stable } from './database-read-session.mjs';
import { readAuthority } from './authority-read.mjs';

// The preflight/evidence lifecycle tool on the kernel ground. It applies an
// authored rollback experiment inside one pinned read session, extracts the
// capability's declared authority through the kernel's declared reads, and
// retains the bundle on disk when asked. The experiment is always rolled back:
// nothing here commits, and nothing here is on the invocation path.
export async function extractInflightBundle({ experimentFile, bundleFile, capabilityId, target, bootConfiguration } = {}) {
  if (typeof experimentFile !== 'string' || experimentFile.length === 0) throw new Error('INFLIGHT_EXPERIMENT_FILE_REQUIRED');
  if (typeof capabilityId !== 'string' || capabilityId.length === 0) throw new Error('INFLIGHT_CAPABILITY_REQUIRED');
  const config = bootConfiguration ?? readKernelBootConfiguration();
  const { connectionEnvironmentVariable, queryRowLimit, requestTimeoutMs } = config;
  const connect = createDatabaseConnectBoundary({ sql,
    connectionString: connectionString(connectionEnvironmentVariable),
    connectionName: connectionEnvironmentVariable, requestTimeoutMs });

  const experiment = await fs.readFile(experimentFile, 'utf8');
  const at = experiment.lastIndexOf('ROLLBACK TRANSACTION;');
  if (at < 0) throw new Error('NO_ROLLBACK_IN_EXPERIMENT');
  const batches = experiment.slice(0, at).split(/^\s*GO\s*$/mi).map(batch => batch.trim()).filter(Boolean);

  const bundle = await withDatabaseReadSession({ connect, sql, pinModel, normalizeSql, stable, hash, digest, queryRowLimit },
    async readQuery => {
      const { authority, closure, mechanics, graphSource } = await readAuthority(
        { capabilityId, ...(target === undefined ? {} : { target }) },
        { query: readQuery, retainObjects: false });
      const selected = authority.recordsets[0]?.[0];
      if (!selected) throw new Error('CAPABILITY_NOT_FOUND:' + capabilityId);
      return {
        bundleType: 'sfx-inflight-bundle.v1',
        extractedAt: new Date().toISOString(),
        experimentFile,
        selection: { capabilityId, scenarioId: selected.scenario_id,
          ...(selected.namespace_id === undefined ? {} : { namespaceId: selected.namespace_id }),
          ...(target === undefined ? {} : { target }) },
        authority, closure, resolutions: null, mechanics, graphSource,
        pins: { snapshotId: authority.snapshotId, projectionDigest: authority.projectionDigest,
          viewDefinitionDigest: authority.viewDefinitionDigest }
      };
    },
    { beforePin: async tx => { for (const batch of batches) await new sql.Request(tx).batch(batch); } });

  if (typeof bundleFile === 'string' && bundleFile.length > 0) {
    const resolved = path.resolve(bundleFile);
    await fs.mkdir(path.dirname(resolved), { recursive: true });
    await fs.writeFile(resolved, JSON.stringify(bundle, null, 2) + '\n');
  }
  return bundle;
}

const invokedDirectly = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const [experimentFile, bundleFile, capabilityId, target] = process.argv.slice(2);
  if (!experimentFile || !bundleFile || !capabilityId) {
    console.error('usage: node languages/typescript/src/kernel/bootstrap/inflight-bundle.mjs <experiment.sql> <bundle.json> <capabilityId> [target]');
    process.exitCode = 2;
  } else {
    extractInflightBundle({ experimentFile, bundleFile, capabilityId, target })
      .then(result => console.log('BUNDLE', bundleFile, 'authorityRows', result.authority.rowCounts,
        'closureRows', result.closure.rowCounts, 'mechanicRows', result.mechanics.rowCounts))
      .catch(error => { console.error('EXTRACT FAILED:', error.message); process.exitCode = 1; });
  }
}
