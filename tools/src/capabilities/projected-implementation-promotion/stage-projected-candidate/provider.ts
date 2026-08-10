import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type { StageProjectedCandidateEvidence, StageProjectedCandidateInput } from "./model.js";
export class StageProjectedCandidateProvider implements ResponsibilityProvider<StageProjectedCandidateInput, StageProjectedCandidateEvidence> {
  readonly responsibilityId = "evaluate-isolated-candidate-staging";
  async execute(input: StageProjectedCandidateInput): Promise<StageProjectedCandidateEvidence> { return Object.freeze({ ...input }); }
}
