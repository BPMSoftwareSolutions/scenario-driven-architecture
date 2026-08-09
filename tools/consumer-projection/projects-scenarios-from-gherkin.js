#!/usr/bin/env node
"use strict";

/**
 * Projects canonical Scenario JSON (scenario.schema.json) from
 * annotated Gherkin — see parses-annotated-gherkin.js for the annotation
 * convention. Purely mechanical: every field on the projected Scenario
 * traces directly to a tag value or step text a human wrote. No domain
 * inference, no defaults invented beyond what the tag convention itself
 * declares (see that module's own doc comment for the two documented
 * simplifications: single Given/When/Then, mechanical semanticRef
 * derivation).
 */

const { parseAnnotatedGherkin } = require("./parses-annotated-gherkin");

function projectScenario(parsed) {
  const scenarioId = parsed.tags.scenario;
  const scenario = {
    scenarioId,
    input: {
      inputId: parsed.tags.input,
      contract: { contractId: parsed.tags["input-contract"] }
    },
    event: {
      eventId: parsed.tags.event,
      executionAuthorityId: parsed.tags["event-authority"]
    },
    outcome: {
      outcomeId: parsed.tags.outcome,
      contract: { contractId: parsed.tags["outcome-contract"] },
      experience: { statement: parsed.then }
    },
    gherkin: {
      given: { semanticRef: `${scenarioId}.given`, text: parsed.given },
      when: { semanticRef: `${scenarioId}.when`, text: parsed.when },
      then: { semanticRef: `${scenarioId}.then`, text: parsed.then }
    }
  };
  if (parsed.name) scenario.name = parsed.name;
  if (parsed.tags["outcome-terminal"] === true) scenario.outcome.terminal = true;
  return scenario;
}

function projectScenariosFromGherkin(source) {
  return parseAnnotatedGherkin(source).map(projectScenario);
}

module.exports = { projectScenariosFromGherkin, projectScenario };
