// Generic "run a declared write" mechanic, symmetric to the declared-read
// factory. The statement is data carried in the cell's port binding; the
// executor is the host's pinned write-receipt runner: the session query seam
// every language reserves for a mutating statement (`writeReceipt: true`,
// refused today by a read-only session with `DATABASE_READ_SESSION_MEMORY_ONLY`),
// or an explicit `host.writeQuery` when a host binds one. The kernel boot
// injects the seam from its own database ground; no database checkout is
// resolved here and domain resolvers are never imported or referenced. A
// declared `resultColumn` reads like a declared read (one recordset, one row,
// JSON text decoded); without one the declared write returns the session's
// bounded receipt with row sets removed -- it never retains or replays rows.
export function createDeclaredWriteProvider(host = {}) {
  return async function writeDeclared(input, context) {
    const configuration = context?.configuration?.binding?.configuration ?? context?.configuration ?? {};
    const statement = configuration.statement;
    if (typeof statement !== "string" || statement.length === 0) {
      throw new Error("DECLARED_WRITE_STATEMENT_MISSING");
    }
    const query = typeof host.writeQuery === "function" ? host.writeQuery : host.readQuery;
    if (typeof query !== "function") throw new Error("DECLARED_WRITE_EXECUTOR_MISSING");
    const result = await query(statement, { input, rowLimit: 1, retainObjects: false, writeReceipt: true });
    if (result === null || typeof result !== "object" || Array.isArray(result)) {
      throw new Error("DECLARED_WRITE_RECEIPT_MISSING");
    }
    if (configuration.resultColumn !== undefined) {
      if (result.truncated || !Array.isArray(result.recordsets)
        || result.recordsets.length !== 1 || result.recordsets[0].length !== 1) {
        throw new Error("DECLARED_WRITE_AUTHORITY_NOT_COHERENT");
      }
      const value = result.recordsets[0][0]?.[configuration.resultColumn];
      return { outcomeValue: typeof value === "string" ? JSON.parse(value) : value };
    }
    const receipt = { ...result };
    delete receipt.recordsets;
    return { outcomeValue: receipt };
  };
}
