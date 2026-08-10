import { ProjectionEquivalenceObserver } from "../../../consumer-projection/proof/projection-equivalence-observer.js";
import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type { ProveCrossTargetProjectionEquivalenceEvidence, ProveCrossTargetProjectionEquivalenceInput } from "./model.js";
export class ProveCrossTargetProjectionEquivalenceProvider implements ResponsibilityProvider<ProveCrossTargetProjectionEquivalenceInput, ProveCrossTargetProjectionEquivalenceEvidence> {
  readonly responsibilityId = "compare-consumer-outcomes-across-projected-runtimes";
  async execute(input: ProveCrossTargetProjectionEquivalenceInput): Promise<ProveCrossTargetProjectionEquivalenceEvidence> {
    return new ProjectionEquivalenceObserver().observe(input);
  }
}
