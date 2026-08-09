"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { projectConsumerCapability } = require("../projects-consumer-capability");
const { validateProjectedMechanicalSterility } = require("../validates-projected-mechanical-sterility");

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const WORKSPACE_ROOT = path.join(REPO_ROOT, "examples", "generic-capability");

test("every projected executable artifact is a mechanically sterile seam", () => {
  const result = projectConsumerCapability(WORKSPACE_ROOT);
  const conformance = validateProjectedMechanicalSterility(result.outDir);
  assert.equal(conformance.disposition, "PURE_PROJECTION_CONFORMS");
  assert.ok(Object.values(conformance.forbiddenExecutableMechanics).every((count) => count === 0));
});

test("a projected branch, loop, throw, or serializer is an admission violation", () => {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sda-projection-sterility-"));
  try {
    fs.writeFileSync(
      path.join(temporaryRoot, "impure.generated.mjs"),
      "if (value) { for (const item of values) { throw new Error(JSON.stringify(item)); } }\n",
      "utf8"
    );
    const conformance = validateProjectedMechanicalSterility(temporaryRoot);
    assert.equal(conformance.disposition, "PROJECTED_EXECUTION_MECHANIC_VIOLATION");
    for (const mechanic of ["branch", "iteration", "throw", "object-construction", "serialization"]) {
      assert.ok(conformance.forbiddenExecutableMechanics[mechanic] > 0, `expected ${mechanic} violation`);
    }
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});
