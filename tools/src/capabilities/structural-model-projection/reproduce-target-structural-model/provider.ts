import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import { structuralProjectionProvider } from "../../../projection/providers/structural-provider-registry.js";
import type { ReproduceStructuralModelEvidence, ReproduceStructuralModelInput } from "./model.js";

export class ReproduceTargetStructuralModelProvider implements ResponsibilityProvider<
  ReproduceStructuralModelInput,
  ReproduceStructuralModelEvidence
> {
  readonly responsibilityId = "render-target-structural-model-from-target-graph";

  async execute(input: ReproduceStructuralModelInput): Promise<ReproduceStructuralModelEvidence> {
    return structuralProjectionProvider(input.profile.value.language).render(input.targetGraph, input.profile.value);
  }
}
