import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { createDataAccess } from "../../src/kernel/bootstrap/data-access.mjs";
import {
  createMySql2QueryExecutor,
  createMySqlDataSourceResolver
} from "../../runtimes/node/mysql-data-source-provider.mjs";

const mysqlAuthority = {
  reads: [{
    readId: "mysql-read",
    sourceKind: "mysql",
    statement: "SELECT ?, ?",
    parameters: [
      { parameter: "input", kind: "invocation-input-json" },
      { parameter: "estate_model_pk", kind: "pinned-session" }
    ]
  }]
};

test("a mysql source kind resolves through the boot registry without a kernel branch", async () => {
  const calls = [];
  const resolver = createMySqlDataSourceResolver(async (statement, parameters, context) => {
    calls.push({ statement, parameters, context });
    return { recordsets: [[{ value: 7 }]] };
  });
  const access = await createDataAccess({ authority: mysqlAuthority, sources: { mysql: resolver } });

  const result = await access.read("mysql-read", { seed: 7 }, { pinnedSession: { estate_model_pk: 42 } });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].statement, "SELECT ?, ?");
  assert.deepEqual(calls[0].parameters, ['{"seed":7}', 42]);
  assert.deepEqual(result.recordsets, [[{ value: 7 }]]);
});

test("an unregistered source kind fails closed", async () => {
  const access = await createDataAccess({ authority: mysqlAuthority, sources: {} });
  await assert.rejects(() => access.read("mysql-read", null), /DATA_ACCESS_SOURCE_KIND_NOT_RESOLVED:mysql:mysql-read/);
});

test("the persistence provider authority declares mysql and its per-language adapters", () => {
  const authority = JSON.parse(fs.readFileSync(new URL(
    "../../../../kernel/semantic-authority/consumer/persistence-providers.authority.v1.json",
    import.meta.url
  ), "utf8"));
  const mysql = authority.providers.find((provider) => provider.sourceKind === "mysql");
  assert.ok(mysql);
  assert.equal(mysql.engine, "mysql");
  assert.match(mysql.implementations.node, /mysql-data-source-provider\.mjs$/);
  assert.match(mysql.implementations.csharp, /MySqlDataSourceProvider\.cs$/);
  assert.match(mysql.implementations.python, /mysql_data_source_provider\.py$/);
});

test("the mysql2 executor applies setup statements and normalizes the result set", async () => {
  const calls = [];
  const connection = {
    query: async (statement, parameters) => {
      calls.push({ statement, parameters });
      return [[{ value: 1, when: new Date("2026-01-01T00:00:00Z") }], []];
    },
    end: async () => {}
  };
  const executor = createMySql2QueryExecutor({
    connect: async () => connection,
    setupStatements: ["SET time_zone='+00:00'"]
  });

  const result = await executor("SELECT ?", [7]);

  assert.deepEqual(calls.map((call) => call.statement), ["SET time_zone='+00:00'", "SELECT ?"]);
  assert.deepEqual(calls[1].parameters, [7]);
  assert.deepEqual(result.recordsets, [[{ value: 1, when: "2026-01-01T00:00:00.000Z" }]]);
});
