import type { SourceFact } from "../../../model/semantic-model.js";
import { isNonEmptyString, isRecord, isSourceFact, isStringArray } from "../../../conformance/model/runtime-contracts.js";

export interface BindingFileFact {
  readonly language: string;
  readonly fact: SourceFact<Record<string, unknown>>;
}

export interface LanguageBindingDiscoveryInput {
  readonly languagesDirectory: string;
  readonly languageDirectories: SourceFact<readonly string[]>;
  readonly bindingFiles: readonly BindingFileFact[];
}

export interface DiscoveredLanguageBinding {
  readonly language: string;
  readonly bindingPath: string;
  readonly binding: Record<string, unknown>;
}

export interface LanguageBindingDiscoveryEvidence {
  readonly languagesDirectory: string;
  readonly expectedBindingFileCount: number;
  readonly discovered: readonly DiscoveredLanguageBinding[];
  readonly duplicateBindingPaths: readonly string[];
}

export function isLanguageBindingDiscoveryInput(value: unknown): value is LanguageBindingDiscoveryInput {
  if (!isRecord(value)) return false;
  return isNonEmptyString(value["languagesDirectory"]) &&
    isSourceFact(value["languageDirectories"], isStringArray) &&
    Array.isArray(value["bindingFiles"]) && value["bindingFiles"].every((binding) =>
      isRecord(binding) && isNonEmptyString(binding["language"]) && isSourceFact(binding["fact"], isRecord));
}

export function isLanguageBindingDiscoveryEvidence(value: unknown): value is LanguageBindingDiscoveryEvidence {
  if (!isRecord(value)) return false;
  return isNonEmptyString(value["languagesDirectory"]) &&
    Number.isInteger(value["expectedBindingFileCount"]) && Number(value["expectedBindingFileCount"]) >= 0 &&
    Array.isArray(value["discovered"]) && value["discovered"].every((binding) =>
      isRecord(binding) && isNonEmptyString(binding["language"]) &&
      isNonEmptyString(binding["bindingPath"]) && isRecord(binding["binding"])) &&
    isStringArray(value["duplicateBindingPaths"]);
}
