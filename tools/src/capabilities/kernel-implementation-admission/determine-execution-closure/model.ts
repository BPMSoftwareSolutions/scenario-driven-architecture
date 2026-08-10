import type { SourceFact } from "../../../model/semantic-model.js";
import { isNonEmptyString, isRecord, isSourceFact } from "../../../conformance/model/runtime-contracts.js";
export interface LanguageExecutionClosureObservation { readonly language: string; readonly ran: boolean; readonly conforming: boolean; readonly disposition?: "SATISFIED" | "NOT_SATISFIED" | "NOT_OBSERVABLE"; readonly reason?: string; readonly fixtures?: readonly Record<string, unknown>[] }
export interface ExecutionClosureInput { readonly language: string; readonly observationPath: string; readonly observation: SourceFact<LanguageExecutionClosureObservation> | null }
export interface ExecutionClosureEvidence { readonly language: string; readonly ran: boolean; readonly conforming: boolean; readonly reason?: string; readonly fixtures?: readonly Record<string, unknown>[] }
function isFixtureArray(value: unknown): value is readonly Record<string, unknown>[] {
  return Array.isArray(value) && value.every(isRecord);
}

function isExecutionClosureObservation(value: unknown): value is LanguageExecutionClosureObservation {
  return isRecord(value) &&
    isNonEmptyString(value["language"]) &&
    typeof value["ran"] === "boolean" &&
    typeof value["conforming"] === "boolean" &&
    (value["disposition"] === undefined || ["SATISFIED", "NOT_SATISFIED", "NOT_OBSERVABLE"].includes(String(value["disposition"]))) &&
    (value["reason"] === undefined || typeof value["reason"] === "string") &&
    (value["fixtures"] === undefined || isFixtureArray(value["fixtures"]));
}

export const isExecutionClosureInput = (value: unknown): value is ExecutionClosureInput =>
  isRecord(value) &&
  isNonEmptyString(value["language"]) &&
  isNonEmptyString(value["observationPath"]) &&
  (value["observation"] === null || isSourceFact(value["observation"], isExecutionClosureObservation));

export const isExecutionClosureEvidence = (value: unknown): value is ExecutionClosureEvidence =>
  isRecord(value) &&
  isNonEmptyString(value["language"]) &&
  typeof value["ran"] === "boolean" &&
  typeof value["conforming"] === "boolean" &&
  (value["reason"] === undefined || typeof value["reason"] === "string") &&
  (value["fixtures"] === undefined || isFixtureArray(value["fixtures"]));
