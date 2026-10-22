// A source-kind provider for declared MySQL reads. The kernel boot resolves the
// source kind through its registry; this module owns only the MySQL-specific
// parameter binding and driver boundary. No kernel file names MySQL.

export function createMySqlDataSourceResolver(query, { parameterStyle = "positional" } = {}) {
  if (typeof query !== "function") throw new Error("MYSQL_QUERY_RUNNER_REQUIRED");
  return async (entry, input, context = {}) => {
    const readId = entry?.readId ?? "unknown";
    if (typeof entry?.statement !== "string" || entry.statement.trim().length === 0)
      throw new Error("DATA_ACCESS_STATEMENT_MISSING:" + readId);
    const parameters = bindMySqlParameters(entry, input, context, parameterStyle);
    const result = await query(entry.statement, parameters, context);
    if (!result || !Array.isArray(result.recordsets))
      throw new Error("DATA_ACCESS_RESULT_RECORDSETS_MISSING:" + readId);
    return result;
  };
}

export function bindMySqlParameters(entry, input, context = {}, parameterStyle = "positional") {
  const descriptors = Array.isArray(entry?.parameters) ? entry.parameters : [];
  const positional = [];
  const named = {};
  const pinned = context?.pinnedSession;
  for (const descriptor of descriptors) {
    const name = descriptor?.parameter;
    if (typeof name !== "string" || name.length === 0)
      throw new Error("DATA_ACCESS_PARAMETER_NAME_REQUIRED:" + (entry?.readId ?? "unknown"));
    let value;
    if (descriptor.kind === "invocation-input-json") {
      value = input === undefined ? null : JSON.stringify(input);
    } else if (descriptor.kind === "pinned-session") {
      if (!pinned || typeof pinned !== "object" || !Object.hasOwn(pinned, name))
        throw new Error("DATABASE_PINNED_SESSION_REQUIRED:" + name);
      value = pinned[name];
    } else {
      throw new Error("DATA_ACCESS_PARAMETER_KIND_UNSUPPORTED:" + descriptor.kind);
    }
    positional.push(value);
    named[name] = value;
  }
  return parameterStyle === "named" ? named : positional;
}

// The MySqlConnector equivalent for Node: own one connection per query, apply
// the declared setup statements, execute with positional placeholders, and
// normalize result sets to the kernel's JSON value model. A fake `connect` is
// injectable for the provider conformance test; production uses mysql2.
export function createMySql2QueryExecutor({ connectionString, setupStatements = [], connect } = {}) {
  const connectToMySql = connect ?? (() => defaultMySql2Connect(connectionString));
  return async function query(statement, parameters, _context = {}) {
    const connection = await connectToMySql();
    try {
      for (const setup of setupStatements) await connection.query(setup);
      const raw = await connection.query(statement, parameters);
      return { recordsets: normalizeMySqlResult(raw) };
    } finally {
      if (typeof connection.end === "function") await connection.end();
    }
  };
}

async function defaultMySql2Connect(connectionString) {
  if (typeof connectionString !== "string" || connectionString.length === 0)
    throw new Error("INVALID_MYSQL_CONNECTION_CONFIGURATION");
  let parsed;
  try {
    const url = new URL(connectionString);
    if (url.protocol !== "mysql:") throw new Error("protocol");
    parsed = {
      host: url.hostname,
      port: url.port ? Number(url.port) : 3306,
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: decodeURIComponent(url.pathname.replace(/^\//, "")),
      supportBigNumbers: true,
      bigNumberStrings: true,
      timezone: "Z",
      multipleStatements: false
    };
  } catch {
    throw new Error("INVALID_MYSQL_CONNECTION_CONFIGURATION");
  }
  const { createConnection } = await import("mysql2/promise");
  return createConnection(parsed);
}

function normalizeMySqlResult(raw) {
  if (!Array.isArray(raw)) return [];
  if (Array.isArray(raw[0])) return [normalizeRows(raw[0])];
  if (raw.every((item) => Array.isArray(item))) return raw.map(normalizeRows);
  return [normalizeRows(raw)];
}

function normalizeRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => Object.fromEntries(
    Object.entries(row ?? {}).map(([key, value]) => [key, normalizeMySqlValue(value)])
  ));
}

function normalizeMySqlValue(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return { sqlType: "varbinary", base64: value.toString("base64") };
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map(normalizeMySqlValue);
  if (typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalizeMySqlValue(item)]));
  }
  return value;
}
