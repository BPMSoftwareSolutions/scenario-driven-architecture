import type {
  CanonicalConsumerCapability,
  ProjectedConsumerScenario,
  ProjectedConsumerTransition
} from "../model/canonical-consumer-capability.js";
import type { JsonRecord } from "../model/consumer-workspace-facts.js";

export const CONSUMER_CAPABILITY_TYPE = "scenario-driven-capability.v1" as const;

export class ConsumerCapabilityComposer {
  compose(
    authority: JsonRecord,
    scenarios: readonly ProjectedConsumerScenario[],
    transitions: readonly ProjectedConsumerTransition[],
    semanticGraphAuthority?: JsonRecord
  ): CanonicalConsumerCapability {
    if (typeof authority.capabilityId !== "string") throw new Error("Consumer capability authority has no capabilityId.");
    const edgeGroups = Array.isArray(semanticGraphAuthority?.edgeGroups)
      ? semanticGraphAuthority.edgeGroups as readonly JsonRecord[] : undefined;
    const recurrenceAuthorities = Array.isArray(semanticGraphAuthority?.recurrenceAuthorities)
      ? semanticGraphAuthority.recurrenceAuthorities as readonly JsonRecord[] : undefined;
    const scenarioOutcomes = Array.isArray(semanticGraphAuthority?.scenarioOutcomes)
      ? semanticGraphAuthority.scenarioOutcomes as readonly JsonRecord[] : undefined;
    return {
      capabilityType: CONSUMER_CAPABILITY_TYPE,
      capabilityId: authority.capabilityId,
      userStory: authority.userStory,
      scenarios,
      transitions,
      ...(edgeGroups ? { edgeGroups } : {}),
      ...(recurrenceAuthorities ? { recurrenceAuthorities } : {}),
      ...(scenarioOutcomes ? { scenarioOutcomes } : {}),
      ...(semanticGraphAuthority?.executionTopologyAuthority === "graph-v3"
        ? { executionTopologyAuthority: "graph-v3" as const }
        : {}),
      ...(typeof authority.rootScenarioId === "string" ? { rootScenarioId: authority.rootScenarioId } : {}),
      ...(typeof authority.name === "string" ? { name: authority.name } : {}),
      ...(typeof authority.mode === "string" ? { mode: authority.mode } : {}),
      ...(authority.experience && typeof authority.experience === "object"
        ? { experience: authority.experience as NonNullable<CanonicalConsumerCapability["experience"]> }
        : {})
    };
  }
}

export function composeCapability(
  authority: JsonRecord,
  scenarios: readonly ProjectedConsumerScenario[],
  transitions: readonly ProjectedConsumerTransition[] = []
): CanonicalConsumerCapability {
  return new ConsumerCapabilityComposer().compose(authority, scenarios, transitions);
}
