#!/usr/bin/env node
"use strict";

/**
 * Node counterpart to compares-projected-shape.js. Extracts `export
 * interface X {...}` field lists and `export type X = "a" | "b"` enum
 * unions from both the hand-written src/contracts and the generated
 * src/generated, and diffs them by type name. Regex-based, same
 * "reporting evidence, not the proof itself" limits as the C# comparator
 * — dotnet build's TS equivalent (tsc --noEmit) is what actually proves
 * the generated code is valid.
 */

const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("../conformance/discovers-language-bindings");

const HAND_WRITTEN_DIR = path.join(REPO_ROOT, "languages", "node", "src", "contracts");
const GENERATED_DIR = path.join(REPO_ROOT, "languages", "node", "src", "generated");

function extractInterfaces(content) {
  const found = new Map();
  const pattern = /export interface (\w+) \{([\s\S]*?)\n\}/g;
  let match;
  while ((match = pattern.exec(content))) {
    const [, typeName, body] = match;
    const fields = body
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const fieldMatch = line.match(/^(\w+)(\?)?:\s*(.+);$/);
        if (!fieldMatch) return null;
        const [, name, optional, type] = fieldMatch;
        return { name, optional: Boolean(optional), type };
      })
      .filter(Boolean);
    found.set(typeName, { kind: "interface", fields });
  }
  return found;
}

function extractEnums(content) {
  const found = new Map();
  const pattern = /export type (\w+) =\s*([\s\S]*?);/g;
  let match;
  while ((match = pattern.exec(content))) {
    const [, typeName, union] = match;
    const values = union
      .split("|")
      .map((v) => v.trim())
      .filter(Boolean);
    found.set(typeName, { kind: "enum", values });
  }
  return found;
}

function loadAll(dir) {
  const all = new Map();
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith(".ts")) continue;
    const content = fs.readFileSync(path.join(dir, file), "utf8");
    for (const [name, def] of extractInterfaces(content)) all.set(name, { ...def, file });
    for (const [name, def] of extractEnums(content)) all.set(name, { ...def, file });
  }
  return all;
}

function describe(def) {
  if (def.kind === "enum") return def.values.join(" | ");
  return def.fields.map((f) => `${f.name}${f.optional ? "?" : ""}: ${f.type}`).join(", ");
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
