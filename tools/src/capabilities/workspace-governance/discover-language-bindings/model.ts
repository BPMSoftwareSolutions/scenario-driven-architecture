import type { SourceFact } from "../../../model/semantic-model.js";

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
  if (!value || typeof value !== "object") return false;
  const input = value as Partial<LanguageBindingDiscoveryInput>;
  return typeof input.languagesDirectory === "string" &&
    typeof input.languageDirectories === "object" &&
    Array.isArray(input.bindingFiles);
}

export function isLanguageBindingDiscoveryEvidence(value: unknown): value is LanguageBindingDiscoveryEvidence {
  if (!value || typeof value !== "object") return false;
  const evidence = value as Partial<LanguageBindingDiscoveryEvidence>;
  return typeof evidence.languagesDirectory === "string" &&
    typeof evidence.expectedBindingFileCount === "number" &&
    Array.isArray(evidence.discovered) &&
    Array.isArray(evidence.duplicateBindingPaths);
}
