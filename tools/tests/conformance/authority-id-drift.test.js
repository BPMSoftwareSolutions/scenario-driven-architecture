"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// The language-neutral rename retired the Node-home authority identities. The
// SDA repository must name only the neutral ones; the estate's already-applied
// migrations are the append-only record of the retired generation and are
// frozen at the counts below by the rename and repair migrations, so the check
// is shrink-only: a new file, or growth in a legacy file, fails.
const ROOT = path.resolve(__dirname, "..", "..", "..");
const SELF = path.resolve(__filename);
const ESTATE_MIGRATIONS = path.resolve(ROOT, "..", "sfx-embody", "sql", "migrations");
const RETIRED_AUTHORITY_REFERENCES = [
  /node-boot-data-access/,
  /sda-node-boot-data-access/,
  /sda-node-command-operations/,
  /node-boot-command-operations/
];
const SCANNED_EXTENSIONS = new Set([
  ".mjs", ".js", ".cjs", ".cts", ".mts", ".ts",
  ".cs", ".py", ".java", ".go", ".cpp", ".hpp", ".h",
  ".json", ".sql", ".yml", ".yaml", ".ps1", ".sh"
]);
const EXCLUDED_DIRECTORIES = new Set([
  ".git", "node_modules", "artifacts", ".tmp", "bin", "obj", "__pycache__", ".venv", ".mypy_cache", ".pytest_cache"
]);
const HISTORICAL_RENAME_RECORD = new Map([
  ["declare-change-family-admission.sql", 1],
  ["declare-circuit-typed-input.sql", 7],
  ["declare-data-access-provider-change.sql", 1],
  ["declare-kernel-acceptance-suite.sql", 6],
  ["declare-kernel-boot-authority-rows.sql", 22],
  ["declare-kernel-carrier-authorities.sql", 2],
  ["declare-provider-authority-rows.sql", 1],
  ["declare-provider-command-operations.sql", 6],
  ["declare-provider-command-reads.sql", 1],
  ["repoint-circuit-reader-to-live-ancestor-walk.sql", 6]
]);

function scan(root, excludedFiles = new Set()) {
  const findings = new Map();
  const visit = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (EXCLUDED_DIRECTORIES.has(entry.name)) continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(file);
        continue;
      }
      if (!SCANNED_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
      if (excludedFiles.has(path.resolve(file))) continue;
      const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
      const count = lines.filter(line => RETIRED_AUTHORITY_REFERENCES.some(pattern => pattern.test(line))).length;
      if (count > 0) findings.set(path.relative(root, file), count);
    }
  };
  if (fs.existsSync(root)) visit(root);
  return findings;
}

test("the SDA repository names no retired data-access or command-operations authority", () => {
  const findings = scan(ROOT, new Set([SELF]));
  assert.deepEqual([...findings.entries()], []);
});

test("the estate names no retired authority outside the frozen rename record", {
  skip: !fs.existsSync(ESTATE_MIGRATIONS) && "the sfx-embody checkout is not beside this repository"
}, () => {
  const findings = scan(ESTATE_MIGRATIONS);
  for (const [file, count] of findings) {
    const frozen = HISTORICAL_RENAME_RECORD.get(file.replaceAll("\\", "/"));
    assert.ok(frozen !== undefined, `new retired-authority reference in the estate: ${file} (${count})`);
    assert.ok(count <= frozen, `retired-authority references grew in ${file}: ${count} > frozen ${frozen}`);
  }
});
