import type { CanonicalConsumerCapability } from "../../model/canonical-consumer-capability.js";
import type { PlatformResponsibilityResolution } from "../../model/platform-responsibility-resolution.js";
import type {
  ConsumerContractAuthorities,
  ConsumerExecutableOrigin,
  ConsumerInterfaceAuthority,
  ConsumerProjectionTarget,
  JsonRecord,
  PlatformCapabilityCatalog
} from "../../model/consumer-workspace-facts.js";

export interface ConsumerQueryProjectionInput {
  readonly queryAuthority: JsonRecord;
  readonly capability: CanonicalConsumerCapability;
  readonly executionAuthorities: JsonRecord;
  readonly projectionAuthorities: JsonRecord;
  readonly interfaceAuthority: ConsumerInterfaceAuthority;
  readonly contractAuthorities: ConsumerContractAuthorities | null;
  readonly platformCapabilityCatalog: PlatformCapabilityCatalog;
  readonly mechanicResolution: PlatformResponsibilityResolution;
  readonly expectedTelemetry: JsonRecord;
  readonly executableOrigin: ConsumerExecutableOrigin;
  readonly projectionTarget: ConsumerProjectionTarget;
  readonly inspectableQueryCatalog: JsonRecord | null;
}

export function projectConsumerQuery(input: ConsumerQueryProjectionInput): JsonRecord {
  const requiredClosures = Array.isArray(input.queryAuthority.requiredClosures)
    ? input.queryAuthority.requiredClosures as readonly string[]
    : [];
  const interfaces = input.interfaceAuthority.interfaces.filter((binding) =>
    !binding.projectionTargets || binding.projectionTargets.includes(input.projectionTarget));
  return {
    queryType: "projected-consumer-conformance-query.v1",
    queryId: input.queryAuthority.queryId,
    capabilityId: input.capability.capabilityId,
    subjects: input.queryAuthority.subjects,
    requiredClosures: [...new Set([...requiredClosures, ...(input.interfaceAuthority.requiredPlatformObligations ?? [])])],
    dispositionPolicy: input.queryAuthority.dispositionPolicy,
    authorityGraph: {
      rootScenarioId: input.capability.rootScenarioId,
      scenarios: input.capability.scenarios,
      transitions: input.capability.transitions,
      ...(input.capability.edgeGroups ? { edgeGroups: input.capability.edgeGroups } : {}),
      ...(input.capability.recurrenceAuthorities ? { recurrenceAuthorities: input.capability.recurrenceAuthorities } : {}),
      ...(input.capability.scenarioOutcomes ? { scenarioOutcomes: input.capability.scenarioOutcomes } : {}),
      executionAuthorities: input.executionAuthorities.executionAuthorities,
      projectionAuthorities: input.projectionAuthorities.projectionAuthorities,
      interfaceAuthority: { ...input.interfaceAuthority, interfaces },
      contractAuthorities: input.contractAuthorities,
      admittedPlatformCapabilities: input.platformCapabilityCatalog.capabilities
    },
    expectedTelemetry: input.expectedTelemetry,
    ...(input.inspectableQueryCatalog ? { inspectableQueryCatalog: input.inspectableQueryCatalog } : {}),
    mechanicResolution: input.mechanicResolution,
    executableOrigin: input.executableOrigin
  };
}

export class ConsumerQueryProjector {
  project(input: ConsumerQueryProjectionInput): JsonRecord {
    return projectConsumerQuery(input);
  }
}
