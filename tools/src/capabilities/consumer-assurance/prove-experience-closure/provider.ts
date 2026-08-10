import { ExperienceClosureObserver } from "../../../consumer-projection/proof/experience-closure-observer.js";
import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type { ProveExperienceClosureEvidence, ProveExperienceClosureInput } from "./model.js";
export class ProveExperienceClosureProvider implements ResponsibilityProvider<ProveExperienceClosureInput, ProveExperienceClosureEvidence> {
  readonly responsibilityId = "evaluate-promised-consumer-experience-conditions";
  async execute(input: ProveExperienceClosureInput): Promise<ProveExperienceClosureEvidence> { return new ExperienceClosureObserver().observe(input); }
}
