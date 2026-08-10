import type { SourceFact } from "../../../model/semantic-model.js";
import type { SchemaAdmissionResult } from "../../../ports/conformance/schema-admission.js";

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
  if (!value || typeof value !== "object") return false;
  const input = value as Partial<GovernedPlacementInput>;
  return typeof input.corpusExecutionDirectory === "string" &&
    typeof input.expectationsExecutionDirectory === "string" &&
    Array.isArray(input.fixtures) && Array.isArray(input.expectations) &&
    Array.isArray(input.languageConformanceClaims) && Array.isArray(input.sharedConformanceDocuments);
}

export function isGovernedPlacementEvidence(value: unknown): value is GovernedPlacementEvidence {
  if (!value || typeof value !== "object") return false;
  const evidence = value as Partial<GovernedPlacementEvidence>;
  return typeof evidence.conforming === "boolean" && Array.isArray(evidence.violations);
}
