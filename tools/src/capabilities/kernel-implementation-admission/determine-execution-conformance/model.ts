import type { SourceFact } from "../../../model/semantic-model.js"; import type { SchemaAdmissionResult } from "../../../ports/conformance/schema-admission.js";
import { isNonEmptyString, isRecord, isSchemaAdmissionResult, isSourceFact, isStringArray } from "../../../conformance/model/runtime-contracts.js";
export interface ExecutionConformanceInput { readonly language: string; readonly manifestPath: string; readonly manifest: SourceFact<Record<string, unknown>> | null; readonly manifestValidation: SourceFact<SchemaAdmissionResult> | null; readonly canonicalStepIds: SourceFact<readonly string[]> }
export interface ExecutionStepDisposition { readonly stepId: string; readonly status: "PASS" | "MISSING" }
export interface ExecutionConformanceEvidence { readonly language: string; readonly manifestPath: string; readonly manifestFound: boolean; readonly manifestValid?: boolean; readonly steps: readonly ExecutionStepDisposition[]; readonly conforming: boolean }
function isStepDisposition(value: unknown): value is ExecutionStepDisposition {
  return isRecord(value) && isNonEmptyString(value["stepId"]) &&
    (value["status"] === "PASS" || value["status"] === "MISSING");
}

export const isExecutionConformanceInput = (value: unknown): value is ExecutionConformanceInput =>
  isRecord(value) &&
  isNonEmptyString(value["language"]) &&
  isNonEmptyString(value["manifestPath"]) &&
  (value["manifest"] === null || isSourceFact(value["manifest"], isRecord)) &&
  (value["manifestValidation"] === null || isSourceFact(value["manifestValidation"], isSchemaAdmissionResult)) &&
  isSourceFact(value["canonicalStepIds"], isStringArray);

export const isExecutionConformanceEvidence = (value: unknown): value is ExecutionConformanceEvidence =>
  isRecord(value) &&
  isNonEmptyString(value["language"]) &&
  isNonEmptyString(value["manifestPath"]) &&
  typeof value["manifestFound"] === "boolean" &&
  (value["manifestValid"] === undefined || typeof value["manifestValid"] === "boolean") &&
  Array.isArray(value["steps"]) && value["steps"].every(isStepDisposition) &&
  typeof value["conforming"] === "boolean";
