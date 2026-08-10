import type { SourceFact } from "../../../model/semantic-model.js";
import type { SchemaAdmissionResult } from "../../../ports/conformance/schema-admission.js";
import { isNonEmptyString, isRecord, isSchemaAdmissionResult, isSourceFact } from "../../../conformance/model/runtime-contracts.js";

export interface GovernedDocumentFact {
  readonly fact: SourceFact<Record<string, unknown>>;
  readonly validation?: SourceFact<SchemaAdmissionResult>;
}

export interface GovernedPlacementInput {
  readonly corpusExecutionDirectory: string;
  readonly expectationsExecutionDirectory: string;
  readonly fixtures: readonly GovernedDocumentFact[];
  readonly expectations: readonly GovernedDocumentFact[];
  readonly languageConformanceClaims: readonly GovernedDocumentFact[];
  readonly sharedConformanceDocuments: readonly GovernedDocumentFact[];
}

export interface GovernedPlacementViolation {
  readonly rule: "K006A" | "K006B" | "K006C" | "K006D" | "K006E";
  readonly file: string;
  readonly reason: string;
}

export interface GovernedPlacementEvidence {
  readonly violations: readonly GovernedPlacementViolation[];
  readonly conforming: boolean;
}

export function isGovernedPlacementInput(value: unknown): value is GovernedPlacementInput {
  if (!isRecord(value)) return false;
  const isDocument = (document: unknown): boolean => isRecord(document) &&
    isSourceFact(document["fact"], isRecord) &&
    (document["validation"] === undefined || isSourceFact(document["validation"], isSchemaAdmissionResult));
  return isNonEmptyString(value["corpusExecutionDirectory"]) &&
    isNonEmptyString(value["expectationsExecutionDirectory"]) &&
    ["fixtures", "expectations", "languageConformanceClaims", "sharedConformanceDocuments"]
      .every((field) => Array.isArray(value[field]) && value[field].every(isDocument));
}

export function isGovernedPlacementEvidence(value: unknown): value is GovernedPlacementEvidence {
  return isRecord(value) && typeof value["conforming"] === "boolean" &&
    Array.isArray(value["violations"]) && value["violations"].every((violation) =>
      isRecord(violation) && ["K006A", "K006B", "K006C", "K006D", "K006E"].includes(String(violation["rule"])) &&
      isNonEmptyString(violation["file"]) && isNonEmptyString(violation["reason"]));
}
