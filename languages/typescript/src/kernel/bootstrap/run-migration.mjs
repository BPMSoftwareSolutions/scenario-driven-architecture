import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readKernelBootConfiguration } from './runtime-configuration.mjs';
import { createDatabaseConnectBoundary, connectionString, sql } from './database-connect-boundary.mjs';

// The bootstrap installer's run primitive on the kernel ground. It runs one
// migration .sql on ONE connection, batch-by-batch (split on GO), WITHOUT
// wrapping it in an outer transaction: the migration owns its own
// BEGIN TRANSACTION / ROLLBACK|COMMIT exactly as authored.
//
//   node languages/typescript/src/kernel/bootstrap/run-migration.mjs <migration.sql>
//
// This is the runner for both phases of the database change lifecycle
// (sql/README.md):
//
//   verification  - the file ends in ROLLBACK; read the printed result sets.
//   installation  - the file ends in COMMIT (a committed copy); the effects
//                   persist and the same result sets are printed.
//
// No database checkout is named here: the connection resolves through the
// kernel boot configuration's single environment-variable name. The migration
// .sql stays estate authority.
export async function runMigration({ migrationFile, bootConfiguration } = {}) {
  if (typeof migrationFile !== 'string' || migrationFile.length === 0) throw new Error('MIGRATION_FILE_REQUIRED');
  const config = bootConfiguration ?? readKernelBootConfiguration();
  const { connectionEnvironmentVariable, requestTimeoutMs } = config;
  const connect = createDatabaseConnectBoundary({ sql,
    connectionString: connectionString(connectionEnvironmentVariable),
    connectionName: connectionEnvironmentVariable, requestTimeoutMs });
  const text = await fs.readFile(migrationFile, 'utf8');
  const batches = text.split(/^\s*GO\s*$/mi).map(batch => batch.trim()).filter(Boolean);
  const disposition = /COMMIT TRANSACTION\s*;/i.test(text) ? 'COMMIT'
    : (/ROLLBACK TRANSACTION\s*;/i.test(text) ? 'ROLLBACK' : 'NONE');
  const pool = await connect();
  const resultSets = [];
  try {
    let index = 0;
    for (const batch of batches) {
      index++;
      const result = await new sql.Request(pool).batch(batch);
      for (const rows of result.recordsets) {
        if (!rows.length) continue;
        const name = rows[0].result_set ?? rows[0].section ?? `batch ${index}`;
        resultSets.push({ name, rowCount: rows.length, rows: rows.slice(0, 20).map(row => ({ ...row })) });
      }
    }
  } finally {
    await pool.close();
  }
  return { migrationFile, disposition, batchCount: batches.length, resultSets };
}

const invokedDirectly = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const [migrationFile] = process.argv.slice(2);
  if (!migrationFile) {
    console.error('usage: node languages/typescript/src/kernel/bootstrap/run-migration.mjs <migration.sql>');
    process.exitCode = 2;
  } else {
    runMigration({ migrationFile }).then(result => {
      for (const { name, rowCount, rows } of result.resultSets) {
        console.log('RS', name, 'rows', rowCount);
        for (const row of rows) console.log('  ', JSON.stringify(row));
      }
      console.log(`MIGRATION ${result.disposition} COMPLETE (${migrationFile})`);
    }).catch(error => {
      console.error('MIGRATION FAILED:', error.message, 'number=' + error.number, 'line=' + error.lineNumber);
      process.exitCode = 1;
    });
  }
}
