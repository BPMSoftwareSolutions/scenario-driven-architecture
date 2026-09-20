import { isNonEmptyString, isRecord } from "../../../conformance/model/runtime-contracts.js";

export interface ResolverBoundaryDeclaration {
  readonly language: string;
  readonly manifestRef: string;
  readonly boundaryPath: string;
}

export type ResolverBoundaryFileOrigin = "RESOLVER_BODY" | "PROJECTED";

export interface ResolverBoundaryExecutableFile {
  readonly path: string;
  readonly content: string;
  readonly origin: ResolverBoundaryFileOrigin;
  readonly provenanceRef?: string;
}

export interface ResolverBoundaryVocabularyTerm {
  readonly categoryId: string;
  readonly term: string;
}

export interface ResolverBoundaryStatementGround {
  readonly statementId: string;
  readonly site: string;
  readonly purpose: string;
  readonly realization: string;
  readonly match: readonly string[];
  readonly justification: string;
}

export interface ResolverBoundarySterilityInput {
  readonly boundaries: readonly ResolverBoundaryDeclaration[];
  readonly executables: readonly ResolverBoundaryExecutableFile[];
  readonly vocabulary: readonly ResolverBoundaryVocabularyTerm[];
  readonly statements: readonly ResolverBoundaryStatementGround[];
  readonly statementBaseline: number;
  readonly conformanceHarnessPatterns: readonly string[];
}

export interface ResolverBoundarySterilityFinding {
  readonly rule: "K029" | "K030" | "K031";
  readonly file: string;
  readonly line: number;
  readonly term?: string;
  readonly categoryId?: string;
  readonly mechanic?: string;
  readonly count?: number;
  readonly disposition?: string;
  readonly statement?: string;
  readonly detail: string;
}

export interface ResolverBoundarySterilityEvidence {
  readonly evidenceType: "resolver-boundary-sterility-evidence.v1";
  readonly scannedResolverBodies: number;
  readonly scannedProjectedExecutables: number;
  readonly vocabularyTerms: number;
  readonly groundStatements: number;
  readonly statementBaseline: number;
  readonly findings: readonly ResolverBoundarySterilityFinding[];
  readonly conforming: boolean;
}

function isBoundaryDeclaration(value: unknown): boolean {
  return isRecord(value) &&
    isNonEmptyString(value["language"]) &&
    isNonEmptyString(value["manifestRef"]) &&
    isNonEmptyString(value["boundaryPath"]);
}

function isExecutableFile(value: unknown): boolean {
  return isRecord(value) &&
    isNonEmptyString(value["path"]) &&
    typeof value["content"] === "string" &&
    (value["origin"] === "RESOLVER_BODY" || value["origin"] === "PROJECTED") &&
    (value["provenanceRef"] === undefined || isNonEmptyString(value["provenanceRef"]));
}

function isVocabularyTerm(value: unknown): boolean {
  return isRecord(value) && isNonEmptyString(value["categoryId"]) && isNonEmptyString(value["term"]);
}

function isStatementGround(value: unknown): boolean {
  return isRecord(value) &&
    isNonEmptyString(value["statementId"]) &&
    isNonEmptyString(value["site"]) &&
    isNonEmptyString(value["purpose"]) &&
    isNonEmptyString(value["realization"]) &&
    isNonEmptyString(value["justification"]) &&
    Array.isArray(value["match"]) && value["match"].every(isNonEmptyString);
}

export function isResolverBoundarySterilityInput(value: unknown): value is ResolverBoundarySterilityInput {
  if (!isRecord(value)) return false;
  return Array.isArray(value["boundaries"]) && value["boundaries"].every(isBoundaryDeclaration) &&
    Array.isArray(value["executables"]) && value["executables"].every(isExecutableFile) &&
    Array.isArray(value["vocabulary"]) && value["vocabulary"].every(isVocabularyTerm) &&
    Array.isArray(value["statements"]) && value["statements"].every(isStatementGround) &&
    typeof value["statementBaseline"] === "number" &&
    Array.isArray(value["conformanceHarnessPatterns"]) && value["conformanceHarnessPatterns"].every(isNonEmptyString);
}

export function isResolverBoundarySterilityEvidence(value: unknown): value is ResolverBoundarySterilityEvidence {
  if (!isRecord(value)) return false;
  return value["evidenceType"] === "resolver-boundary-sterility-evidence.v1" &&
    typeof value["scannedResolverBodies"] === "number" &&
    typeof value["scannedProjectedExecutables"] === "number" &&
    typeof value["vocabularyTerms"] === "number" &&
    typeof value["groundStatements"] === "number" &&
    typeof value["statementBaseline"] === "number" &&
    typeof value["conforming"] === "boolean" &&
    Array.isArray(value["findings"]) && value["findings"].every((finding) =>
      isRecord(finding) &&
      (finding["rule"] === "K029" || finding["rule"] === "K030" || finding["rule"] === "K031") &&
      isNonEmptyString(finding["file"]) &&
      typeof finding["line"] === "number" &&
      isNonEmptyString(finding["detail"]));
}
