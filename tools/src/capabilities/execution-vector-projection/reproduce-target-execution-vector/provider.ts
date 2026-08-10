import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import { executionProjectionProvider } from "../../../projection/providers/execution-provider-registry.js";
import type { ReproduceTargetExecutionVectorEvidence, ReproduceTargetExecutionVectorInput } from "./model.js";

export class ReproduceTargetExecutionVectorProvider implements ResponsibilityProvider<ReproduceTargetExecutionVectorInput, ReproduceTargetExecutionVectorEvidence> {
  readonly responsibilityId = "render-target-execution-projection-plan";
  async execute(input: ReproduceTargetExecutionVectorInput): Promise<ReproduceTargetExecutionVectorEvidence> {
    return executionProjectionProvider(input.profile.value.language).render(input.targetGraph, input.profile.value);
  }
}
