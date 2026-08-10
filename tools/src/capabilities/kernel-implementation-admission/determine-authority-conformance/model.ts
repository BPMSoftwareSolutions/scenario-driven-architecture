import type { SourceFact } from "../../../model/semantic-model.js";
import { isNonEmptyString, isRecord, isSourceFact, isStringArray } from "../../../conformance/model/runtime-contracts.js";

export type AuthorityAssertion = Readonly<Record<string, unknown>>;

export interface AuthoritySourceInspection {
  readonly conforming: boolean;
  readonly sourceRefs: readonly string[];
  readonly missingSourceRefs?: readonly string[];
  readonly checks: readonly { readonly value: string; readonly observed: boolean }[];
  readonly reason?: string;
}

export interface AuthorityConformanceInput {
  readonly language: string;
  readonly manifestPath: string;
  readonly manifest: SourceFact<Record<string, unknown>> | null;
  readonly manifestValidation: SourceFact<{ readonly valid: boolean }> | null;
  readonly canonicalAuthority: SourceFact<{ readonly assertions: readonly AuthorityAssertion[] }>;
  readonly sourceInspection: SourceFact<AuthoritySourceInspection> | null;
}

export interface AuthorityConformanceEvidence {
  readonly language: string;
  readonly manifestPath: string;
  readonly manifestFound: boolean;
  readonly manifestValid?: boolean;
  readonly assertionCount: number;
  readonly canonicalAssertionCount?: number;
  readonly assertionSetConforming?: boolean;
  readonly missingAssertions?: readonly AuthorityAssertion[];
  readonly unexpectedAssertions?: readonly AuthorityAssertion[];
  readonly sourceInspection?: AuthoritySourceInspection;
  readonly conforming: boolean;
}

export function isAuthorityConformanceInput(value: unknown): value is AuthorityConformanceInput {
  const isValidation = (candidate: unknown): candidate is { readonly valid: boolean } =>
    isRecord(candidate) && typeof candidate["valid"] === "boolean";
  const isCanonical = (candidate: unknown): candidate is { readonly assertions: readonly AuthorityAssertion[] } =>
    isRecord(candidate) && Array.isArray(candidate["assertions"]) && candidate["assertions"].every(isRecord);
  if (!isRecord(value)) return false;
  return isNonEmptyString(value["language"]) &&
    isNonEmptyString(value["manifestPath"]) &&
    (value["manifest"] === null || isSourceFact(value["manifest"], isRecord)) &&
    (value["manifestValidation"] === null || isSourceFact(value["manifestValidation"], isValidation)) &&
    isSourceFact(value["canonicalAuthority"], isCanonical) &&
    (value["sourceInspection"] === null || isSourceFact(value["sourceInspection"], isAuthoritySourceInspection));
}

export function isAuthorityConformanceEvidence(value: unknown): value is AuthorityConformanceEvidence {
  if (!isRecord(value)) return false;
  const assertionArray = (candidate: unknown): boolean => Array.isArray(candidate) && candidate.every(isRecord);
  return isNonEmptyString(value["language"]) &&
    isNonEmptyString(value["manifestPath"]) &&
    typeof value["manifestFound"] === "boolean" &&
    (value["manifestValid"] === undefined || typeof value["manifestValid"] === "boolean") &&
    Number.isInteger(value["assertionCount"]) && Number(value["assertionCount"]) >= 0 &&
    (value["canonicalAssertionCount"] === undefined || Number.isInteger(value["canonicalAssertionCount"])) &&
    (value["assertionSetConforming"] === undefined || typeof value["assertionSetConforming"] === "boolean") &&
    (value["missingAssertions"] === undefined || assertionArray(value["missingAssertions"])) &&
    (value["unexpectedAssertions"] === undefined || assertionArray(value["unexpectedAssertions"])) &&
    (value["sourceInspection"] === undefined || isAuthoritySourceInspection(value["sourceInspection"])) &&
    typeof value["conforming"] === "boolean";
}

function isAuthoritySourceInspection(value: unknown): value is AuthoritySourceInspection {
  return isRecord(value) &&
    typeof value["conforming"] === "boolean" &&
    isStringArray(value["sourceRefs"]) &&
    (value["missingSourceRefs"] === undefined || isStringArray(value["missingSourceRefs"])) &&
    Array.isArray(value["checks"]) && value["checks"].every((check) =>
      isRecord(check) && isNonEmptyString(check["value"]) && typeof check["observed"] === "boolean") &&
    (value["reason"] === undefined || typeof value["reason"] === "string");
}
