import type { SourceFact } from "../../../model/semantic-model.js";
import type { SchemaAdmissionResult } from "../../../ports/conformance/schema-admission.js";
import {
  isNonEmptyString,
  isRecord,
  isSchemaAdmissionResult,
  isSourceFact,
  isStringArray
} from "../../../conformance/model/runtime-contracts.js";

export interface KernelSpecificationAdmissionInput {
  readonly specificationPath: string;
  readonly specification: SourceFact<Record<string, unknown>> | null;
  readonly validation: SourceFact<SchemaAdmissionResult> | null;
}
export interface KernelSpecificationAdmissionEvidence {
  readonly specificationPath: string;
  readonly found: boolean;
  readonly valid: boolean;
  readonly errors: readonly string[];
}
export const isKernelSpecificationAdmissionInput = (value: unknown): value is KernelSpecificationAdmissionInput =>
  isRecord(value) &&
  isNonEmptyString(value["specificationPath"]) &&
  (value["specification"] === null || isSourceFact(value["specification"], isRecord)) &&
  (value["validation"] === null || isSourceFact(value["validation"], isSchemaAdmissionResult));

export const isKernelSpecificationAdmissionEvidence = (value: unknown): value is KernelSpecificationAdmissionEvidence =>
  isRecord(value) &&
  isNonEmptyString(value["specificationPath"]) &&
  typeof value["found"] === "boolean" &&
  typeof value["valid"] === "boolean" &&
  isStringArray(value["errors"]);
