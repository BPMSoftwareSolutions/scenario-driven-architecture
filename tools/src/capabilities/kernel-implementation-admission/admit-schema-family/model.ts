import type { SourceFact } from "../../../model/semantic-model.js";
import {
  isNonEmptyString,
  isRecord,
  isSourceFact,
  isStringArray
} from "../../../conformance/model/runtime-contracts.js";
export interface SchemaFamilyAdmissionInput { readonly schemasDirectory: string; readonly schemaFiles: readonly SourceFact<Record<string, unknown>>[]; readonly unresolved: SourceFact<readonly string[]> }
export interface SchemaFamilyAdmissionEvidence { readonly files: readonly string[]; readonly unresolved: readonly string[]; readonly valid: boolean }
export const isSchemaFamilyAdmissionInput = (value: unknown): value is SchemaFamilyAdmissionInput =>
  isRecord(value) &&
  isNonEmptyString(value["schemasDirectory"]) &&
  Array.isArray(value["schemaFiles"]) &&
  value["schemaFiles"].every((file) => isSourceFact(file, isRecord)) &&
  isSourceFact(value["unresolved"], isStringArray);

export const isSchemaFamilyAdmissionEvidence = (value: unknown): value is SchemaFamilyAdmissionEvidence =>
  isRecord(value) &&
  isStringArray(value["files"]) &&
  isStringArray(value["unresolved"]) &&
  typeof value["valid"] === "boolean";
