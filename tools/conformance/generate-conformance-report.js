#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const { evaluateObligations } = require("./evaluates-language-obligations");
const { evaluateShapeConformance } = require("./evaluates-shape-conformance");
const { evaluateExecutionConformance } = require("./evaluates-execution-conformance");
const { evaluateAuthorityConformance } = require("./evaluates-authority-conformance");
const { evaluateSpecificationConformance } = require("./evaluates-specification-conformance");
const { evaluateWorkspacePlacement } = require("./evaluates-workspace-placement");
const { validate } = require("./validates-schema-instance");
const { REPO_ROOT } = require("./discovers-language-bindings");

const ARTIFACTS_DIR = path.join(REPO_ROOT, "artifacts", "conformance");

function pad(label, width) {
  return label + " ".repeat(Math.max(1, width - label.length));
}

function reportWorkspaceLevel() {
  const placement = evaluateWorkspacePlacement();
  const specification = evaluateSpecificationConformance();

  console.log(`\nWORKSPACE GOVERNANCE\n`);
  console.log(`${pad("Workspace Placement (K006C/D)", 32)}${placement.conforming ? "PASS" : "FAIL"}`);
  for (const v of placement.violations) {
    console.log(`  [${v.rule}] ${v.file}: ${v.reason}`);
  }
  console.log(`${pad("Kernel Specification Admission", 32)}${specification.valid ? "PASS" : "FAIL"}`);
  for (const e of specification.errors) {
    console.log(`  ${e}`);
  }

  return { placement, specification };
}

function reportDeclared(obligation) {
  console.log(`\n${obligation.binding.implementationId}\n`);
  console.log(`Status: DECLARED — no conformance obligation yet\n`);
}

function reportActive(obligation) {
  const { language, binding } = obligation;
  const { valid: bindingValid } = validate(binding, "language-binding.schema.json");

  const shape = evaluateShapeConformance(obligation);
  const execution = evaluateExecutionConformance(obligation);
  const authority = evaluateAuthorityConformance(obligation);

  const rows = [
    ["Binding Manifest", bindingValid ? "PASS" : "FAIL"],
    ["Schema Conformance", shape.manifestValid ? "PASS" : "FAIL"],
    ["Shape Conformance", shape.conforming ? "PASS" : "FAIL"],
    ["Execution Conformance", execution.conforming ? "PASS" : "FAIL"],
    ["Authority Conformance", authority.conforming ? "PASS" : "FAIL"]
  ];

  console.log(`\n${binding.implementationId}\n`);
  for (const [label, status] of rows) {
    console.log(`${pad(label, 24)}${status}`);
  }

  console.log(`\nSemantic Objects`);
  console.log(`-`.repeat(32));
  for (const o of shape.objects) {
    console.log(`${pad(o.objectId, 24)}${o.status}`);
  }

  console.log(`\nExecution Vector`);
  console.log(`-`.repeat(32));
  for (const s of execution.steps) {
    console.log(`${pad(s.stepId, 24)}${s.status}`);
  }

  const overall = rows.every(([, status]) => status === "PASS") ? "CONFORMING" : "NOT CONFORMING";
  console.log(`\nOverall:\n${overall}`);

  return {
    conformanceType: "scenario-kernel-implementation-conformance-result.v1",
    implementationId: binding.implementationId,
    language,
    generatedAt: new Date().toISOString(),
    checks: Object.fromEntries(rows.map(([label, status]) => [label, status])),
    semanticObjects: shape.objects,
    executionVector: execution.steps,
    dataAuthority: { assertionCount: authority.assertionCount, conforming: authority.conforming },
    overall
  };
}

function main() {
  fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });

  const { placement, specification } = reportWorkspaceLevel();
  fs.writeFileSync(
    path.join(ARTIFACTS_DIR, "workspace.conformance-result.json"),
    JSON.stringify(
      {
        conformanceType: "workspace-governance-result.v1",
        generatedAt: new Date().toISOString(),
        workspacePlacement: placement,
        kernelSpecification: specification
      },
      null,
      2
    ) + "\n",
    "utf8"
  );

  const obligations = evaluateObligations();
  for (const obligation of obligations) {
    if (!obligation.isActiveObligation) {
      reportDeclared(obligation);
      continue;
    }

    const result = reportActive(obligation);
    const outPath = path.join(ARTIFACTS_DIR, `${result.implementationId}.conformance-result.json`);
    fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + "\n", "utf8");
    console.log(`\n(written to ${path.relative(REPO_ROOT, outPath)})`);
  }
}

main();
