"use strict";

const { createHash } = require("node:crypto");
const { spawnSync } = require("node:child_process");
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

test("canonical execution IR owns order and failure semantics", async () => {
  const { generateExecutionVector } = await dist("interfaces", "execution-vector-projection", "generate-execution-vector.js");
  const canonical = generateExecutionVector(REPO_ROOT, "node").canonical;
  assert.deepStrictEqual(canonical.steps.map(({ stepId, kind, onFailureDisposition }) => ({ stepId, kind, onFailureDisposition })), [
    { stepId: "admit-input", kind: "admission", onFailureDisposition: "rejected" },
    { stepId: "resolve-event-authority", kind: "unprotected", onFailureDisposition: undefined },
    { stepId: "execute-event-authority", kind: "execution", onFailureDisposition: "failed" },
    { stepId: "admit-outcome", kind: "admission", onFailureDisposition: "rejected" },
    { stepId: "resolve-disposition", kind: "unprotected", onFailureDisposition: undefined }
  ]);
  assert.equal(Object.hasOwn(canonical, "target"), false);
});

test("every target has a deterministic execution projection plan with source lineage", async () => {
  const { generateExecutionVector } = await dist("interfaces", "execution-vector-projection", "generate-execution-vector.js");
  const { projectionTargets } = await dist("projection", "proof", "projection-observation.js");
  for (const target of projectionTargets) {
    const first = generateExecutionVector(REPO_ROOT, target);
    const second = generateExecutionVector(REPO_ROOT, target);
    assert.deepStrictEqual(first.plan, second.plan, `${target} execution plan drifted`);
    assert.ok(first.plan.files.length > 0);
    assert.ok(first.plan.files.every((file) => file.sourcePointers.length === 5 && file.digest.startsWith("sha256:")));
  }
});

test("target projection data is digest-bound JSON rather than embedded provider policy", () => {
  const targetRoot = path.join(REPO_ROOT, "languages", "cpp");
  const registration = JSON.parse(fs.readFileSync(path.join(targetRoot, "projection", "language-target-registration.json"), "utf8"));
  const profile = JSON.parse(fs.readFileSync(path.join(targetRoot, "projection", "scenario-kernel-cpp.projection.json"), "utf8"));
  const authorityPath = path.join(targetRoot, profile.executionMechanics.providerAuthorityRef);
  const authorityText = fs.readFileSync(authorityPath, "utf8").replace(/\r\n?/g, "\n");
  const authority = JSON.parse(authorityText);
  const provider = fs.readFileSync(path.join(REPO_ROOT, registration.providers.executionRenderer.implementationRef), "utf8");

  assert.equal(`sha256:${createHash("sha256").update(authorityText).digest("hex")}`, profile.executionMechanics.providerAuthorityDigest);
  assert.equal(authority.target, profile.language);
  assert.ok(authority.execution.files.length > 0);
  for (const { stepId } of authority.execution.admittedSteps) {
    assert.equal(provider.includes(JSON.stringify(stepId)), false, `provider embeds admitted step '${stepId}'`);
  }
  assert.equal(provider.includes(JSON.stringify(authority.target)), false, "provider embeds the target identity");
});

test("target projection authority admission is stable across checkout line endings", () => {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sda-projection-authority-eol-"));
  const authority = {
    authorityType: "target-projection-provider-authority.v1",
    target: "synthetic",
    execution: { admittedSteps: [], files: [] }
  };
  const canonicalAuthority = `${JSON.stringify(authority, null, 2)}\n`;
  const authorityPath = path.join(temporaryRoot, "languages", "synthetic", "projection", "provider-authority.json");
  fs.mkdirSync(path.dirname(authorityPath), { recursive: true });
  fs.writeFileSync(authorityPath, canonicalAuthority.replaceAll("\n", "\r\n"), "utf8");
  const input = {
    graph: { target: "synthetic", steps: [] },
    profile: {
      language: "synthetic",
      executionMechanics: {
        providerAuthorityRef: "projection/provider-authority.json",
        providerAuthorityDigest: `sha256:${createHash("sha256").update(canonicalAuthority).digest("hex")}`,
        kernelOutputDirectory: "generated"
      }
    }
  };
  const providerPath = path.join(REPO_ROOT, "tools", "providers", "target-projection-provider.mjs");
  const child = spawnSync(process.execPath, [providerPath, "render-execution"], {
    cwd: temporaryRoot,
    input: JSON.stringify(input),
    encoding: "utf8"
  });
  try {
    assert.equal(child.status, 0, child.stderr);
    assert.deepStrictEqual(JSON.parse(child.stdout), {
      planType: "projection-plan.v1",
      target: "synthetic",
      outputDirectory: "generated",
      files: []
    });
  } finally {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

test("recorded execution observations are contract-valid and all observable targets preserve behavior", async () => {
  const { evaluateExecutionProjection } = await dist("interfaces", "projection", "evaluate-observation.js");
  const { projectionTargets } = await dist("projection", "proof", "projection-observation.js");
  for (const target of projectionTargets) {
    const evaluation = evaluateExecutionProjection(REPO_ROOT, target);
    assert.equal(evaluation.observed, true);
    const checked = validate(evaluation.result, "scenario-kernel-execution-vector-projection-conformance.schema.json");
    assert.ok(checked.valid, `${target}: ${JSON.stringify(checked.errors)}`);
    if (evaluation.result.disposition === "NOT_OBSERVABLE") continue;
    assert.equal(evaluation.conforming, true, `${target}: ${JSON.stringify(evaluation.result)}`);
    assert.ok(evaluation.result.behavioralValidation.totalFixtures > 0);
  }
});

test("execution-vector projection closes all four authority scenarios through the capability host", async () => {
  const { runExecutionVectorProjection } = await dist("interfaces", "execution-vector-projection", "run.js");
  const result = await runExecutionVectorProjection({ repositoryRoot: REPO_ROOT, target: "node", executionId: "execution-capability-test" });
  assert.equal(result.canonical.obligationDisposition.kind, "SATISFIED");
  assert.equal(result.targetGraph.obligationDisposition.kind, "SATISFIED");
  assert.equal(result.reproduction.obligationDisposition.kind, "SATISFIED");
  assert.equal(result.proof.obligationDisposition.kind, "SATISFIED");
});
