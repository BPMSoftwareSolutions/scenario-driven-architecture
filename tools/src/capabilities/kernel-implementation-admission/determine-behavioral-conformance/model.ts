import type { SourceFact } from "../../../model/semantic-model.js";
import { isNonEmptyString, isRecord, isSourceFact } from "../../../conformance/model/runtime-contracts.js";
export interface BehavioralObservation { readonly language: string; readonly toolchainAvailable: boolean; readonly ran: boolean; readonly conforming: boolean; readonly exitCode?: number | null; readonly reason?: string; readonly summary?: string; readonly testsFailed?: number; readonly testsPassed?: number; readonly testsSkipped?: number; readonly testsTotal?: number; readonly stderr?: string }
export interface BehavioralConformanceInput { readonly language: string; readonly observationPath: string; readonly observation: SourceFact<BehavioralObservation> | null }
export type BehavioralConformanceEvidence = BehavioralObservation;
export function isBehavioralConformanceEvidence(value: unknown): value is BehavioralConformanceEvidence {
  if (!isRecord(value)) return false;
  return isNonEmptyString(value["language"]) &&
    typeof value["toolchainAvailable"] === "boolean" &&
    typeof value["ran"] === "boolean" &&
    typeof value["conforming"] === "boolean" &&
    (value["exitCode"] === undefined || value["exitCode"] === null || typeof value["exitCode"] === "number") &&
    (value["reason"] === undefined || typeof value["reason"] === "string") &&
    (value["summary"] === undefined || typeof value["summary"] === "string");
}

export const isBehavioralConformanceInput = (value: unknown): value is BehavioralConformanceInput =>
  isRecord(value) &&
  isNonEmptyString(value["language"]) &&
  isNonEmptyString(value["observationPath"]) &&
  (value["observation"] === null || isSourceFact(value["observation"], isBehavioralConformanceEvidence));
