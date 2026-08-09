#!/usr/bin/env node
"use strict";

/**
 * Python counterpart to compares-projected-shape.js. Extracts
 * `@dataclass(frozen=True)\nclass X:` field lists and `X = Literal[...]`
 * enum aliases from both the hand-written src/scenario_kernel/contracts
 * and the generated src/scenario_kernel/generated, and diffs them by
 * type name. Same regex-based, "reporting evidence, not the proof
 * itself" limits as the other two comparators — mypy --strict is what
 * actually proves the generated code is valid.
 */

const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("../conformance/discovers-language-bindings");

const HAND_WRITTEN_DIR = path.join(REPO_ROOT, "languages", "python", "src", "scenario_kernel", "contracts");
const GENERATED_DIR = path.join(REPO_ROOT, "languages", "python", "src", "scenario_kernel", "generated");

function extractDataclasses(content) {
  const found = new Map();
  const pattern = /@dataclass\(frozen=True\)\nclass (\w+):\n([\s\S]*?)(?=\n@dataclass|$)/g;
  let match;
  while ((match = pattern.exec(content))) {
    const [, typeName, body] = match;
    const fields = body
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('"""') && !l.startsWith("#"))
      .map((line) => {
        const fieldMatch = line.match(/^(\w+):\s*([^=]+?)(?:\s*=\s*(.+))?$/);
        if (!fieldMatch) return null;
        const [, name, type, defaultLiteral] = fieldMatch;
        return { name, type: type.trim(), defaultLiteral };
      })
      .filter(Boolean);
    found.set(typeName, { kind: "dataclass", fields });
  }
  return found;
}

function extractLiterals(content) {
  const found = new Map();
  const pattern = /^(\w+) = Literal\[([\s\S]*?)\]$/gm;
  let match;
  while ((match = pattern.exec(content))) {
    const [, typeName, valuesRaw] = match;
    const values = valuesRaw
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean);
    found.set(typeName, { kind: "literal", values });
  }
  return found;
}

function loadAll(dir) {
  const all = new Map();
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith(".py") || file === "__init__.py") continue;
    const content = fs.readFileSync(path.join(dir, file), "utf8");
    for (const [name, def] of extractDataclasses(content)) all.set(name, { ...def, file });
    for (const [name, def] of extractLiterals(content)) all.set(name, { ...def, file });
  }
  return all;
}

function describe(def) {
  if (def.kind === "literal") return def.values.join(", ");
  return def.fields.map((f) => `${f.name}: ${f.type}${f.defaultLiteral ? ` = ${f.defaultLiteral}` : ""}`).join(", ");
}

function main() {
  const handWritten = loadAll(HAND_WRITTEN_DIR);
  const generated = loadAll(GENERATED_DIR);
  const allNames = new Set([...handWritten.keys(), ...generated.keys()]);

  let matchCount = 0;
  const results = [];
  for (const typeName of [...allNames].sort()) {
    const hw = handWritten.get(typeName);
    const gen = generated.get(typeName);

    if (!hw) {
      results.push({ typeName, status: "GENERATED_ONLY" });
      continue;
    }
    if (!gen) {
      results.push({ typeName, status: "HAND_WRITTEN_ONLY" });
      continue;
    }
    const same = describe(hw) === describe(gen);
    if (same) {
      matchCount++;
      results.push({ typeName, status: "MATCH" });
    } else {
      results.push({
        typeName,
        status: "MISMATCH",
        detail: `    hand-written: ${describe(hw)}\n    generated:    ${describe(gen)}`
      });
    }
  }

  for (const r of results) {
    console.log(`${r.status.padEnd(18)} ${r.typeName}`);
    if (r.detail) console.log(r.detail);
  }
  console.log(`\n${matchCount} / ${results.length} types match member-for-member.`);
  return results;
}

if (require.main === module) {
  main();
}

module.exports = { main };
