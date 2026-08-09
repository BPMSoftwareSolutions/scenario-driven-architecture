"use strict";

/** Projects the language-neutral query model consumed by target-language generators. */
function projectConsumerQuery(
  queryAuthority,
  capability,
  executionAuthorities,
  projectionAuthorities,
  interfaceAuthority,
  contractAuthorities,
  platformCapabilityCatalog,
  mechanicResolution,
  expectedTelemetry,
  executableOrigin
) {
  return {
    queryType: "projected-consumer-conformance-query.v1",
    queryId: queryAuthority.queryId,
    capabilityId: capability.capabilityId,
    subjects: queryAuthority.subjects,
    requiredClosures: [...new Set([
      ...queryAuthority.requiredClosures,
      ...(interfaceAuthority.requiredPlatformObligations ?? [])
    ])],
    dispositionPolicy: queryAuthority.dispositionPolicy,
    authorityGraph: {
      rootScenarioId: capability.rootScenarioId,
      scenarios: capability.scenarios,
      transitions: capability.transitions || [],
      executionAuthorities: executionAuthorities.executionAuthorities,
      projectionAuthorities: projectionAuthorities.projectionAuthorities,
      interfaceAuthority,
      contractAuthorities,
      admittedPlatformCapabilities: platformCapabilityCatalog.capabilities
    },
    expectedTelemetry,
    mechanicResolution,
    executableOrigin
  };
}

module.exports = { projectConsumerQuery };
