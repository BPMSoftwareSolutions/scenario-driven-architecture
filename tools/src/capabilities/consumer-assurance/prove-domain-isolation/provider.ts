import { DomainIsolationEvaluator } from "../../../consumer-projection/proof/domain-isolation-evaluator.js";
import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type { ProveDomainIsolationEvidence, ProveDomainIsolationInput } from "./model.js";
export class ProveDomainIsolationProvider implements ResponsibilityProvider<ProveDomainIsolationInput, ProveDomainIsolationEvidence> {
  readonly responsibilityId = "detect-consumer-domain-vocabulary-in-platform-tooling";
  async execute(input: ProveDomainIsolationInput): Promise<ProveDomainIsolationEvidence> { return new DomainIsolationEvaluator().evaluate(input.sources.value); }
}
