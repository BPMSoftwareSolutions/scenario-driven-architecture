import type { SourceFact } from "../../../model/semantic-model.js";
import type { SchemaAdmissionResult } from "../../../ports/conformance/schema-admission.js";
import { isNonEmptyString, isRecord, isSchemaAdmissionResult, isSourceFact, isStringArray } from "../../../conformance/model/runtime-contracts.js";

export interface LanguageDeclarationInput {
  readonly language: string;
  readonly binding: SourceFact<Record<string, unknown>>;
  readonly bindingValidation: SourceFact<SchemaAdmissionResult>;
  readonly manifestPath: string;
  readonly manifest: SourceFact<Record<string, unknown>> | null;
  readonly manifestValidation: SourceFact<SchemaAdmissionResult> | null;
}

export interface LanguageDeclarationEvidence {
  readonly bindingValid: boolean;
  readonly bindingErrors: readonly string[];
  readonly manifestPath: string;
  readonly conformanceClaimValid: boolean;
  readonly conformanceClaimErrors: readonly string[];
}

export function isLanguageDeclarationInput(value: unknown): value is LanguageDeclarationInput {
  return isRecord(value) && isNonEmptyString(value["language"]) &&
    isSourceFact(value["binding"], isRecord) &&
    isSourceFact(value["bindingValidation"], isSchemaAdmissionResult) &&
    isNonEmptyString(value["manifestPath"]) &&
    (value["manifest"] === null || isSourceFact(value["manifest"], isRecord)) &&
    (value["manifestValidation"] === null || isSourceFact(value["manifestValidation"], isSchemaAdmissionResult));
}

export function isLanguageDeclarationEvidence(value: unknown): value is LanguageDeclarationEvidence {
  return isRecord(value) && typeof value["bindingValid"] === "boolean" &&
    isStringArray(value["bindingErrors"]) && isNonEmptyString(value["manifestPath"]) &&
    typeof value["conformanceClaimValid"] === "boolean" && isStringArray(value["conformanceClaimErrors"]);
}
