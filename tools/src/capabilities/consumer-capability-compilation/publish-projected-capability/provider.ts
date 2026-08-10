import { addSterilityEvidence } from "../../../consumer-projection/proof/mechanical-sterility-evaluator.js";
import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type { ConsumerProjectionArtifactStore } from "../../../ports/consumer-projection/consumer-projection-artifact-store.js";
import type { PublishProjectedCapabilityEvidence, PublishProjectedCapabilityInput } from "./model.js";

export class PublishProjectedCapabilityProvider implements ResponsibilityProvider<PublishProjectedCapabilityInput, PublishProjectedCapabilityEvidence> {
  readonly responsibilityId = "atomically-publish-proven-consumer-projection";
  constructor(private readonly store: ConsumerProjectionArtifactStore) {}

  async execute(input: PublishProjectedCapabilityInput): Promise<PublishProjectedCapabilityEvidence> {
    if (input.sterility.disposition !== "PURE_PROJECTION_CONFORMS") {
      throw new Error(`PROJECTED_EXECUTION_MECHANIC_VIOLATION: ${JSON.stringify(input.sterility.violations)}`);
    }
    return this.store.publish(addSterilityEvidence(input.plan, input.sterility),
      input.failureInjection ? { failureInjection: input.failureInjection } : {});
  }
}
