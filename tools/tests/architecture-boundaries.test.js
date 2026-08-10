"use strict";

const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const REPO_ROOT = path.resolve(__dirname, "../..");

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

test("superseded tooling trees and legacy entrypoints cannot return", () => {
  assert.equal(fs.existsSync(path.join(REPO_ROOT, "tools", "conformance")), false);
  assert.equal(fs.existsSync(path.join(REPO_ROOT, "tools", "projection")), false);
  assert.equal(fs.existsSync(path.join(REPO_ROOT, "tools", "consumer-projection")), false);
  const roots = [path.join(REPO_ROOT, "package.json"), path.join(REPO_ROOT, "tools")];
  const legacyReference = /(?:tools\/(?:conformance|consumer-projection)\/|(?:\.\.\/)+conformance\/(?:asserts|computes|discovers|evaluates|generate|inspects|observes|runs|validates))/;
  const violations = [];
  const inspect = (candidate) => {
    const stat = fs.statSync(candidate);
    if (stat.isDirectory()) {
      if (candidate.includes(`${path.sep}artifacts${path.sep}`)) return;
      for (const entry of fs.readdirSync(candidate)) inspect(path.join(candidate, entry));
      return;
    }
    if (!/\.(?:cjs|js|json|mjs|ts)$/.test(candidate)) return;
    if (legacyReference.test(fs.readFileSync(candidate, "utf8"))) {
      violations.push(path.relative(REPO_ROOT, candidate));
    }
  };
  for (const root of roots) inspect(root);
  assert.deepEqual(violations, []);
});
