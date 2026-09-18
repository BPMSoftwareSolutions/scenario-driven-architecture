import sql from 'mssql';
import { releaseBootCredential } from './boot-credential.mjs';

// The database ground's driver and connection resolution. The connection string
// resolves from the declared credential vault through the host realization
// (boot-credential.mjs) at the connect boundary: there is no connection
// environment variable and no environment fallback. A sealed realization or an
// absent entry fails closed with VAULT_SEALED / CREDENTIAL_NOT_AVAILABLE.
// Resolution runs before the memory-process restriction is installed, and the
// string lives only in the connect boundary closure -- never in process.env, an
// observation, a spawned child or retained evidence.
export { sql };

export async function connectionString(bootConfiguration = {}) {
  const { connectionCredentialReference, credentialVault, sdaRoot } = bootConfiguration;
  if (typeof connectionCredentialReference !== 'string' || connectionCredentialReference.length === 0) {
    throw new Error('CONNECTION_CREDENTIAL_REFERENCE_REQUIRED');
  }
  return releaseBootCredential({ referenceName: connectionCredentialReference,
    vault: credentialVault, sdaRoot });
}

// The database connect boundary. The connection string is parsed and pooled
// here, at connect time, and never copied into process.env: no observation,
// spawned child or retained evidence can read it, and a failed connect closes
// its own pool before the error leaves the boundary.
export function createDatabaseConnectBoundary({ sql, connectionString, connectionName, requestTimeoutMs }) {
  if (typeof connectionString !== 'string' || connectionString.length === 0) {
    return async () => { throw new Error('INVALID_OR_MISSING_SQL_CONNECTION_CONFIGURATION:' + connectionName); };
  }
  return async function connect() {
    let parsed;
    try { parsed = sql.ConnectionPool.parseConnectionString(connectionString); }
    catch { throw new Error('INVALID_OR_MISSING_SQL_CONNECTION_CONFIGURATION:' + connectionName); }
    parsed.requestTimeout = requestTimeoutMs;
    parsed.pool = { max: 2, min: 0, idleTimeoutMillis: 10000 };
    const pool = new sql.ConnectionPool(parsed);
    pool.on('error', () => {});
    try { return await pool.connect(); }
    catch (error) {
      await pool.close().catch(() => {});
      throw new Error('DATABASE_CONNECTION_FAILED:' + (error.code ?? 'UNKNOWN'));
    }
  };
}
