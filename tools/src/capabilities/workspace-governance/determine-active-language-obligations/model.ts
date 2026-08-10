import type { BindingFileFact } from "../discover-language-bindings/model.js";
import { isNonEmptyString, isRecord, isSourceFact } from "../../../conformance/model/runtime-contracts.js";

export interface LanguageObligationInput {
  readonly bindingFiles: readonly BindingFileFact[];
}

export interface LanguageObligation {
  readonly language: string;
  readonly bindingPath: string;
  readonly binding: Record<string, unknown>;
  readonly status: string;
  readonly isActiveObligation: boolean;
}

export interface LanguageObligationEvidence {
  readonly obligations: readonly LanguageObligation[];
}

export function isLanguageObligationInput(value: unknown): value is LanguageObligationInput {
  return isRecord(value) && Array.isArray(value["bindingFiles"]) &&
    value["bindingFiles"].every((binding) => isRecord(binding) &&
      isNonEmptyString(binding["language"]) && isSourceFact(binding["fact"], isRecord));
}

export function isLanguageObligationEvidence(value: unknown): value is LanguageObligationEvidence {
  return isRecord(value) && Array.isArray(value["obligations"]) &&
    value["obligations"].every((obligation) => isRecord(obligation) &&
      isNonEmptyString(obligation["language"]) && isNonEmptyString(obligation["bindingPath"]) &&
      isRecord(obligation["binding"]) && isNonEmptyString(obligation["status"]) &&
      typeof obligation["isActiveObligation"] === "boolean");
}
