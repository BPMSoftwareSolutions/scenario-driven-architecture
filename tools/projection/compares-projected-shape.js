#!/usr/bin/env node
"use strict";

/**
 * Structural diff: every `public sealed record TypeName(...)` declaration
 * found under the hand-written ScenarioKernel.Contracts source, compared
 * field-by-field (name, type, default) against its counterpart under
 * Generated/. Deliberately a regex-based extractor, not a real C# parser —
 * sufficient for this codebase's actual record declarations (no nested
 * generic type arguments with internal commas) and transparent about its
 * own limits, same as every other "reporting evidence, not the proof
 * itself" tool in this project. The proof that the generated code is
 * VALID C# is dotnet build; this script only judges whether it matches
 * the admitted shape member-for-member.
 */

const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("../conformance/discovers-language-bindings");

const HAND_WRITTEN_DIR = path.join(REPO_ROOT, "languages", "csharp", "src", "ScenarioKernel.Contracts");
const GENERATED_DIR = path.join(HAND_WRITTEN_DIR, "Generated");

function splitTopLevelCommas(text) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const ch of text) {
    if (ch === "<") depth++;
    if (ch === ">") depth--;
    if (ch === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function parseField(fieldText) {
  const eq = fieldText.indexOf("=");
  const declaration = (eq === -1 ? fieldText : fieldText.slice(0, eq)).trim();
  const defaultLiteral = eq === -1 ? undefined : fieldText.slice(eq + 1).trim();
  const lastSpace = declaration.lastIndexOf(" ");
  const type = declaration.slice(0, lastSpace).trim();
  const name = declaration.slice(lastSpace + 1).trim();
  return { name, type, defaultLiteral };
}

function extractRecords(fileContent) {
  const records = new Map();
  const pattern = /public sealed record (\w+)\(([\s\S]*?)\)(?=\s*[;{])/g;
  let match;
  while ((match = pattern.exec(fileContent))) {
    const [, typeName, paramList] = match;
    const fields = splitTopLevelCommas(paramList).map(parseField);
    records.set(typeName, fields);
  }
  return records;
}

function loadAllRecords(dir) {
  const all = new Map();
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith(".cs")) continue;
    const content = fs.readFileSync(path.join(dir, file), "utf8");
    for (const [typeName, fields] of extractRecords(content)) {
      all.set(typeName, { fields, file });
    }
  }
  return all;
}

function fieldsEqual(a, b) {
  if (a.length !== b.length) return false;
  return a.every((f, i) => f.name === b[i].name && f.type === b[i].type && f.defaultLiteral === b[i].defaultLiteral);
}

function main() {
  const handWritten = loadAllRecords(HAND_WRITTEN_DIR);
  const generated = loadAllRecords(GENERATED_DIR);

  const allTypeNames = new Set([...handWritten.keys(), ...generated.keys()]);
  const results = [];

  for (const typeName of [...allTypeNames].sort()) {
    const hw = handWritten.get(typeName);
    const gen = generated.get(typeName);

    if (!hw) {
      results.push({ typeName, status: "GENERATED_ONLY", detail: `only in Generated/${gen.file}` });
      continue;
    }
    if (!gen) {
      results.push({ typeName, status: "HAND_WRITTEN_ONLY", detail: `only in ${hw.file}, not projected` });
      continue;
    }
    if (fieldsEqual(hw.fields, gen.fields)) {
      results.push({ typeName, status: "MATCH" });
      continue;
    }

    const diffs = [];
    const maxLen = Math.max(hw.fields.length, gen.fields.length);
    for (let i = 0; i < maxLen; i++) {
      const a = hw.fields[i] ? `${hw.fields[i].type} ${hw.fields[i].name}${hw.fields[i].defaultLiteral !== undefined ? ` = ${hw.fields[i].defaultLiteral}` : ""}` : "(absent)";
      const b = gen.fields[i] ? `${gen.fields[i].type} ${gen.fields[i].name}${gen.fields[i].defaultLiteral !== undefined ? ` = ${gen.fields[i].defaultLiteral}` : ""}` : "(absent)";
      if (a !== b) diffs.push(`    [${i}] hand-written: ${a}\n        generated:    ${b}`);
    }
    results.push({ typeName, status: "MISMATCH", detail: diffs.join("\n") });
  }

  let matchCount = 0;
  for (const r of results) {
    if (r.status === "MATCH") {
      matchCount++;
      console.log(`MATCH              ${r.typeName}`);
    } else {
      console.log(`${r.status.padEnd(18)} ${r.typeName}`);
      if (r.detail) console.log(`  ${r.detail}`);
    }
  }

  console.log(`\n${matchCount} / ${results.length} types match member-for-member.`);
  return results;
}

if (require.main === module) {
  main();
}

module.exports = { main, extractRecords, loadAllRecords };
