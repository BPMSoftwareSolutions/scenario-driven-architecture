"use strict";

const path = require("node:path");
const { pathToFileURL } = require("node:url");
const test = require("node:test");
const assert = require("node:assert/strict");
const { REPO_ROOT } = require("../conformance/discovers-language-bindings");
const { evaluateWorkspacePlacement } = require("../conformance/evaluates-workspace-placement");

const DIST_ROOT = path.join(REPO_ROOT, "artifacts", "tools", "dist");

function importDist(...segments) {
  return import(pathToFileURL(path.join(DIST_ROOT, ...segments)).href);
}

async function modules() {
  const [run, provider, obligation] = await Promise.all([
    importDist("interfaces", "workspace-placement-verification", "run.js"),
    importDist("capabilities", "workspace-governance", "verify-governed-placement", "provider.js"),
    importDist("capabilities", "workspace-governance", "verify-governed-placement", "obligation.js")
  ]);
  return { ...run, ...provider, ...obligation };
}

function fact(sourceRef, value) {
  return { sourceRef, digest: `sha256:${"0".repeat(64)}`, observedAt: "2026-08-10T00:00:00.000Z", value };
}

function document(sourceRef, value, valid = true) {
  return {
    fact: fact(sourceRef, value),
    validation: fact(`${sourceRef}#/validation`, {
      valid,
      errors: valid ? [] : [{ instancePath: "/fixtureId", message: "must be string" }]
    })
  };
}

test("TypeScript governed-placement evidence remains exactly compatible with the legacy evaluator", async () => {
  const { runWorkspacePlacementVerification } = await modules();
  const legacy = evaluateWorkspacePlacement();
  const result = await runWorkspacePlacementVerification({
    repositoryRoot: REPO_ROOT,
    executionId: "parity-governed-placement"
  });
  assert.deepEqual(result.closure.evidence, legacy);
  assert.equal(result.closure.obligationDisposition.kind, "SATISFIED");
  assert.equal(result.closure.experienceDisposition, "REALIZED");
  assert.deepEqual(result.observations.map((item) => item.stepId), [
    "admit-input",
    "resolve-event-authority",
    "execute-event-authority",
    "admit-outcome",
    "resolve-disposition"
  ]);
});

test("governed-placement evidence exposes validation, pairing, and boundary findings", async () => {
  const { GovernedPlacementProvider, GovernedPlacementObligation } = await modules();
  const provider = new GovernedPlacementProvider();
  const evidence = await provider.execute({
    corpusExecutionDirectory: "/workspace/conformance/corpus/execution",
    expectationsExecutionDirectory: "/workspace/conformance/expectations/execution",
    fixtures: [
      document("/workspace/conformance/corpus/execution/invalid.json", {}, false),
      document("/workspace/conformance/corpus/execution/unpaired.json", { fixtureId: "fixture-a", expectationId: "missing" })
    ],
    expectations: [
      document("/workspace/conformance/expectations/execution/orphan.json", { expectationId: "expectation-b", fixtureId: "fixture-b" })
    ],
    languageConformanceClaims: [
      { fact: fact("/workspace/languages/node/conformance/node.json", { conformanceType: "wrong" }) }
    ],
    sharedConformanceDocuments: [
      { fact: fact("/workspace/conformance/misplaced.json", { conformanceType: "scenario-kernel-implementation-conformance.v1" }) }
    ]
  });
  assert.deepEqual([...new Set(evidence.violations.map((finding) => finding.rule))].sort(), [
    "K006A", "K006C", "K006D", "K006E"
  ]);
  assert.equal(new GovernedPlacementObligation().evaluate(evidence).kind, "NOT_SATISFIED");
});
