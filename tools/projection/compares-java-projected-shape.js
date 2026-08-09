#!/usr/bin/env node
"use strict";

/**
 * Exhaustively compares the Java source emitted on disk with a fresh
 * in-memory derivation from the canonical schemas. Unlike the earlier
 * manifest-name check, this covers every projected type and compares record
 * component order/name/type, constants, enum constant names, and wire values.
 */
const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("../conformance/discovers-language-bindings");
const { Projector } = require("./projects-java-structural-model");

const PROFILE_PATH = path.join(
  REPO_ROOT,
  "languages",
  "java",
  "projection",
  "scenario-kernel-java.projection.json"
);

function screamingSnakeCase(value) {
  return value.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/[^A-Za-z0-9]+/g, "_").toUpperCase();
}

function splitTopLevelCommas(text) {
  const values = [];
  let depth = 0;
  let current = "";
  for (const character of text) {
    if (character === "<") depth += 1;
    if (character === ">") depth -= 1;
    if (character === "," && depth === 0) {
      if (current.trim()) values.push(current.trim());
      current = "";
    } else {
      current += character;
    }
  }
  if (current.trim()) values.push(current.trim());
  return values;
}

function literalValue(encoded) {
  if (encoded === "true") return true;
  if (encoded === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(encoded)) return Number(encoded);
  return JSON.parse(encoded);
}

function parseRecord(source, typeName) {
  const declaration = new RegExp(`public\\s+record\\s+${typeName}\\s*\\(([\\s\\S]*?)\\)\\s*\\{`).exec(source);
  if (!declaration) return null;
  const fields = splitTopLevelCommas(declaration[1]).map((component) => {
    const separator = component.lastIndexOf(" ");
    return { type: component.slice(0, separator).trim(), name: component.slice(separator + 1).trim() };
  });
  const consts = [];
  const constPattern = /public\s+static\s+final\s+String\s+(\w+)\s*=\s*("(?:\\.|[^"\\])*")\s*;/g;
  let match;
  while ((match = constPattern.exec(source))) consts.push({ name: match[1], value: literalValue(match[2]) });
  return { kind: "record", fields, consts };
}

function parseEnum(source, typeName) {
  const declaration = new RegExp(`public\\s+enum\\s+${typeName}\\s*\\{([\\s\\S]*?);`).exec(source);
  if (!declaration) return null;
  const constants = splitTopLevelCommas(declaration[1]).map((encoded) => {
    const match = /^(\w+)\s*\(("(?:\\.|[^"\\])*")\)$/.exec(encoded.trim());
    if (!match) throw new Error(`cannot parse ${typeName} enum constant: ${encoded}`);
    return { name: match[1], value: literalValue(match[2]) };
  });
  return { kind: "enum", constants };
}

function expectedShape(definition) {
  if (definition.kind === "enum") {
    return {
      kind: "enum",
      constants: definition.values.map((value) => ({ name: screamingSnakeCase(value), value }))
    };
  }
  return {
    kind: "record",
    fields: definition.fields.map(({ type, name }) => ({ type, name })),
    consts: definition.consts.map(({ name, value }) => ({ name, value }))
  };
}

function describe(shape) {
  if (shape.kind === "enum") {
    return shape.constants.map(({ name, value }) => `${name}(${JSON.stringify(value)})`).join(", ");
  }
  const fields = shape.fields.map(({ type, name }) => `${type} ${name}`).join(", ");
  const consts = shape.consts.map(({ name, value }) => `${name}=${JSON.stringify(value)}`).join(", ");
  return consts ? `${fields}; constants: ${consts}` : fields;
}

function main() {
  const profile = JSON.parse(fs.readFileSync(PROFILE_PATH, "utf8"));
  const projector = new Projector(profile);
  projector.project();
  const outputDirectory = path.join(REPO_ROOT, "languages", "java", profile.outputDirectory);
  const results = [];

  for (const typeName of projector.emissionOrder) {
    const sourcePath = path.join(outputDirectory, `${typeName}.java`);
    if (!fs.existsSync(sourcePath)) {
      results.push({ typeName, status: "HAND_WRITTEN_ONLY", detail: "canonical projected type has no emitted source" });
      continue;
    }
    const source = fs.readFileSync(sourcePath, "utf8");
    const expected = expectedShape(projector.types.get(typeName));
    let actual;
    try {
      actual = expected.kind === "enum" ? parseEnum(source, typeName) : parseRecord(source, typeName);
    } catch (error) {
      results.push({ typeName, status: "MISMATCH", detail: error.message });
      continue;
    }
    if (!actual) {
      results.push({ typeName, status: "MISMATCH", detail: `emitted ${expected.kind} declaration missing` });
      continue;
    }
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
      results.push({ typeName, status: "MATCH" });
    } else {
      results.push({
        typeName,
        status: "MISMATCH",
        detail: `expected: ${describe(expected)}\nactual:   ${describe(actual)}`
      });
    }
  }

  const expectedFiles = new Set(projector.emissionOrder.map((typeName) => `${typeName}.java`));
  for (const file of fs.readdirSync(outputDirectory).filter((candidate) => candidate.endsWith(".java")).sort()) {
    if (!expectedFiles.has(file)) {
      results.push({ typeName: file.slice(0, -5), status: "GENERATED_ONLY", detail: "not derived by canonical schema projection" });
    }
  }

  for (const result of results) {
    console.log(`${result.status.padEnd(18)} ${result.typeName}${result.detail ? ` — ${result.detail}` : ""}`);
  }
  console.log(`\n${results.filter((result) => result.status === "MATCH").length} / ${results.length} types match exactly.`);
  return results;
}

if (require.main === module) main();

module.exports = { main, parseRecord, parseEnum, expectedShape };
