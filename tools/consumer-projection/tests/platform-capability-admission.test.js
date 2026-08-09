"use strict";

const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const CATALOG_PATH = path.join(
  REPO_ROOT,
  "kernel",
  "semantic-authority",
  "consumer",
  "sda-platform-capabilities.semantic-authority.json"
);

test("every ADMITTED consumer platform capability resolves to platform implementation and proof", () => {
  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
  assert.ok(catalog.capabilities.length > 0);
  for (const capability of catalog.capabilities) {
    assert.equal(capability.status, "ADMITTED");
    assert.ok(fs.existsSync(path.join(REPO_ROOT, capability.implementationRef)), capability.implementationRef);
    assert.ok(fs.existsSync(path.join(REPO_ROOT, capability.conformanceRef)), capability.conformanceRef);
    assert.ok(!capability.implementationRef.startsWith("examples/"), "platform mechanics cannot live in a consumer");
  }
});
