import type { SourceFact } from "../../../model/semantic-model.js";
import type { SchemaAdmissionResult } from "../../../ports/conformance/schema-admission.js";
import {
  isNonEmptyString,
  isRecord,
  isSchemaAdmissionResult,
  isSourceFact,
  isStringArray
} from "../../../conformance/model/runtime-contracts.js";
export interface ShapeConformanceInput { readonly language: string; readonly manifestPath: string; readonly manifest: SourceFact<Record<string, unknown>> | null; readonly manifestValidation: SourceFact<SchemaAdmissionResult> | null; readonly canonicalObjectIds: SourceFact<readonly string[]> }
export interface ShapeDisposition { readonly objectId: string; readonly status: "PASS" | "MISSING" }
export interface ShapeConformanceEvidence { readonly language: string; readonly manifestPath: string; readonly manifestFound: boolean; readonly manifestValid: boolean; readonly errors?: readonly string[]; readonly objects: readonly ShapeDisposition[]; readonly conforming: boolean }
function isShapeDisposition(value: unknown): value is ShapeDisposition {
  return isRecord(value) && isNonEmptyString(value["objectId"]) &&
    (value["status"] === "PASS" || value["status"] === "MISSING");
}

export const isShapeConformanceInput = (value: unknown): value is ShapeConformanceInput =>
  isRecord(value) &&
  isNonEmptyString(value["language"]) &&
  isNonEmptyString(value["manifestPath"]) &&
  (value["manifest"] === null || isSourceFact(value["manifest"], isRecord)) &&
  (value["manifestValidation"] === null || isSourceFact(value["manifestValidation"], isSchemaAdmissionResult)) &&
  isSourceFact(value["canonicalObjectIds"], isStringArray);

export const isShapeConformanceEvidence = (value: unknown): value is ShapeConformanceEvidence =>
  isRecord(value) &&
  isNonEmptyString(value["language"]) &&
  isNonEmptyString(value["manifestPath"]) &&
  typeof value["manifestFound"] === "boolean" &&
  typeof value["manifestValid"] === "boolean" &&
  (value["errors"] === undefined || isStringArray(value["errors"])) &&
  Array.isArray(value["objects"]) && value["objects"].every(isShapeDisposition) &&
  typeof value["conforming"] === "boolean";
