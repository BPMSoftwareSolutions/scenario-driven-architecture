"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..", "..");
const projector = () => import(pathToFileURL(path.join(ROOT, "tools", "scripts", "project-kernel-acceptance-schemas.mjs")).href);

// The acceptance schemas are single-sourced under kernel/schemas/ and projected
// into the three resolver homes. A copy edited in place would drift here; the
// projector writes the only admitted content.
test("acceptance schemas project byte-for-byte from kernel/schemas", async () => {
  const { projectionTargets, projectedSchema } = await projector();
  const targets = projectionTargets();
  assert.equal(targets.length, 6, "two schemas in three homes");
  for (const { name, target } of targets) {
    assert.ok(fs.existsSync(target), `${target} exists`);
    assert.equal(fs.readFileSync(target, "utf8"), projectedSchema(name), `${target} matches the projected source`);
  }
});

test("the receipt schema declares no invocation count coupling", () => {
  const receipt = JSON.parse(fs.readFileSync(path.join(ROOT, "kernel", "schemas", "sfx-kernel-acceptance.v1.schema.json"), "utf8"));
  assert.equal(receipt.properties.invocations.type, "array");
  assert.equal(receipt.properties.invocations.minItems, undefined, "no minItems count coupling");
});

test("the suite schema carries the declared condition vocabulary", () => {
  const suite = JSON.parse(fs.readFileSync(path.join(ROOT, "kernel", "schemas", "sfx-kernel-acceptance-suite.v1.schema.json"), "utf8"));
  assert.deepEqual(suite.$defs.condition.properties.condition.enum,
    ["equals", "present", "number-greater-than", "empty", "one-of"]);
});
