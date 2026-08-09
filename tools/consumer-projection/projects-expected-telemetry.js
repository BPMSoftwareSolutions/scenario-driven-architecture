"use strict";

function projectExpectedTelemetry(telemetryAuthority, executionVector, capability) {
  const transitions = capability.transitions || [];
  return {
    traceType: "projected-expected-consumer-trace.v1",
    telemetryId: telemetryAuthority.telemetryId,
    capabilityId: capability.capabilityId,
    rootScenarioId: capability.rootScenarioId,
    observationType: telemetryAuthority.observationType,
    lineageFields: telemetryAuthority.lineageFields,
    scenarios: capability.scenarios.map((scenario) => ({
      scenarioId: scenario.scenarioId,
      steps: executionVector.steps.map((step) => step.stepId),
      expectedTransitionId:
        transitions.find((transition) => transition.from.scenarioId === scenario.scenarioId)?.transitionId || null
    }))
  };
}

module.exports = { projectExpectedTelemetry };
