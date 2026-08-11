#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AjvSchemaAdmission } from "../../adapters/contracts/ajv-schema-admission.cjs";
import { ConsumerAssuranceService } from "../../consumer-projection/application/consumer-assurance-service.js";
import { loadUiParityWorkspace } from "../../ui-parity/proof/canonical-ui-authority.js";
import type { UiObjectModel, UiPresentationTestimony, UiStructuralTestimony, UiTestimony, UiWiringConformance } from "../../ui-parity/model/ui-parity.js";

function repositoryRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
}

function read<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
}

function validate(admission: AjvSchemaAdmission, value: unknown, schema: string): void {
  const result = admission.validate(value, schema);
  if (!result.valid) throw new Error(`${schema}: ${result.errors.map((error) => `${error.instancePath} ${error.message}`).join("; ")}`);
}

export async function evaluateUiParity(workspaceRoot: string) {
  const root = path.resolve(workspaceRoot);
  const documents = loadUiParityWorkspace(root);
  const evidenceRoot = path.join(root, "projected", "ui-parity");
  const wpfTestimony = read<UiTestimony>(path.join(evidenceRoot, "wpf-testimony.json"));
  const reactTestimony = read<UiTestimony>(path.join(evidenceRoot, "react-testimony.json"));
  const wpfPresentation = read<UiPresentationTestimony>(path.join(evidenceRoot, "wpf-presentation-testimony.json"));
  const reactPresentation = read<UiPresentationTestimony>(path.join(evidenceRoot, "react-presentation-testimony.json"));
  const wpfWiring = read<UiWiringConformance>(path.join(evidenceRoot, "wpf-wiring.json"));
  const reactWiring = read<UiWiringConformance>(path.join(evidenceRoot, "react-wiring.json"));
  const objectModel = read<UiObjectModel>(path.join(evidenceRoot, "object-model.json"));
  const wpfStructure = read<UiStructuralTestimony>(path.join(evidenceRoot, "wpf-structural-testimony.json"));
  const reactStructure = read<UiStructuralTestimony>(path.join(evidenceRoot, "react-structural-testimony.json"));
  const admission = new AjvSchemaAdmission(path.join(repositoryRoot(), "kernel", "schemas"));
  validate(admission, documents.identity, "consumer-ui-authority-identity.schema.json");
  validate(admission, documents.vectors, "consumer-ui-vector.schema.json");
  validate(admission, wpfTestimony, "consumer-ui-testimony.schema.json");
  validate(admission, reactTestimony, "consumer-ui-testimony.schema.json");
  validate(admission, wpfPresentation, "consumer-ui-presentation-testimony.schema.json");
  validate(admission, reactPresentation, "consumer-ui-presentation-testimony.schema.json");
  validate(admission, wpfWiring, "consumer-ui-wiring-conformance.schema.json");
  validate(admission, reactWiring, "consumer-ui-wiring-conformance.schema.json");
  validate(admission, objectModel, "consumer-ui-object-model.schema.json");
  validate(admission, wpfStructure, "consumer-ui-structural-testimony.schema.json");
  validate(admission, reactStructure, "consumer-ui-structural-testimony.schema.json");
  const assurance = await new ConsumerAssuranceService(repositoryRoot()).proveCrossApplyUiParity(root, {
    identity: documents.identity,
    objectModel,
    vectors: documents.vectors,
    coverage: documents.coverage,
    wpfTestimony,
    reactTestimony,
    wpfPresentation,
    reactPresentation,
    wpfWiring,
    reactWiring,
    wpfStructure,
    reactStructure
  });
  const evidence = assurance.closure.evidence;
  if (!evidence || assurance.closure.obligationDisposition.kind !== "SATISFIED") {
    throw new Error(`Cross-apply UI parity did not close: kernel=${assurance.closure.kernelDisposition} obligation=${assurance.closure.obligationDisposition.kind}`);
  }
  validate(admission, evidence, "consumer-ui-parity-evidence.schema.json");
  return evidence;
}

async function main(): Promise<void> {
  const workspace = process.argv[2];
  if (!workspace) throw new Error("Usage: evaluate-ui-parity <consumer-workspace>");
  const evidence = await evaluateUiParity(path.resolve(workspace));
  process.stdout.write(`${JSON.stringify({
    crossApplyDisposition: evidence.crossApplyDisposition,
    experienceParity: evidence.experienceParity,
    gates: Object.fromEntries(Object.entries(evidence.gates).map(([id, value]) => [id, value.disposition]))
  })}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
