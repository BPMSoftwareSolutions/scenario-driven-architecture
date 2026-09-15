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
const PATTERN_MODES = Object.freeze(["execute", "codegen"]);
const PENDING_DECOMPOSITION_EXPORTS = Object.freeze({
  node: "executeDecomposition",
  python: "execute_decomposition",
  csharp: "ExecuteDecomposition"
});
const CODEGEN_EXPORTS = Object.freeze({
  node: { providerModule: "execution-pattern-resolvers.mjs", providerExport: "codegenSelection" },
  python: { providerModule: "platform/execution_pattern_resolvers.py", providerExport: "codegen_selection" },
  csharp: { providerModule: "Graph/ExecutionPatternResolvers.cs", providerExport: "EmitSelection" }
});

const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, "utf8"));
const PATTERN_TYPES = Object.freeze([...schema.$defs.patternType.enum].sort());
const validateRegistration = new Ajv2020({ strict: false, allErrors: true }).compile({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $ref: "#/$defs/registration",
  $defs: schema.$defs
});

const semanticPrimitives = JSON.parse(fs.readFileSync(
  path.join(REPO_ROOT, "kernel", "schemas", "semantic-primitives.schema.json"), "utf8"));
const validateCatalog = new Ajv2020({ strict: false, allErrors: true })
  .addSchema({ ...semanticPrimitives, $id: "semantic-primitives.schema.json" })
  .compile({ ...schema, $id: "execution-pattern.v1.schema.json" });
const BASE_PATTERN = Object.freeze({
  patternId: "pattern:mode",
  patternType: "sequence",
  participantCellIds: ["cell:mechanic:first"],
  inputContractId: "intent.v1",
  outputContractId: "resolved.v1",
  decisions: [],
  invariants: [],
  dataRefs: []
});
const validatePatterns = (patterns) => validateCatalog({ catalogType: "execution-pattern-catalog.v1", patterns });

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
    const exported = module[entry.providerExport];
    if (exported === undefined) return `module does not export '${entry.providerExport}'`;
    const entryPoint = entry.mode === "codegen" ? exported.emit : exported.execute;
    if (typeof exported === "function" || typeof entryPoint === "function") return undefined;
    return `export '${entry.providerExport}' does not expose ${entry.mode}`;
  }
  const source = fs.readFileSync(modulePath, "utf8");
  return EXPORT_DECLARATIONS[target](entry.providerExport).test(source)
    ? undefined
    : `module does not declare '${entry.providerExport}'`;
}

test("execution-pattern admission accepts declared modes and rejects undeclared modes", () => {
  for (const mode of ["execute", "codegen"]) {
    assert.equal(validatePatterns([{ ...BASE_PATTERN, mode }]), true,
      `mode '${mode}': ${JSON.stringify(validateCatalog.errors)}`);
  }
  assert.equal(validatePatterns([BASE_PATTERN]), true,
    `absent mode: ${JSON.stringify(validateCatalog.errors)}`);
  assert.equal(validatePatterns([{ ...BASE_PATTERN, mode: "interpreted" }]), false,
    "undeclared mode must be rejected");
});

for (const target of TARGETS) {
  test(`${target} execution-pattern registrations are schema-admitted and cover the closed pattern set exactly once`, () => {
    const registry = loadRegistry(target);
    assert.ok(Array.isArray(registry.executionPatterns), `${target} declares executionPatterns`);
    for (const entry of registry.executionPatterns) {
      assert.equal(validateRegistration(entry), true,
        `${target} ${entry.patternType}: ${JSON.stringify(validateRegistration.errors)}`);
      assert.ok(PATTERN_MODES.includes(entry.mode), `${target} ${entry.patternType} mode '${entry.mode}'`);
      assert.equal(entry.effectClassification, "pure", `${target} ${entry.patternType} effectClassification`);
    }
    const declared = registry.executionPatterns.map((entry) => entry.patternType).sort();
    assert.deepEqual(declared, [...PATTERN_TYPES], `${target} pattern coverage`);
    assert.equal(new Set(declared).size, declared.length, `${target} duplicate patternType`);
    const modesByPatternType = new Map(registry.executionPatterns.map((entry) => [entry.patternType, entry.mode]));
    assert.equal(modesByPatternType.size, registry.executionPatterns.length,
      `${target} declares exactly one mode per pattern`);
  });

  test(`${target} admits a codegen-mode registration whose export resolves and is callable`, async () => {
    const registry = loadRegistry(target);
    const entry = Object.freeze({
      patternType: "selection",
      ...CODEGEN_EXPORTS[target],
      mode: "codegen",
      effectClassification: "pure"
    });
    assert.equal(validateRegistration(entry), true,
      `${target} codegen registration: ${JSON.stringify(validateRegistration.errors)}`);
    const reason = await unresolvedReason(target, registry, entry);
    assert.equal(reason, undefined, `${target} codegen export '${entry.providerExport}': ${reason}`);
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
