"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const BOOTSTRAP = path.join(__dirname, "..", "..", "languages", "typescript", "src", "kernel", "bootstrap");
const load = name => import(pathToFileURL(path.join(BOOTSTRAP, name)).href);

const AUTHORITY_ID = "sda-kernel-boot-data-access.v1";

// A complete, compact authority that satisfies the projected schema. It is not
// an estate body; it exists only to prove the load path admits a well-formed
// authority and refuses a malformed one.
function validAuthority() {
  return {
    $schema: "https://schemas.scenario-driven.dev/kernel/sda-kernel-boot-data-access-authority.v1.schema.json",
    dataAccessType: "kernel-boot-data-access-authority.v1",
    authorityId: AUTHORITY_ID,
    authorityVersion: "1.0.0",
    lifecycle: "ADMITTED",
    family: "fixture",
    runtimeResolution: {
      authorityRef: "kernel/semantic-authority/consumer/sda-kernel-boot-data-access.authority.v1.json",
      resolutionKind: "declared-constant",
      resolverConstant: "DATA_ACCESS_AUTHORITY_REF",
      resolvedBy: "fixture",
      base: "fixture"
    },
    sourceKinds: [{ sourceKind: "tsql", meaning: "fixture", realization: "fixture", executorParameter: "query" }],
    reads: [{
      readId: "fixture-read",
      purpose: "fixture",
      sourceKind: "tsql",
      classification: "observation",
      statement: "SELECT 1 AS value",
      parameters: [{ parameter: "estate_model_pk", kind: "pinned-session" }],
      resultMapping: { recordsets: [{ index: 0, role: "fixture", columns: ["value"] }] }
    }],
    digestAlgorithm: "sha256 of canonical recursive-key-order JSON excluding authorityDigest",
    sessionPolicy: {
      modelDefinitions: { statement: "SELECT 1", purpose: "fixture" },
      impersonation: { statement: "EXECUTE AS USER='sidefx_reader' WITH NO REVERT;", purpose: "fixture" }
    },
    guardSuspensions: [],
    changeContracts: {},
    changeOperations: [],
    changeKinds: [],
    changeAdmissions: [],
    authorityDigest: "sha256:" + "0".repeat(64)
  };
}

function groundReadResult(body) {
  const bytes = Buffer.from(JSON.stringify(body), "utf8");
  const digest = crypto.createHash("sha256").update(bytes).digest("hex");
  const recordsets = [[{ byte_length: bytes.length, content_digest: digest, content_bytes: bytes }]];
  return { recordsets, recordset: recordsets[0] };
}

// The smallest driver seam the read session needs: one pinned transaction, one
// query runner returning the ground authority, and a closeable pool. No
// database is touched.
function session({ body }) {
  class Transaction {
    on() {}
    async begin() {}
    async rollback() {}
  }
  class Request {
    input() { return this; }
    async query() { return groundReadResult(body); }
    async batch() {}
  }
  const sql = {
    BigInt: "BigInt",
    VarChar: () => "VarChar",
    NVarChar: () => "NVarChar",
    MAX: "MAX",
    Transaction,
    Request
  };
  return {
    connect: async () => ({ close: async () => {} }),
    sql,
    pinModel: async () => ({
      estate_model_pk: 1,
      snapshot_id: "sha256:" + "a".repeat(64),
      projection_id: "sha256:" + "b".repeat(64)
    }),
    normalizeSql: value => value,
    stable: value => JSON.stringify(value),
    hash: () => "sha256:" + "0".repeat(64),
    digest: () => "sha256:" + "0".repeat(64),
    queryRowLimit: 1000
  };
}

test("a malformed authority is refused on load with DATA_ACCESS_AUTHORITY_SCHEMA_INVALID", async () => {
  const { withDatabaseReadSession } = await load("database-read-session.mjs");
  const malformed = { authorityId: AUTHORITY_ID, reads: [] };
  await assert.rejects(
    withDatabaseReadSession(session({ body: malformed }), async () => "unreachable"),
    error => {
      assert.match(error.message, new RegExp("^DATA_ACCESS_AUTHORITY_SCHEMA_INVALID:" + AUTHORITY_ID.replaceAll(".", "\\.") + ":"));
      return true;
    }
  );
});

test("a well-formed authority is admitted on load and handed to the session", async () => {
  const { withDatabaseReadSession } = await load("database-read-session.mjs");
  let seen;
  const result = await withDatabaseReadSession(session({ body: validAuthority() }), async (readQuery, evidence, authority) => {
    seen = authority;
    return "invoked";
  });
  assert.equal(result, "invoked");
  assert.equal(seen.authorityId, AUTHORITY_ID);
  assert.equal(seen.reads[0].readId, "fixture-read");
});

test("the validator reads the projected schema from its own home", async () => {
  const { assertDataAccessAuthoritySchema, DATA_ACCESS_AUTHORITY_SCHEMA_FILE } = await load("data-access-authority-schema.mjs");
  assert.match(DATA_ACCESS_AUTHORITY_SCHEMA_FILE, /^sda-kernel-boot-data-access-authority\.v1\.schema\.json$/);
  const authority = validAuthority();
  assert.equal(assertDataAccessAuthoritySchema(authority), authority);
});
