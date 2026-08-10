"use strict";

const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { REPO_ROOT } = require("../conformance/discovers-language-bindings");

const CAPABILITY_ROOT = path.join(REPO_ROOT, "tools", "src", "capabilities");
const PROHIBITED = [
  /from\s+["']node:/,
  /from\s+["'][^"']*\/adapters\//,
  /require\s*\(\s*["']node:/,
  /\bprocess\./,
  /\bconsole\./
];

function sourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const resolved = path.join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(resolved) : entry.name.endsWith(".ts") ? [resolved] : [];
  });
}

test("capability and scenario modules do not import Node infrastructure", () => {
  const violations = [];
  for (const file of sourceFiles(CAPABILITY_ROOT)) {
    const source = fs.readFileSync(file, "utf8");
    for (const pattern of PROHIBITED) {
      if (pattern.test(source)) violations.push(`${path.relative(REPO_ROOT, file)} matches ${pattern}`);
    }
  }
  assert.deepEqual(violations, []);
});
