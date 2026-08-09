#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const { evaluateObligations } = require("./evaluates-language-obligations");
const { evaluateAdmission } = require("./evaluates-admission");
const { evaluateWorkspacePlacement } = require("./evaluates-workspace-placement");
const { evaluateSpecificationConformance } = require("./evaluates-specification-conformance");
const { evaluateCrossLanguageConformance } = require("./evaluates-cross-language-conformance");
const { REPO_ROOT } = require("./discovers-language-bindings");
const {
  computeAdmissionInputDigest,
  admissionArtifactIsCurrent
} = require("./computes-admission-input-digest");

const ARTIFACTS_DIR = path.join(REPO_ROOT, "artifacts", "conformance");

function pad(label, width) {
  return label + " ".repeat(Math.max(1, width - label.length));
}

function reportDeclared(obligation) {
  console.log(`\n${obligation.binding.implementationId}\n`);
  console.log(`Status: DECLARED — no conformance obligation yet\n`);
}

function reportActive(obligation) {
  const admission = evaluateAdmission(obligation);

  console.log(`\nSCENARIO KERNEL — ${obligation.language.toUpperCase()}\n`);

  const groups = new Map();
  for (const o of admission.obligations) {
    if (!groups.has(o.group)) groups.set(o.group, []);
    groups.get(o.group).push(o);
  }
  for (const [groupName, items] of groups) {
    console.log(groupName);
    for (const item of items) {
      console.log(`  ${pad(item.label, 28)}${item.disposition}`);
    }
    console.log("");
  }

  console.log(`Semantic Objects`);
  console.log(`-`.repeat(32));
  for (const o of admission.details.shape.objects) {
    console.log(`${pad(o.objectId, 24)}${o.status}`);
  }

  console.log(`\nExecution Vector`);
  console.log(`-`.repeat(32));
  for (const s of admission.details.execution.steps) {
    console.log(`${pad(s.stepId, 24)}${s.status}`);
  }

  console.log(`\nADMISSION\n  ${admission.admissionDisposition}\n`);
  if (admission.blockingObligations.length > 0) {
    console.log(`Blocking proof obligations:`);
    for (const id of admission.blockingObligations) console.log(`  - ${id}`);
  }
  if (admission.notReadyObligations.length > 0) {
    console.log(`Not yet checkable:`);
    for (const id of admission.notReadyObligations) console.log(`  - ${id}`);
  }

  // Reporting only — see evaluates-admission.js's own comment on why this
  // never affects admissionDisposition above.
  console.log(`\nImplementation Origin\n  ${admission.implementationOrigin.origin}`);

  const artifact = {
    conformanceType: "scenario-kernel-admission-result.v1",
    implementationId: admission.implementationId,
    language: admission.language,
    generatedAt: new Date().toISOString(),
    proofInputDigest: computeAdmissionInputDigest(obligation),
    evaluationDisposition: admission.evaluationDisposition,
    admissionDisposition: admission.admissionDisposition,
    implementationOrigin: admission.implementationOrigin,
    obligations: admission.obligations,
    blockingObligations: admission.blockingObligations,
    notReadyObligations: admission.notReadyObligations,
    details: admission.details
  };

  return { artifact, admission };
}

function reportCrossLanguage(admissions) {
  if (admissions.length < 2) return null;

  const crossLanguage = evaluateCrossLanguageConformance(admissions);

  console.log(`\nCROSS-LANGUAGE KERNEL CONFORMANCE\n`);
  console.log(`(derived reporting only — each language is still independently admitted above)\n`);

  const header = "Fixture".padEnd(28) + crossLanguage.languages.map((l) => pad(l, 12)).join("");
  console.log(header);
  console.log("-".repeat(header.length));
  for (const row of crossLanguage.rows) {
    const cells = crossLanguage.languages.map((l) => pad(row.perLanguage[l], 12)).join("");
    console.log(pad(row.label, 28) + cells);
  }
  console.log(`\nBehavioral equivalence: ${crossLanguage.equivalentCount} / ${crossLanguage.totalFixtures}`);

  return crossLanguage;
}

function main() {
  fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });

  const requestedLanguages = new Set(process.argv.slice(2));
  const targeted = requestedLanguages.size > 0;

  if (!targeted) {
    const workspacePlacement = evaluateWorkspacePlacement();
    const kernelSpecification = evaluateSpecificationConformance();
    fs.writeFileSync(
      path.join(ARTIFACTS_DIR, "workspace.conformance-result.json"),
      JSON.stringify(
        {
          conformanceType: "workspace-governance-result.v1",
          generatedAt: new Date().toISOString(),
          workspacePlacement,
          kernelSpecification
        },
        null,
        2
      ) + "\n",
      "utf8"
    );
  }

  const obligations = evaluateObligations().filter(
    (obligation) => !targeted || requestedLanguages.has(obligation.language)
  );
  const admissions = [];
  const admissionArtifacts = [];
  for (const obligation of obligations) {
    if (!obligation.isActiveObligation) {
      reportDeclared(obligation);
      continue;
    }

    const { artifact, admission } = reportActive(obligation);
    admissions.push(admission);
    admissionArtifacts.push(artifact);
    const outPath = path.join(ARTIFACTS_DIR, `${artifact.implementationId}.conformance-result.json`);
    fs.writeFileSync(outPath, JSON.stringify(artifact, null, 2) + "\n", "utf8");
    console.log(`\n(written to ${path.relative(REPO_ROOT, outPath)})`);
  }

  let coherentArtifacts = admissionArtifacts;
  if (targeted) {
    coherentArtifacts = [];
    for (const obligation of evaluateObligations().filter((candidate) => candidate.isActiveObligation)) {
      const artifactPath = path.join(
        ARTIFACTS_DIR,
        `${obligation.binding.implementationId}.conformance-result.json`
      );
      if (!fs.existsSync(artifactPath)) continue;
      const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8"));
      if (admissionArtifactIsCurrent(obligation, artifact)) coherentArtifacts.push(artifact);
    }
  }

  const activeLanguageCount = evaluateObligations().filter((candidate) => candidate.isActiveObligation).length;
  const coherent = coherentArtifacts.length === activeLanguageCount;
  const crossLanguage = coherent ? reportCrossLanguage(coherentArtifacts) : null;
  const crossLanguagePath = path.join(ARTIFACTS_DIR, "cross-language.conformance-result.json");
  if (crossLanguage) {
    fs.writeFileSync(
      crossLanguagePath,
      JSON.stringify(
        {
          conformanceType: "cross-language-conformance-result.v1",
          generatedAt: new Date().toISOString(),
          proofInputDigests: Object.fromEntries(coherentArtifacts.map((artifact) => [artifact.language, artifact.proofInputDigest])),
          ...crossLanguage
        },
        null,
        2
      ) + "\n",
      "utf8"
    );
    console.log(`\n(written to ${path.relative(REPO_ROOT, crossLanguagePath)})`);
  } else if (fs.existsSync(crossLanguagePath)) {
    fs.unlinkSync(crossLanguagePath);
    console.log(`\n(invalidated ${path.relative(REPO_ROOT, crossLanguagePath)}: admission artifacts are not a coherent current set)`);
  }
}

main();
