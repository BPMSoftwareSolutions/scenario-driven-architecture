import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import { projectedShapeObserver } from "../../../projection/proof/projected-shape-observer-registry.js";
import type { DetermineShapeEquivalenceEvidence, DetermineShapeEquivalenceInput } from "./model.js";

export class DetermineProjectedShapeEquivalenceProvider implements ResponsibilityProvider<
  DetermineShapeEquivalenceInput,
  DetermineShapeEquivalenceEvidence
> {
  readonly responsibilityId = "compare-projected-and-admitted-structural-shape";

  async execute(input: DetermineShapeEquivalenceInput): Promise<DetermineShapeEquivalenceEvidence> {
    return projectedShapeObserver(input.plan.target).observe(input.admittedSource.value, input.plan);
  }
}
