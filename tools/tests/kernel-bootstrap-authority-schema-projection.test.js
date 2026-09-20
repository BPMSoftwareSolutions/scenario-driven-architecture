"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..", "..");
const projector = () => import(pathToFileURL(path.join(ROOT, "tools", "scripts", "project-kernel-bootstrap-authority-schemas.mjs")).href);

// The bootstrap's declared-authority schemas are single-sourced under
// kernel/schemas/ and projected into the three resolver homes. A copy edited in
// place would drift here; the projector writes the only admitted content.
test("bootstrap authority schemas project byte-for-byte from kernel/schemas", async () => {
  const { projectionTargets, projectedSchema } = await projector();
  const targets = projectionTargets();
  assert.equal(targets.length, 3, "one schema in three homes");
  for (const { name, target } of targets) {
    assert.ok(fs.existsSync(target), `${target} exists`);
    assert.equal(fs.readFileSync(target, "utf8"), projectedSchema(name), `${target} matches the projected source`);
  }
});
