import { MechanicConformanceObserver } from "../../../consumer-projection/proof/mechanic-conformance-observer.js";
import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type { DeterminePlatformMechanicConformanceEvidence, DeterminePlatformMechanicConformanceInput } from "./model.js";

export class DeterminePlatformMechanicConformanceProvider implements ResponsibilityProvider<DeterminePlatformMechanicConformanceInput, DeterminePlatformMechanicConformanceEvidence> {
  readonly responsibilityId = "evaluate-current-platform-mechanic-proofs";
  async execute(input: DeterminePlatformMechanicConformanceInput): Promise<DeterminePlatformMechanicConformanceEvidence> {
    return new MechanicConformanceObserver().observe(input);
  }
}
