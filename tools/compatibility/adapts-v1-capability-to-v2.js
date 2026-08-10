"use strict";

function legacyId(base, suffix) {
  return `${base}-${suffix}`;
}

function adaptScenarioV1ToV2(scenario, capability) {
  if (!scenario.input || !scenario.event || !scenario.outcome) {
    throw new Error(`Scenario '${scenario.scenarioId}' is a reference, not an embedded v1 scenario.`);
  }

  const outcomeStatement = scenario.outcome.experience?.statement ||
    `evidence is admitted by '${scenario.outcome.contract.contractId}'`;
  const actor = capability.experience?.actor || capability.userStory.actor;
  const promise = scenario.outcome.experience?.statement || capability.experience?.promise || capability.userStory.outcome;

  return {
    scenarioType: "scenario.v2",
    scenarioId: scenario.scenarioId,
    ...(scenario.name ? { name: scenario.name } : {}),
    ...(scenario.description ? { description: scenario.description } : {}),
    input: scenario.input,
    event: {
      eventId: scenario.event.eventId,
      responsibility: {
        responsibilityId: legacyId(scenario.event.eventId, "responsibility"),
        statement: `execute the admitted authority for '${scenario.event.eventId}'`
      },
      executionAuthorityId: scenario.event.executionAuthorityId,
      ...(scenario.event.executionAuthorityVersion
        ? { executionAuthorityVersion: scenario.event.executionAuthorityVersion }
        : {}),
      ...(scenario.event.executionAuthorityDigest
        ? { executionAuthorityDigest: scenario.event.executionAuthorityDigest }
        : {})
    },
    outcome: {
      outcomeId: scenario.outcome.outcomeId,
      obligation: {
        obligationId: legacyId(scenario.outcome.outcomeId, "obligation"),
        statement: outcomeStatement,
        observableConditions: [
          {
            conditionId: legacyId(scenario.outcome.outcomeId, "observed"),
            statement: outcomeStatement
          }
        ]
      },
      evidence: { contract: scenario.outcome.contract },
      experience: {
        experienceId: legacyId(scenario.scenarioId, "experience"),
        actor,
        promise
      },
      ...(scenario.outcome.semanticType ? { semanticType: scenario.outcome.semanticType } : {}),
      ...(scenario.outcome.terminal !== undefined ? { terminal: scenario.outcome.terminal } : {})
    },
    compatibility: {
      sourceVersion: "v1",
      derivation: "legacy-derived",
      derivedFields: [
        "event.responsibility",
        "outcome.obligation",
        "outcome.experience"
      ]
    }
  };
}

function adaptV1CapabilityToV2(capability) {
  if (capability.capabilityType !== "scenario-driven-capability.v1") {
    throw new Error(`Expected scenario-driven-capability.v1, received '${capability.capabilityType}'.`);
  }
  if (!capability.userStory) throw new Error("A v1 capability requires userStory for explicit v2 compatibility derivation.");

  return {
    capabilityType: "scenario-driven-capability.v2",
    capabilityId: capability.capabilityId,
    ...(capability.name ? { name: capability.name } : {}),
    purpose: `${capability.userStory.actor} can ${capability.userStory.intent} so that ${capability.userStory.outcome}`,
    consumer: { actor: capability.experience?.actor || capability.userStory.actor },
    interfaces: capability.interfaces || [],
    scenarios: capability.scenarios.map((scenario) => adaptScenarioV1ToV2(scenario, capability)),
    compatibility: { sourceVersion: "v1", derivation: "legacy-derived" }
  };
}

function adaptScenarioV2ToKernelV1(scenario) {
  return {
    scenarioId: scenario.scenarioId,
    ...(scenario.name ? { name: scenario.name } : {}),
    ...(scenario.description ? { description: scenario.description } : {}),
    input: scenario.input,
    event: {
      eventId: scenario.event.eventId,
      executionAuthorityId: scenario.event.executionAuthorityId,
      ...(scenario.event.executionAuthorityVersion
        ? { executionAuthorityVersion: scenario.event.executionAuthorityVersion }
        : {}),
      ...(scenario.event.executionAuthorityDigest
        ? { executionAuthorityDigest: scenario.event.executionAuthorityDigest }
        : {})
    },
    outcome: {
      outcomeId: scenario.outcome.outcomeId,
      contract: scenario.outcome.evidence.contract,
      experience: { statement: scenario.outcome.experience.promise },
      ...(scenario.outcome.semanticType ? { semanticType: scenario.outcome.semanticType } : {}),
      ...(scenario.outcome.terminal !== undefined ? { terminal: scenario.outcome.terminal } : {})
    }
  };
}

module.exports = { adaptV1CapabilityToV2, adaptScenarioV1ToV2, adaptScenarioV2ToKernelV1 };
