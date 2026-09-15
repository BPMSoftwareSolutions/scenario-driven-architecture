import { ConsumerProjectionPlanBuilder } from "../../../consumer-projection/application/consumer-projection-plan-builder.js";
import type { ConsumerApplicationProvider } from "../../../consumer-projection/providers/consumer-application-provider.js";
import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type { ConstructConsumerProjectionPlanEvidence, ConstructConsumerProjectionPlanInput } from "./model.js";

export class ConstructConsumerProjectionPlanProvider implements ResponsibilityProvider<ConstructConsumerProjectionPlanInput, ConstructConsumerProjectionPlanEvidence> {
  readonly responsibilityId = "construct-complete-in-memory-consumer-file-plan";
  constructor(
    private readonly repositoryRoot: string,
    private readonly targetProviders: readonly ConsumerApplicationProvider[],
    private readonly options: { readonly fullMechanics?: boolean; readonly codegenPatterns?: readonly string[] } = {}
  ) {}

  async execute(input: ConstructConsumerProjectionPlanInput): Promise<ConstructConsumerProjectionPlanEvidence> {
    return new ConsumerProjectionPlanBuilder(this.targetProviders).build({
      repositoryRoot: this.repositoryRoot,
      facts: input.sourceAdmission.facts,
      graph: input.graph,
      responsibilityEvidence: input.responsibilityEvidence,
      targets: input.targets,
      preserveUntargeted: input.preserveUntargeted,
      ...(this.options.fullMechanics ? { fullMechanics: true } : {}),
      ...(this.options.codegenPatterns ? { codegenPatterns: this.options.codegenPatterns } : {}),
      ...(input.proofProfile ? { proofProfile: input.proofProfile } : {})
    });
  }
}
