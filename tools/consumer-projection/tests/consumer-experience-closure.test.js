"use strict";

const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { REPO_ROOT } = require("../../conformance/discovers-language-bindings");
const { observeConsumerExperienceClosure } = require("../observes-consumer-experience-closure");

test("a promised experience closes only through observed runtime conditions", () => {
  const workspaceRoot = path.join(REPO_ROOT, "examples", "generic-capability");
  const { proof } = observeConsumerExperienceClosure(workspaceRoot);
  assert.equal(proof.disposition, "OBSERVABLY_TRUE");
  assert.ok(proof.fixtures.every((fixture) => fixture.disposition === "EXPERIENCE_REALIZED"));
  assert.ok(proof.fixtures.flatMap((fixture) => fixture.conditions)
    .every((condition) => condition.disposition === "OBSERVED"));
});
