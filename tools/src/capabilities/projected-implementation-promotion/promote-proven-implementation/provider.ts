import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type { PromoteProvenImplementationInput, PromotionEvidence } from "./model.js";
export class PromoteProvenImplementationProvider implements ResponsibilityProvider<PromoteProvenImplementationInput, PromotionEvidence> {
  readonly responsibilityId = "evaluate-transactional-projection-publication";
  async execute(input: PromoteProvenImplementationInput): Promise<PromotionEvidence> {
    return Object.freeze({ ...input, exactManifest: JSON.stringify([...input.planDigests].sort()) === JSON.stringify([...input.manifestDigests].sort()) });
  }
}
