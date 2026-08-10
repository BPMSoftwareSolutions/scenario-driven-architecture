import type { SourceFact } from "../../../model/semantic-model.js";
import type { SchemaAdmissionResult } from "../../../ports/conformance/schema-admission.js";
import {
  isNonEmptyString,
  isRecord,
  isSchemaAdmissionResult,
  isSourceFact,
  isStringArray
} from "../../../conformance/model/runtime-contracts.js";
export interface ExecutionVectorAdmissionInput { readonly executionVectorPath: string; readonly executionVector: SourceFact<Record<string, unknown>> | null; readonly validation: SourceFact<SchemaAdmissionResult> | null }
export interface ExecutionVectorAdmissionEvidence { readonly executionVectorPath: string; readonly found: boolean; readonly valid: boolean; readonly errors: readonly string[] }
export const isExecutionVectorAdmissionInput = (value: unknown): value is ExecutionVectorAdmissionInput =>
  isRecord(value) &&
  isNonEmptyString(value["executionVectorPath"]) &&
  (value["executionVector"] === null || isSourceFact(value["executionVector"], isRecord)) &&
  (value["validation"] === null || isSourceFact(value["validation"], isSchemaAdmissionResult));

export const isExecutionVectorAdmissionEvidence = (value: unknown): value is ExecutionVectorAdmissionEvidence =>
  isRecord(value) &&
  isNonEmptyString(value["executionVectorPath"]) &&
  typeof value["found"] === "boolean" &&
  typeof value["valid"] === "boolean" &&
  isStringArray(value["errors"]);
