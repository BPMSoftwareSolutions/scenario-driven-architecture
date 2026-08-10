import type { BindingFileFact } from "../discover-language-bindings/model.js";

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
  if (!value || typeof value !== "object") return false;
  const input = value as Partial<LanguageObligationInput>;
  return Array.isArray(input.bindingFiles);
}

export function isLanguageObligationEvidence(value: unknown): value is LanguageObligationEvidence {
  if (!value || typeof value !== "object") return false;
  const evidence = value as Partial<LanguageObligationEvidence>;
  return Array.isArray(evidence.obligations);
}
