"use strict";
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const REPO_ROOT = path.resolve(__dirname, "../../..");
const WORKSPACE_ROOT = path.join(REPO_ROOT, "examples", "generic-capability");
const { projectConsumerCapability } = require("../../../artifacts/tools/dist/interfaces/consumer-projection/project.js");
const { observeConsumerExperienceClosure } = require("../../../artifacts/tools/dist/interfaces/consumer-projection/assure.js");

test("a promised experience closes only through observed runtime conditions", async () => {
  const compilation = await projectConsumerCapability(WORKSPACE_ROOT, { repositoryRoot: REPO_ROOT, projectionTargets: ["node"] });
  const result = await observeConsumerExperienceClosure(REPO_ROOT, WORKSPACE_ROOT, compilation);
  const proof = result.closure.evidence;
  assert.equal(proof.disposition, "OBSERVABLY_TRUE");
  assert.ok(proof.fixtures.every((fixture) => fixture.disposition === "EXPERIENCE_REALIZED"));
  assert.ok(proof.fixtures.flatMap((fixture) => fixture.conditions).every((condition) => condition.disposition === "OBSERVED"));
  assert.deepEqual(result.conditionIds, ["consumer-experience-is-realized-by-observed-runtime-outcomes"]);
});
