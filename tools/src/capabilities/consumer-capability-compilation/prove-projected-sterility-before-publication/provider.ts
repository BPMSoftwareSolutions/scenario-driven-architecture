import { evaluateMechanicalSterility } from "../../../consumer-projection/proof/mechanical-sterility-evaluator.js";
import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type {
  ProveProjectedSterilityBeforePublicationEvidence,
  ProveProjectedSterilityBeforePublicationInput
} from "./model.js";

export class ProveProjectedSterilityBeforePublicationProvider implements ResponsibilityProvider<ProveProjectedSterilityBeforePublicationInput, ProveProjectedSterilityBeforePublicationEvidence> {
  readonly responsibilityId = "detect-hidden-mechanics-in-planned-consumer-artifacts";
  async execute(input: ProveProjectedSterilityBeforePublicationInput): Promise<ProveProjectedSterilityBeforePublicationEvidence> {
    return evaluateMechanicalSterility(input.plan.files);
  }
}
