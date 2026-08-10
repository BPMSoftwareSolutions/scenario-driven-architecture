import type { ProjectionPlan } from "../../../projection/model/projection-plan.js";
export interface StageProjectedCandidateInput { readonly plan: ProjectionPlan; readonly stagingDirectory: string; readonly admittedBytesModified: boolean }
export type StageProjectedCandidateEvidence = StageProjectedCandidateInput;
export const isStageProjectedCandidateInput = (value: unknown): value is StageProjectedCandidateInput => !!value && typeof value === "object" && typeof (value as Partial<StageProjectedCandidateInput>).stagingDirectory === "string";
export const isStageProjectedCandidateEvidence = isStageProjectedCandidateInput;
