import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDeclaredWriteProvider } from "./semantic-execution-graph-declared-write-provider.mjs";
import { resolveSchedulerProviders } from "../../src/kernel/bootstrap/mechanic-registry.mjs";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

function cellContext(configuration) {
  return { configuration: { binding: { platformCapabilityId: "sda-declared-write-port.v1", configuration } } };
}

test("a declared write executes through the pinned write-receipt seam and returns its bounded receipt", async () => {
  const calls = [];
  const provider = createDeclaredWriteProvider({
    readQuery: async (statement, options) => {
      calls.push({ statement, options });
      return {
        snapshotId: "sha256:snapshot",
        queryDigest: "sha256:query",
        rowCounts: [0],
        disposition: "READ_QUERY_COMPLETE",
        truncated: false,
        recordsets: []
      };
    }
  });
  const input = { payload: { label: "selected" } };
  const outcome = await provider(input, cellContext({ statement: "EXEC model.set_definition_label @input" }));

  assert.deepEqual(calls, [{
    statement: "EXEC model.set_definition_label @input",
    options: { input, rowLimit: 1, retainObjects: false, writeReceipt: true }
  }]);
  assert.deepEqual(outcome.outcomeValue, {
    snapshotId: "sha256:snapshot",
    queryDigest: "sha256:query",
    rowCounts: [0],
    disposition: "READ_QUERY_COMPLETE",
    truncated: false
  });
  assert.equal(Object.hasOwn(outcome.outcomeValue, "recordsets"), false, "a write receipt never retains row sets");
  assert.deepEqual(input, { payload: { label: "selected" } }, "the provider must not mutate its input");
});

test("an explicit host write seam is preferred over the session query runner", async () => {
  const calls = [];
  const provider = createDeclaredWriteProvider({
    writeQuery: async (statement, options) => {
      calls.push({ seam: "writeQuery", statement, options });
      return { disposition: "WRITE_COMPLETE", affectedRows: 3 };
    },
    readQuery: async () => {
      calls.push({ seam: "readQuery" });
      return { disposition: "READ_QUERY_COMPLETE" };
    }
  });
  const outcome = await provider({}, cellContext({ statement: "UPDATE model.identity_namespace SET namespace_id = @input" }));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].seam, "writeQuery");
  assert.deepEqual(outcome.outcomeValue, { disposition: "WRITE_COMPLETE", affectedRows: 3 });
});

test("a declared result column reads like a declared read, JSON text decoded", async () => {
  const provider = createDeclaredWriteProvider({
    readQuery: async () => ({
      truncated: false,
      recordsets: [[{ receipt: JSON.stringify({ changed: true, revision: 7 }) }]]
    })
  });
  const outcome = await provider({}, cellContext({
    statement: "UPDATE model.port SET configuration = @input OUTPUT inserted.receipt AS receipt",
    resultColumn: "receipt"
  }));
  assert.deepEqual(outcome.outcomeValue, { changed: true, revision: 7 });
});

test("declared write refusals are deterministic", async () => {
  const configured = createDeclaredWriteProvider({ readQuery: async () => ({ disposition: "WRITE_COMPLETE" }) });
  await assert.rejects(() => configured({}, cellContext({})),
    error => error.message === "DECLARED_WRITE_STATEMENT_MISSING");
  await assert.rejects(() => configured({}, cellContext({ statement: "" })),
    error => error.message === "DECLARED_WRITE_STATEMENT_MISSING");
  await assert.rejects(() => createDeclaredWriteProvider()({}, cellContext({ statement: "UPDATE t SET c = @input" })),
    error => error.message === "DECLARED_WRITE_EXECUTOR_MISSING");
  await assert.rejects(() => createDeclaredWriteProvider({ readQuery: async () => null })({}, cellContext({ statement: "UPDATE t SET c = @input" })),
    error => error.message === "DECLARED_WRITE_RECEIPT_MISSING");

  const withColumn = createDeclaredWriteProvider({
    readQuery: async () => ({ truncated: true, recordsets: [[{ receipt: "{}" }]] })
  });
  await assert.rejects(() => withColumn({}, cellContext({ statement: "SELECT receipt", resultColumn: "receipt" })),
    error => error.message === "DECLARED_WRITE_AUTHORITY_NOT_COHERENT");

  const noRow = createDeclaredWriteProvider({ readQuery: async () => ({ truncated: false, recordsets: [[]] }) });
  await assert.rejects(() => noRow({}, cellContext({ statement: "SELECT receipt", resultColumn: "receipt" })),
    error => error.message === "DECLARED_WRITE_AUTHORITY_NOT_COHERENT");
});

test("an undeclared configuration reaches the runner as a declaration refusal", async () => {
  const provider = createDeclaredWriteProvider({
    readQuery: async () => { throw new Error("DATABASE_READ_SESSION_MEMORY_ONLY"); }
  });
  await assert.rejects(() => provider({}, cellContext({ statement: "EXEC model.writer @input" })),
    error => error.message === "DATABASE_READ_SESSION_MEMORY_ONLY");
});

test("the inventory registry declares and resolves the declared-write graph provider", async () => {
  const registry = JSON.parse(fs.readFileSync(path.join(repositoryRoot,
    "kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json"), "utf8"));
  const entry = (registry.schedulerProviders ?? [])
    .find(candidate => candidate.providerProfileId === "sda-declared-write-graph-provider.v1");
  assert.ok(entry, "missing sda-declared-write-graph-provider.v1");
  assert.deepEqual({
    effectClassification: entry.effectClassification,
    providerModule: entry.providerModule,
    providerExport: entry.providerExport,
    factory: entry.factory
  }, {
    effectClassification: "effect",
    providerModule: "semantic-execution-graph-declared-write-provider.mjs",
    providerExport: "createDeclaredWriteProvider",
    factory: true
  });
  const providers = await resolveSchedulerProviders(repositoryRoot, {});
  assert.equal(typeof providers["sda-declared-write-graph-provider.v1"], "function");
});
