#!/usr/bin/env node
"use strict";

/**
 * Projects canonical ScenarioTransition JSON (scenario-transition.schema.json)
 * from explicit semantic graph authority — never inferred from scenario
 * shape or naming. The authority format:
 *
 *   {
 *     "transitions": [
 *       {
 *         "transitionId": "...",
 *         "from": { "scenarioId": "...", "outcomeId": "..." },
 *         "to": { "scenarioId": "...", "inputId": "..." },
 *         "semanticProgress": "narrowing" | "termination",
 *         "bindingAuthorityId": "..."   // optional — see
 *                                       // kernel/semantic-authority/transitions/
 *                                       // binding-authority.semantic-authority.json
 *       }
 *     ]
 *   }
 *
 * declares only WHICH outcome binds to WHICH input and how — the human
 * decision this project has always treated as semantic authority no
 * projector should invent. What IS mechanical, and what this module
 * does: resolving from.contractId/to.contractId by cross-referencing the
 * already-projected scenarios (scenario-transition.schema.json requires
 * them, but they are never independent authoring input — they are
 * exactly the contract IDs already declared on the referenced scenario's
 * own outcome/input, and restating them by hand would be a second,
 * driftable copy of the same fact).
 *
 * Cross-checks that from.outcomeId/to.inputId actually match the
 * referenced scenario's real outcome/input identity — a referential
 * integrity check in the same spirit as the kernel's own K006E
 * (fixture/expectation pairing), catching an authoring mistake instead
 * of silently projecting a transition to a nonexistent outcome/input.
 */

function projectTransitionsFromSemanticGraph(authority, projectedScenariosById) {
  const transitions = authority.transitions || [];
  return transitions.map((declared) => projectTransition(declared, projectedScenariosById));
}

function projectTransition(declared, projectedScenariosById) {
  const fromScenario = projectedScenariosById[declared.from.scenarioId];
  if (!fromScenario) {
    throw new Error(
      `Transition "${declared.transitionId}" references from.scenarioId "${declared.from.scenarioId}", which was not among the projected scenarios.`
    );
  }
  if (fromScenario.outcome.outcomeId !== declared.from.outcomeId) {
    throw new Error(
      `Transition "${declared.transitionId}"'s from.outcomeId "${declared.from.outcomeId}" does not match scenario "${declared.from.scenarioId}"'s actual outcome "${fromScenario.outcome.outcomeId}".`
    );
  }

  const toScenario = projectedScenariosById[declared.to.scenarioId];
  if (!toScenario) {
    throw new Error(
      `Transition "${declared.transitionId}" references to.scenarioId "${declared.to.scenarioId}", which was not among the projected scenarios.`
    );
  }
  if (toScenario.input.inputId !== declared.to.inputId) {
    throw new Error(
      `Transition "${declared.transitionId}"'s to.inputId "${declared.to.inputId}" does not match scenario "${declared.to.scenarioId}"'s actual input "${toScenario.input.inputId}".`
    );
  }

  const transition = {
    transitionId: declared.transitionId,
    from: {
      scenarioId: declared.from.scenarioId,
      outcomeId: declared.from.outcomeId,
      contractId: fromScenario.outcome.contract.contractId
    },
    to: {
      scenarioId: declared.to.scenarioId,
      inputId: declared.to.inputId,
      contractId: toScenario.input.contract.contractId
    },
    semanticProgress: declared.semanticProgress
  };
  if (declared.bindingAuthorityId) transition.bindingAuthorityId = declared.bindingAuthorityId;
  return transition;
}

module.exports = { projectTransitionsFromSemanticGraph };
