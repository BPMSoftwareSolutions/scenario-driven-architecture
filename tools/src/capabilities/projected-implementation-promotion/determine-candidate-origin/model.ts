import type { ProjectionPlan } from "../../../projection/model/projection-plan.js";
export interface DetermineCandidateOriginInput { readonly plan: ProjectionPlan }
export interface CandidateOriginEvidence { readonly origin: "PROJECTED" | "HAND_AUTHORED" | "MIXED" | "UNKNOWN"; readonly projectedCount: number; readonly handWrittenCount: number }
export const isDetermineCandidateOriginInput = (value: unknown): value is DetermineCandidateOriginInput => !!value && typeof value === "object" && typeof (value as Partial<DetermineCandidateOriginInput>).plan === "object";
export const isCandidateOriginEvidence = (value: unknown): value is CandidateOriginEvidence => !!value && typeof value === "object" && typeof (value as Partial<CandidateOriginEvidence>).origin === "string";
