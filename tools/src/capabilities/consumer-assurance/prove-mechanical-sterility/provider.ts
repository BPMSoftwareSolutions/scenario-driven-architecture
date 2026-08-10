import { evaluateMechanicalSterility } from "../../../consumer-projection/proof/mechanical-sterility-evaluator.js";
import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type { ProveMechanicalSterilityEvidence, ProveMechanicalSterilityInput } from "./model.js";
export class ProveMechanicalSterilityProvider implements ResponsibilityProvider<ProveMechanicalSterilityInput, ProveMechanicalSterilityEvidence> {
  readonly responsibilityId = "inspect-projected-consumer-executable-mechanics";
  async execute(input: ProveMechanicalSterilityInput): Promise<ProveMechanicalSterilityEvidence> { return evaluateMechanicalSterility(input.plan.files); }
}
