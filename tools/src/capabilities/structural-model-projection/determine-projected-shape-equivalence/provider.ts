import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import { NodeProjectedShapeObserver } from "../../../projection/proof/node-projected-shape-observer.js";
import type { DetermineShapeEquivalenceEvidence, DetermineShapeEquivalenceInput } from "./model.js";

export class DetermineProjectedShapeEquivalenceProvider implements ResponsibilityProvider<
  DetermineShapeEquivalenceInput,
  DetermineShapeEquivalenceEvidence
> {
  readonly responsibilityId = "compare-projected-and-admitted-structural-shape";

  async execute(input: DetermineShapeEquivalenceInput): Promise<DetermineShapeEquivalenceEvidence> {
    const observer = new NodeProjectedShapeObserver();
    return observer.observe(input.admittedSource.value, input.plan);
  }
}
