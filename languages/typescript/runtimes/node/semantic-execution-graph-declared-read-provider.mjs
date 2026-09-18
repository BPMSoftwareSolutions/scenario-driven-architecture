// Generic "run a declared read" mechanic, symmetric to the pure factory. The
// statement and result column are data carried in the cell's port binding; the
// executor is the host query runner (host.readQuery), which the kernel boot
// injects from its own database ground. No database checkout is resolved here.
// Domain resolvers are never imported or referenced.
export function createDeclaredReadProvider(host = {}) {
  return async function readDeclared(input, context) {
    const configuration = context?.configuration?.binding?.configuration ?? context?.configuration ?? {};
    const statement = configuration.statement;
    if (typeof statement !== "string" || statement.length === 0) {
      throw new Error("DECLARED_READ_STATEMENT_MISSING");
    }
    const query = host.readQuery;
    if (typeof query !== "function") throw new Error("DECLARED_READ_EXECUTOR_MISSING");
    const result = await query(statement, { input, rowLimit: 1, retainObjects: false });
    if (result?.truncated || !Array.isArray(result?.recordsets) || result.recordsets.length !== 1 || result.recordsets[0].length !== 1) {
      throw new Error("DECLARED_READ_AUTHORITY_NOT_COHERENT");
    }
    const record = result.recordsets[0][0];
    const value = configuration.resultColumn === undefined ? record : record[configuration.resultColumn];
    return { outcomeValue: typeof value === "string" ? JSON.parse(value) : value };
  };
}
