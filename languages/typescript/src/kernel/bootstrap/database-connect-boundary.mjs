import sql from 'mssql';
import { execFileSync } from 'node:child_process';

// The database ground's driver and connection resolution. The connection string
// is resolved through one declared environment-variable name: the process
// environment first, then the Windows User and Machine scopes. Resolution runs
// before the memory-process restriction is installed, and the string lives only
// in the connect boundary closure -- never in process.env, an observation, a
// spawned child or retained evidence.
export { sql };

export function connectionString(name) {
  if (process.env[name]) return process.env[name];
  if (process.platform === 'win32') {
    if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw new Error('INVALID_CONNECTION_VARIABLE_NAME');
    const script = `$v=[Environment]::GetEnvironmentVariable('${name}','User'); if(-not $v){$v=[Environment]::GetEnvironmentVariable('${name}','Machine')}; [Console]::Write($v)`;
    const value = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true }).trim();
    if (value) return value;
  }
  throw new Error('CONNECTION_VARIABLE_NOT_FOUND:' + name);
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
