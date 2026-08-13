"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const { AjvSchemaAdmission } = require("../../artifacts/tools/dist/adapters/contracts/ajv-schema-admission.cjs");

const REPO_ROOT = path.resolve(__dirname, "../..");
const schemaAdmission = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel", "schemas"));
const validate = (instance, schemaFilename) => schemaAdmission.validate(instance, schemaFilename);
const dist = (...parts) => import(pathToFileURL(path.join(REPO_ROOT, "artifacts", "tools", "dist", ...parts)).href);

function admitTemporaryTarget(repositoryRoot, target) {
  const ecosystem = target === "node" ? "typescript" : target;
  const projectionRoot = path.join(repositoryRoot, "languages", ecosystem, "projection");
  fs.mkdirSync(projectionRoot, { recursive: true });
  const provider = {
    providerId: `${target}-temporary-provider.v1`,
    transport: "builtin",
    implementationRef: "temporary-provider.mjs",
    implementationDigest: `sha256:${"0".repeat(64)}`
  };
  fs.writeFileSync(path.join(projectionRoot, "language-target-registration.json"), JSON.stringify({
    registrationType: "language-target-registration.v1",
    targetId: target,
    displayName: target,
    status: "DECLARED",
    bindingRef: "binding/temporary.json",
    projectionProfileRef: "projection/temporary.json",
    toolchainProfileRef: "projection/temporary-toolchain.json",
    admittedStructuralSource: { directory: "generated", extensions: [".temporary"] },
    promotion: { structuralOutputDirectory: "generated", preserveExistingStructuralFiles: false, managedExtensions: [".temporary"] },
    providers: { structuralRenderer: provider, executionRenderer: provider, shapeObserver: provider },
    supportedContracts: { structuralProjection: "scenario-kernel-language-projection.v1" }
  }));
  return path.join(repositoryRoot, "languages", ecosystem);
}

test("every target has an isolated, deterministic structural plan", async () => {
  const { generateStructuralModel } = await dist("interfaces", "structural-model-projection", "generate-structural-model.js");
  const { validateOutputIsolation } = await dist("projection", "proof", "output-isolation.js");
  const { projectionTargets } = await dist("projection", "proof", "projection-observation.js");
  for (const target of projectionTargets) {
    const first = generateStructuralModel(REPO_ROOT, target);
    const second = generateStructuralModel(REPO_ROOT, target);
    assert.deepStrictEqual(first.plan, second.plan, `${target} plan drifted across identical inputs`);
    assert.deepStrictEqual(validateOutputIsolation(first.profile), [], `${target} output directories overlap`);
    assert.ok(first.plan.files.every((file) => file.digest.startsWith("sha256:")));
  }
});

test("canonical type IR is target-neutral and rejects unresolved references before publication", async () => {
  const { generateStructuralModel } = await dist("interfaces", "structural-model-projection", "generate-structural-model.js");
  const { JsonSchemaTypeGraphBuilder } = await dist("projection", "ir", "json-schema-type-graph-builder.js");
  const canonical = generateStructuralModel(REPO_ROOT, "node").canonical;
  assert.equal(Object.hasOwn(canonical, "target"), false);
  assert.equal(JSON.stringify(canonical).includes('"language":"node"'), false);
  assert.throws(() => new JsonSchemaTypeGraphBuilder(() => { throw new Error("unresolved reference"); }).build(["missing.schema.json"]), /unresolved reference/);
});

test("target discovery is registration-driven and admits a synthetic target without shared dispatch edits", async () => {
  const { NodeLanguageTargetRegistry } = await dist("adapters", "projection", "node-language-target-registry.js");
  const registered = new NodeLanguageTargetRegistry(REPO_ROOT).targets();
  assert.ok(registered.includes("cpp"));
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sda-language-target-registry-"));
  const projectionRoot = path.join(temporaryRoot, "languages", "synthetic", "projection");
  fs.mkdirSync(projectionRoot, { recursive: true });
  const provider = {
    providerId: "synthetic-provider.v1",
    transport: "process-json-v1",
    implementationRef: "languages/synthetic/provider.mjs",
    implementationDigest: `sha256:${"0".repeat(64)}`
  };
  fs.writeFileSync(path.join(projectionRoot, "language-target-registration.json"), `${JSON.stringify({
    registrationType: "language-target-registration.v1",
    targetId: "synthetic",
    displayName: "Synthetic",
    status: "DECLARED",
    bindingRef: "binding/synthetic.json",
    projectionProfileRef: "projection/synthetic.json",
    toolchainProfileRef: "projection/toolchain.json",
    admittedStructuralSource: { directory: "generated", extensions: [".synthetic"] },
    promotion: { structuralOutputDirectory: "generated", preserveExistingStructuralFiles: false, managedExtensions: [".synthetic"] },
    providers: { structuralRenderer: provider, executionRenderer: provider, shapeObserver: provider },
    supportedContracts: { structuralProjection: "scenario-kernel-language-projection.v1" }
  }, null, 2)}\n`, "utf8");
  assert.deepEqual(new NodeLanguageTargetRegistry(temporaryRoot).targets(), ["synthetic"]);
  fs.rmSync(temporaryRoot, { recursive: true, force: true });
});

test("transaction rollback preserves admitted bytes after an injected publication failure", async () => {
  const { TransactionalProjectionMaterializer } = await dist("adapters", "projection", "transactional-projection-materializer.js");
  const { sha256 } = await dist("primitives", "sha256.js");
  const { projectionTargets } = await dist("projection", "proof", "projection-observation.js");
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sda-projection-transaction-"));
  for (const target of projectionTargets) {
    const targetRoot = admitTemporaryTarget(temporaryRoot, target);
    const destination = path.join(targetRoot, "generated");
    fs.mkdirSync(destination, { recursive: true });
    fs.writeFileSync(path.join(destination, "admitted.txt"), `${target} admitted bytes\n`, "utf8");
    const content = `${target} candidate bytes\n`;
    const transaction = new TransactionalProjectionMaterializer(temporaryRoot).stage({
      planType: "projection-plan.v1",
      target,
      outputDirectory: "generated",
      files: [{ relativePath: "candidate.txt", content, digest: sha256(content), sourcePointers: ["fixture#/candidate"] }]
    });
    transaction.activate();
    transaction.rollback();
    assert.equal(fs.readFileSync(path.join(destination, "admitted.txt"), "utf8"), `${target} admitted bytes\n`);
    assert.deepStrictEqual(fs.readdirSync(path.dirname(destination)).filter((name) => name.includes("sda-stage") || name.includes("sda-backup")), []);
  }
  fs.rmSync(temporaryRoot, { recursive: true, force: true });
});

test("promotion staging preserves project files while replacing only managed source files", async () => {
  const { TransactionalProjectionMaterializer } = await dist("adapters", "projection", "transactional-projection-materializer.js");
  const { sha256 } = await dist("primitives", "sha256.js");
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sda-projection-promotion-"));
  const destination = path.join(admitTemporaryTarget(temporaryRoot, "csharp"), "contracts");
  fs.mkdirSync(destination, { recursive: true });
  fs.writeFileSync(path.join(destination, "Project.csproj"), "project bytes\n", "utf8");
  fs.writeFileSync(path.join(destination, "Old.cs"), "old source\n", "utf8");
  const content = "new source\n";
  const transaction = new TransactionalProjectionMaterializer(temporaryRoot).stage({
    planType: "projection-plan.v1", target: "csharp", outputDirectory: "contracts",
    files: [{ relativePath: "New.cs", content, digest: sha256(content), sourcePointers: ["fixture#/new"] }]
  }, { preserveExistingFiles: true, managedFileExtensions: [".cs"] });
  assert.equal(fs.readFileSync(path.join(transaction.stagingDirectory, "Project.csproj"), "utf8"), "project bytes\n");
  assert.equal(fs.existsSync(path.join(transaction.stagingDirectory, "Old.cs")), false);
  assert.equal(fs.readFileSync(path.join(transaction.stagingDirectory, "New.cs"), "utf8"), content);
  transaction.rollback();
  assert.equal(fs.readFileSync(path.join(destination, "Old.cs"), "utf8"), "old source\n");
  fs.rmSync(temporaryRoot, { recursive: true, force: true });
});

test("projection staging replaces only manifest-owned files in a shared generated directory", async () => {
  const { TransactionalProjectionMaterializer } = await dist("adapters", "projection", "transactional-projection-materializer.js");
  const { sha256 } = await dist("primitives", "sha256.js");
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sda-projection-shared-output-"));
  const destination = path.join(admitTemporaryTarget(temporaryRoot, "csharp"), "generated");
  fs.mkdirSync(destination, { recursive: true });
  fs.writeFileSync(path.join(destination, "Old.cs"), "old kernel projection\n", "utf8");
  fs.writeFileSync(path.join(destination, "Ui.Generated.cs"), "separately governed projection\n", "utf8");
  fs.writeFileSync(path.join(destination, ".sda-projection-manifest.json"), `${JSON.stringify({
    manifestType: "sda-projection-manifest.v1",
    target: "csharp",
    outputDirectory: "generated",
    files: [{ relativePath: "Old.cs", digest: sha256("old kernel projection\n"), sourcePointers: ["fixture#/old"] }]
  }, null, 2)}\n`, "utf8");
  const content = "new kernel projection\n";
  const transaction = new TransactionalProjectionMaterializer(temporaryRoot).stage({
    planType: "projection-plan.v1", target: "csharp", outputDirectory: "generated",
    files: [{ relativePath: "New.cs", content, digest: sha256(content), sourcePointers: ["fixture#/new"] }]
  }, { preserveExistingFiles: true, managedFileExtensions: [".cs"] });
  assert.equal(fs.existsSync(path.join(transaction.stagingDirectory, "Old.cs")), false);
  assert.equal(fs.readFileSync(path.join(transaction.stagingDirectory, "Ui.Generated.cs"), "utf8"), "separately governed projection\n");
  assert.equal(fs.readFileSync(path.join(transaction.stagingDirectory, "New.cs"), "utf8"), content);
  transaction.rollback();
  fs.rmSync(temporaryRoot, { recursive: true, force: true });
});

test("recorded structural observations are contract-valid and all observable targets conform", async () => {
  const { evaluateStructuralProjection } = await dist("interfaces", "projection", "evaluate-observation.js");
  const { projectionTargets } = await dist("projection", "proof", "projection-observation.js");
  for (const target of projectionTargets) {
    const evaluation = evaluateStructuralProjection(REPO_ROOT, target);
    assert.equal(evaluation.observed, true);
    const checked = validate(evaluation.result, "scenario-kernel-projection-conformance.schema.json");
    assert.ok(checked.valid, `${target}: ${JSON.stringify(checked.errors)}`);
    if (evaluation.result.disposition === "NOT_OBSERVABLE") continue;
    assert.equal(evaluation.conforming, true, `${target}: ${JSON.stringify(evaluation.result)}`);
  }
});

test("projection capability and renderer modules contain no direct I/O boundary", () => {
  const roots = [path.join(REPO_ROOT, "tools", "src", "capabilities", "structural-model-projection"), path.join(REPO_ROOT, "tools", "src", "projection")];
  for (const root of roots) {
    const stack = [root];
    while (stack.length) {
      const current = stack.pop();
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const resolved = path.join(current, entry.name);
        if (entry.isDirectory()) stack.push(resolved);
        else if (entry.name.endsWith(".ts")) assert.doesNotMatch(fs.readFileSync(resolved, "utf8"), /from ["']node:(?:fs|path|child_process)["']/);
      }
    }
  }
});

test("the superseded projection tree and forwarding commands cannot return", () => {
  assert.equal(fs.existsSync(path.join(REPO_ROOT, "tools", "projection")), false);
  assert.doesNotMatch(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"), /node tools\/projection\//);
});
