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

export interface ResolverClassCEntry {
  readonly file: string;
  readonly lines: number;
  readonly classification: string;
  readonly successor: string;
  readonly disposition: string;
  readonly revisitTrigger: string;
}

export interface ResolverClassCBoundary {
  readonly language: string;
  readonly manifestRef: string;
  readonly boundaryPath: string;
  readonly role: "CLASS_C_HOME" | "INTERPRETER";
  readonly primitiveSurface: readonly string[];
  readonly entries: readonly ResolverClassCEntry[];
}

export interface ResolverClassCAmendment {
  readonly recordedAt: string;
  readonly reason: string;
  readonly successor: string;
  readonly revisitTrigger: string;
}

export interface ResolverClassCBaseline {
  readonly recordedFiles: number;
  readonly recordedLines: number;
  readonly ceilingFiles: number;
  readonly ceilingLines: number;
  readonly amendments: readonly ResolverClassCAmendment[];
}

export interface ResolverBoundarySterilityInput {
  readonly boundaries: readonly ResolverBoundaryDeclaration[];
  readonly executables: readonly ResolverBoundaryExecutableFile[];
  readonly vocabulary: readonly ResolverBoundaryVocabularyTerm[];
  readonly statements: readonly ResolverBoundaryStatementGround[];
  readonly statementBaseline: number;
  readonly classCBoundaries: readonly ResolverClassCBoundary[];
  readonly classCBaseline: ResolverClassCBaseline;
  readonly conformanceHarnessPatterns: readonly string[];
}

export interface ResolverBoundarySterilityFinding {
  readonly rule: "K029" | "K030" | "K031" | "K032";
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
  readonly recordedClassCFiles: number;
  readonly recordedClassCLines: number;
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

function isClassCEntry(value: unknown): boolean {
  return isRecord(value) &&
    isNonEmptyString(value["file"]) &&
    typeof value["lines"] === "number" && value["lines"] >= 0 &&
    isNonEmptyString(value["classification"]) &&
    isNonEmptyString(value["successor"]) &&
    isNonEmptyString(value["disposition"]) &&
    isNonEmptyString(value["revisitTrigger"]);
}

function isClassCBoundary(value: unknown): boolean {
  return isRecord(value) &&
    isNonEmptyString(value["language"]) &&
    isNonEmptyString(value["manifestRef"]) &&
    isNonEmptyString(value["boundaryPath"]) &&
    (value["role"] === "CLASS_C_HOME" || value["role"] === "INTERPRETER") &&
    Array.isArray(value["primitiveSurface"]) && value["primitiveSurface"].every(isNonEmptyString) &&
    Array.isArray(value["entries"]) && value["entries"].every(isClassCEntry);
}

function isClassCAmendment(value: unknown): boolean {
  return isRecord(value) &&
    isNonEmptyString(value["recordedAt"]) &&
    isNonEmptyString(value["reason"]) &&
    isNonEmptyString(value["successor"]) &&
    isNonEmptyString(value["revisitTrigger"]);
}

function isClassCBaseline(value: unknown): boolean {
  return isRecord(value) &&
    typeof value["recordedFiles"] === "number" && value["recordedFiles"] >= 0 &&
    typeof value["recordedLines"] === "number" && value["recordedLines"] >= 0 &&
    typeof value["ceilingFiles"] === "number" && value["ceilingFiles"] >= 0 &&
    typeof value["ceilingLines"] === "number" && value["ceilingLines"] >= 0 &&
    Array.isArray(value["amendments"]) && value["amendments"].every(isClassCAmendment);
}

export function isResolverBoundarySterilityInput(value: unknown): value is ResolverBoundarySterilityInput {
  if (!isRecord(value)) return false;
  return Array.isArray(value["boundaries"]) && value["boundaries"].every(isBoundaryDeclaration) &&
    Array.isArray(value["executables"]) && value["executables"].every(isExecutableFile) &&
    Array.isArray(value["vocabulary"]) && value["vocabulary"].every(isVocabularyTerm) &&
    Array.isArray(value["statements"]) && value["statements"].every(isStatementGround) &&
    typeof value["statementBaseline"] === "number" &&
    Array.isArray(value["classCBoundaries"]) && value["classCBoundaries"].every(isClassCBoundary) &&
    isClassCBaseline(value["classCBaseline"]) &&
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
    typeof value["recordedClassCFiles"] === "number" &&
    typeof value["recordedClassCLines"] === "number" &&
    typeof value["conforming"] === "boolean" &&
    Array.isArray(value["findings"]) && value["findings"].every((finding) =>
      isRecord(finding) &&
      (finding["rule"] === "K029" || finding["rule"] === "K030" || finding["rule"] === "K031" || finding["rule"] === "K032") &&
      isNonEmptyString(finding["file"]) &&
      typeof finding["line"] === "number" &&
      isNonEmptyString(finding["detail"]));
}
