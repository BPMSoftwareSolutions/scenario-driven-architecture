"use strict";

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
