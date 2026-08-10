import type { CanonicalConsumerCapability } from "../../model/canonical-consumer-capability.js";
import type { JsonRecord } from "../../model/consumer-workspace-facts.js";

export function projectExpectedTelemetry(
  telemetryAuthority: JsonRecord,
  executionVector: JsonRecord,
  capability: CanonicalConsumerCapability
): JsonRecord {
  const steps = Array.isArray(executionVector.steps) ? executionVector.steps as readonly JsonRecord[] : [];
  return {
    traceType: "projected-expected-consumer-trace.v1",
    telemetryId: telemetryAuthority.telemetryId,
    capabilityId: capability.capabilityId,
    rootScenarioId: capability.rootScenarioId,
    observationType: telemetryAuthority.observationType,
    lineageFields: telemetryAuthority.lineageFields,
    scenarios: capability.scenarios.map((scenario) => ({
      scenarioId: scenario.scenarioId,
      steps: steps.map((step) => step.stepId),
      expectedTransitionId: capability.transitions.find((transition) => transition.from.scenarioId === scenario.scenarioId)?.transitionId ?? null
    }))
  };
}

export class ExpectedTelemetryProjector {
  project(telemetryAuthority: JsonRecord, executionVector: JsonRecord, capability: CanonicalConsumerCapability): JsonRecord {
    return projectExpectedTelemetry(telemetryAuthority, executionVector, capability);
  }
}
