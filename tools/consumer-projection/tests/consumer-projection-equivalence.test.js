"use strict";

const path = require("node:path");
const fs = require("node:fs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { observeConsumerProjectionEquivalence } = require("../observes-consumer-projection-equivalence");
const { AjvSchemaAdmission } = require("../../../artifacts/tools/dist/adapters/contracts/ajv-schema-admission.cjs");

const REPO_ROOT = path.resolve(__dirname, "../../..");
const schemaAdmission = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel", "schemas"));
const validate = (instance, schemaFilename) => schemaAdmission.validate(instance, schemaFilename);

test("cross-runtime equivalence authority is schema-admitted", () => {
  const authority = JSON.parse(fs.readFileSync(path.join(
    REPO_ROOT,
    "kernel",
    "semantic-authority",
    "consumer",
    "consumer-projection-equivalence.semantic-authority.json"
  ), "utf8"));
  const result = validate(authority, "consumer-projection-equivalence-authority.schema.json");
  assert.equal(result.valid, true, JSON.stringify(result.errors, null, 2));
});

test("three projected runtimes preserve canonical outcome and scenario lineage", { timeout: 180000 }, (t) => {
  const dotnet = spawnSync("dotnet", ["--version"], { cwd: REPO_ROOT, encoding: "utf8" });
  const pythonPath = path.join(
    REPO_ROOT,
    "languages",
    "python",
    ".venv",
    process.platform === "win32" ? "Scripts/python.exe" : "bin/python"
  );
  if (dotnet.error || dotnet.status !== 0 || !fs.existsSync(pythonPath)) {
    return t.skip("C# and Python project toolchains are required for three-runtime equivalence");
  }
  const workspaceRoot = path.join(REPO_ROOT, "examples", "generic-capability");
  const { proof } = observeConsumerProjectionEquivalence(workspaceRoot, ["node", "csharp", "python"]);
  assert.equal(proof.disposition, "BEHAVIORALLY_EQUIVALENT");
  assert.equal(proof.fixtures.length, 1);
  assert.ok(proof.fixtures.every((fixture) => fixture.disposition === "EQUIVALENT"));
  assert.ok(proof.fixtures.flatMap((fixture) => fixture.targets).every((target) =>
    target.outcomeEquivalent && target.lineageEquivalent));
});
