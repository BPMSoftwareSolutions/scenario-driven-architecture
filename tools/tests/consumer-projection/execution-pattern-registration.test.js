"use strict";

const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const Ajv2020 = require("ajv/dist/2020").default;

const REPO_ROOT = path.resolve(__dirname, "../../..");
const REGISTRY_ROOT = path.join(REPO_ROOT, "kernel", "semantic-authority", "consumer");
const SCHEMA_PATH = path.join(REPO_ROOT, "kernel", "schemas", "execution-pattern.v1.schema.json");
const TARGETS = ["node", "python", "csharp"];
const PENDING_DECOMPOSITION_EXPORTS = Object.freeze({
  node: "executeDecomposition",
  python: "execute_decomposition",
  csharp: "ExecuteDecomposition"
});

const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, "utf8"));
const PATTERN_TYPES = Object.freeze([...schema.$defs.patternType.enum].sort());
const validateRegistration = new Ajv2020({ strict: false, allErrors: true }).compile({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $ref: "#/$defs/registration",
  $defs: schema.$defs
});

const EXPORT_DECLARATIONS = Object.freeze({
  python: (providerExport) => new RegExp(`(?:^|\\n)\\s*(?:def\\s+)?${providerExport}\\s*(?:=|\\()`),
  csharp: (providerExport) => new RegExp(`\\b${providerExport}\\s*\\(`)
});

function loadRegistry(target) {
  const file = path.join(REGISTRY_ROOT, `${target}-mechanic-registry.authority.v1.json`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

async function unresolvedReason(target, registry, entry) {
  const modulePath = path.join(REPO_ROOT, registry.providerModuleRoot, entry.providerModule);
  if (!fs.existsSync(modulePath)) return `module '${entry.providerModule}' does not exist`;
  if (target === "node") {
    const module = await import(pathToFileURL(modulePath).href);
    return module[entry.providerExport] !== undefined
      ? undefined
      : `module does not export '${entry.providerExport}'`;
  }
  const source = fs.readFileSync(modulePath, "utf8");
  return EXPORT_DECLARATIONS[target](entry.providerExport).test(source)
    ? undefined
    : `module does not declare '${entry.providerExport}'`;
}

for (const target of TARGETS) {
  test(`${target} execution-pattern registrations are schema-admitted and cover the closed pattern set exactly once`, () => {
    const registry = loadRegistry(target);
    assert.ok(Array.isArray(registry.executionPatterns), `${target} declares executionPatterns`);
    for (const entry of registry.executionPatterns) {
      assert.equal(validateRegistration(entry), true,
        `${target} ${entry.patternType}: ${JSON.stringify(validateRegistration.errors)}`);
      assert.equal(entry.mode, "execute", `${target} ${entry.patternType} mode`);
      assert.equal(entry.effectClassification, "pure", `${target} ${entry.patternType} effectClassification`);
    }
    const declared = registry.executionPatterns.map((entry) => entry.patternType).sort();
    assert.deepEqual(declared, [...PATTERN_TYPES], `${target} pattern coverage`);
    assert.equal(new Set(declared).size, declared.length, `${target} duplicate patternType`);
  });

  test(`${target} execution-pattern provider modules and exports resolve on disk`, async (t) => {
    const registry = loadRegistry(target);
    const unresolved = [];
    for (const entry of registry.executionPatterns) {
      const reason = await unresolvedReason(target, registry, entry);
      if (reason !== undefined) unresolved.push({ entry, reason });
    }
    const pendingExport = PENDING_DECOMPOSITION_EXPORTS[target];
    const pending = unresolved.filter(({ entry }) =>
      entry.patternType === "decomposition" && entry.providerExport === pendingExport);
    const unexpected = unresolved.filter((item) => !pending.includes(item));
    assert.deepEqual(unexpected.map(({ entry, reason }) => `${entry.providerExport}: ${reason}`), []);
    for (const { entry, reason } of pending) {
      t.diagnostic(`${target} '${entry.patternType}' resolver is declared but not implemented: ${entry.providerExport} (${reason})`);
    }
  });
}
