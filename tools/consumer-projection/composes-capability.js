#!/usr/bin/env node
"use strict";

/**
 * Composes canonical Capability JSON (capability.schema.json) from
 * already-projected scenarios/transitions plus capability-level
 * authority a human supplies directly (capabilityId, userStory,
 * rootScenarioId — there is no mechanical way to derive a user story
 * from structure, so this is never inferred).
 *
 * scenarios[] embeds each full projected Scenario inline — satisfying
 * capability.schema.json's oneOf[Scenario, {scenarioId}] via its first
 * branch, since composition already has the full scenario in hand and a
 * bare-reference entry would just defer resolution to nowhere.
 */

const CAPABILITY_TYPE = "scenario-driven-capability.v1";

function composeCapability(authority, projectedScenarios, projectedTransitions) {
  const capability = {
    capabilityType: CAPABILITY_TYPE,
    capabilityId: authority.capabilityId,
    userStory: authority.userStory,
    scenarios: projectedScenarios
  };
  if (projectedTransitions && projectedTransitions.length > 0) {
    capability.transitions = projectedTransitions;
  }
  if (authority.rootScenarioId) capability.rootScenarioId = authority.rootScenarioId;
  if (authority.name) capability.name = authority.name;
  if (authority.mode) capability.mode = authority.mode;
  if (authority.experience) capability.experience = authority.experience;
  return capability;
}

module.exports = { composeCapability, CAPABILITY_TYPE };
