"use strict";

const { evaluateExecutionClosure } = require("../conformance/validates-execution-closure");
const { ConformanceSliceResult, ExpectedScenarioExecution, ExpectedExecutionTrace } = require("./conformance-result");
const {
  ConformanceFinding,
  MissingExecutionAuthorityFinding,
  TransitionContractMismatchFinding,
  MissingBindingAuthorityFinding,
  FeatureIntentMismatchFinding,
  MissingScenarioFinding,
  DuplicateIdentityFinding,
  ExecutionAuthorityOwnershipFinding,
  ProjectionContractMismatchFinding,
  TelemetryMismatchFinding,
  BehavioralClosureFinding
} = require("./findings");

function duplicates(values) {
  const seen = new Set();
  const repeated = new Set();
  for (const value of values) seen.has(value) ? repeated.add(value) : seen.add(value);
  return [...repeated];
}

function scenarioIndex(capability) {
  return new Map(capability.scenarios.map((scenario) => [scenario.scenarioId, scenario]));
}

class FeatureClosureEvaluator {
  evaluate(_workspace, capability) {
    const findings = [];
    const scenarios = scenarioIndex(capability);
    for (const intent of capability.feature.scenarios) {
      const authority = scenarios.get(intent.scenarioId);
      if (!authority) {
        findings.push(new MissingScenarioFinding(intent.scenarioId, "feature-intent"));
        continue;
      }
      for (const [field, intended, authoritative] of [
        ["inputId", intent.inputId, authority.input.inputId],
        ["eventId", intent.eventId, authority.event.eventId],
        ["outcomeId", intent.outcomeId, authority.outcome.outcomeId],
        ["given", intent.gherkin.given, authority.gherkin?.given?.text],
        ["when", intent.gherkin.when, authority.gherkin?.when?.text],
        ["then", intent.gherkin.then, authority.gherkin?.then?.text]
      ]) {
        if (intended !== authoritative) {
          findings.push(new FeatureIntentMismatchFinding(intent.scenarioId, field, intended, authoritative));
        }
      }
    }
    const intentIds = new Set(capability.feature.scenarios.map((scenario) => scenario.scenarioId));
    for (const scenario of capability.scenarios) {
      if (!intentIds.has(scenario.scenarioId)) {
        findings.push(new FeatureIntentMismatchFinding(scenario.scenarioId, "scenario", null, scenario.scenarioId));
      }
    }
    return new ConformanceSliceResult("feature", findings, {
      featureId: capability.feature.featureId,
      intendedScenarioCount: capability.feature.scenarios.length
    });
  }
}

class ScenarioClosureEvaluator {
  evaluate(_workspace, capability) {
    const findings = [];
    for (const id of duplicates(capability.scenarios.map((scenario) => scenario.scenarioId))) {
      findings.push(new DuplicateIdentityFinding("scenario", id));
    }
    for (const [kind, ids] of [
      ["input", capability.scenarios.map((scenario) => scenario.input.inputId)],
      ["event", capability.scenarios.map((scenario) => scenario.event.eventId)],
      ["outcome", capability.scenarios.map((scenario) => scenario.outcome.outcomeId)]
    ]) {
      for (const id of duplicates(ids)) findings.push(new DuplicateIdentityFinding(kind, id));
    }
    if (!scenarioIndex(capability).has(capability.rootScenarioId)) {
      findings.push(new MissingScenarioFinding(capability.rootScenarioId, "root-scenario"));
    }
    return new ConformanceSliceResult("scenarios", findings, {
      rootScenarioId: capability.rootScenarioId,
      scenarioIds: capability.scenarios.map((scenario) => scenario.scenarioId)
    });
  }
}

class ContractClosureEvaluator {
  evaluate(_workspace, capability) {
    const findings = [];
    for (const scenario of capability.scenarios) {
      if (!scenario.input.contract.contractId) {
        findings.push(new ConformanceFinding("MISSING_INPUT_CONTRACT", "Scenario input has no contract.", {
          scenarioId: scenario.scenarioId
        }));
      }
      if (!scenario.outcome.contract.contractId) {
        findings.push(new ConformanceFinding("MISSING_OUTCOME_CONTRACT", "Scenario outcome has no contract.", {
          scenarioId: scenario.scenarioId
        }));
      }
    }
    return new ConformanceSliceResult("contracts", findings, {
      contractIds: [...new Set(capability.scenarios.flatMap((scenario) => [
        scenario.input.contract.contractId,
        scenario.outcome.contract.contractId
      ]))]
    });
  }
}

class ExecutionAuthorityClosureEvaluator {
  evaluate(_workspace, capability) {
    const findings = [];
    const authorities = new Map(capability.executionAuthorities.map((authority) => [authority.id, authority]));
    for (const id of duplicates(capability.executionAuthorities.map((authority) => authority.id))) {
      findings.push(new DuplicateIdentityFinding("execution-authority", id));
    }
    const scenarios = scenarioIndex(capability);
    const projections = new Set(capability.projectionAuthorities.map((projection) => projection.id));
    for (const scenario of capability.scenarios) {
      const authority = authorities.get(scenario.event.executionAuthorityId);
      if (!authority) {
        findings.push(new MissingExecutionAuthorityFinding(scenario.scenarioId, scenario.event.executionAuthorityId));
        continue;
      }
      if (authority.owningScenarioId !== scenario.scenarioId) {
        findings.push(new ExecutionAuthorityOwnershipFinding(
          authority.id, scenario.scenarioId, authority.owningScenarioId
        ));
      }
      for (const operation of authority.operations) {
        if (operation.kind === "invoke-scenario" && !scenarios.has(operation.scenarioId)) {
          findings.push(new MissingScenarioFinding(operation.scenarioId, `execution-authority:${authority.id}`));
        }
        if (operation.kind === "project-state" && !projections.has(operation.projectionId)) {
          findings.push(new ConformanceFinding("MISSING_PROJECTION_AUTHORITY", "Execution operation references an unknown projection.", {
            authorityId: authority.id, projectionId: operation.projectionId
          }));
        }
      }
    }
    return new ConformanceSliceResult("executionAuthorities", findings, {
      authorityIds: capability.executionAuthorities.map((authority) => authority.id)
    });
  }
}

class TransitionClosureEvaluator {
  evaluate(_workspace, capability) {
    const findings = [];
    const scenarios = scenarioIndex(capability);
    for (const id of duplicates(capability.transitions.map((transition) => transition.transitionId))) {
      findings.push(new DuplicateIdentityFinding("transition", id));
    }
    for (const transition of capability.transitions) {
      const from = scenarios.get(transition.from.scenarioId);
      const to = scenarios.get(transition.to.scenarioId);
      if (!from) findings.push(new MissingScenarioFinding(transition.from.scenarioId, `transition:${transition.transitionId}:from`));
      if (!to) findings.push(new MissingScenarioFinding(transition.to.scenarioId, `transition:${transition.transitionId}:to`));
      if (from) {
        if (transition.from.semanticStateId !== from.outcome.outcomeId) {
          findings.push(new ConformanceFinding("TRANSITION_ENDPOINT_MISMATCH", "Transition source does not identify its scenario outcome.", {
            transitionId: transition.transitionId, endpoint: "from"
          }));
        }
        if (transition.from.contract.contractId !== from.outcome.contract.contractId) {
          findings.push(new TransitionContractMismatchFinding(
            transition.transitionId, "from", transition.from.contract.contractId, from.outcome.contract.contractId
          ));
        }
      }
      if (to) {
        if (transition.to.semanticStateId !== to.input.inputId) {
          findings.push(new ConformanceFinding("TRANSITION_ENDPOINT_MISMATCH", "Transition target does not identify its scenario input.", {
            transitionId: transition.transitionId, endpoint: "to"
          }));
        }
        if (transition.to.contract.contractId !== to.input.contract.contractId) {
          findings.push(new TransitionContractMismatchFinding(
            transition.transitionId, "to", transition.to.contract.contractId, to.input.contract.contractId
          ));
        }
      }
      if (transition.from.contract.contractId !== transition.to.contract.contractId && !transition.bindingAuthorityId) {
        findings.push(new MissingBindingAuthorityFinding(transition.transitionId));
      }
    }
    return new ConformanceSliceResult("transitions", findings, {
      transitionIds: capability.transitions.map((transition) => transition.transitionId)
    });
  }
}

class ProjectionClosureEvaluator {
  evaluate(_workspace, capability) {
    const findings = [];
    const projections = new Map(capability.projectionAuthorities.map((authority) => [authority.id, authority]));
    for (const id of duplicates(capability.projectionAuthorities.map((authority) => authority.id))) {
      findings.push(new DuplicateIdentityFinding("projection-authority", id));
    }
    for (const transition of capability.transitions) {
      if (transition.from.contract.contractId === transition.to.contract.contractId) continue;
      const projection = projections.get(transition.bindingAuthorityId);
      if (!projection) {
        findings.push(new MissingBindingAuthorityFinding(transition.transitionId, transition.bindingAuthorityId));
      } else if (
        projection.inputContract.contractId !== transition.from.contract.contractId ||
        projection.outputContract.contractId !== transition.to.contract.contractId
      ) {
        findings.push(new ProjectionContractMismatchFinding(transition.transitionId, projection.id));
      }
    }
    return new ConformanceSliceResult("projection", findings, {
      projectionAuthorityIds: capability.projectionAuthorities.map((authority) => authority.id)
    });
  }
}

function expectedTelemetry(capability) {
  const steps = capability.telemetry.executionVector.steps.map((step) => step.stepId);
  return new ExpectedExecutionTrace({
    capabilityId: capability.id,
    rootScenarioId: capability.rootScenarioId,
    scenarios: capability.scenarios.map((scenario) => {
      const transition = capability.transitions.find((candidate) => candidate.from.scenarioId === scenario.scenarioId);
      return new ExpectedScenarioExecution({
        scenarioId: scenario.scenarioId,
        steps,
        expectedTransitionId: transition?.transitionId || null
      });
    })
  });
}

class TelemetryClosureEvaluator {
  evaluate(_workspace, capability) {
    const findings = [];
    const observationsByExecution = new Map();
    for (const observation of capability.telemetry.observations) {
      if (!observationsByExecution.has(observation.executionId)) observationsByExecution.set(observation.executionId, []);
      observationsByExecution.get(observation.executionId).push(observation);
    }
    for (const [executionId, observations] of observationsByExecution) {
      const verdict = evaluateExecutionClosure(observations);
      if (!verdict.conforming) findings.push(new TelemetryMismatchFinding(executionId, verdict.reason));
    }

    // Per-execution closure proves vector order. This second pass proves the
    // executions themselves form a lineage admitted by the scenario graph.
    const executions = new Map(
      [...observationsByExecution].map(([executionId, observations]) => [executionId, observations[0]])
    );
    for (const [executionId, observation] of executions) {
      const parentExecutionId = observation.parentExecutionId ?? null;
      if (parentExecutionId === null) {
        if (observation.rootExecutionId !== executionId || observation.scenarioId !== capability.rootScenarioId) {
          findings.push(new TelemetryMismatchFinding(
            executionId,
            `ROOT_EXECUTION_MISMATCH: root execution must execute '${capability.rootScenarioId}' and identify itself as rootExecutionId`
          ));
        }
        continue;
      }
      const parent = executions.get(parentExecutionId);
      if (!parent) {
        findings.push(new TelemetryMismatchFinding(
          executionId,
          `MISSING_PARENT_EXECUTION: parent execution '${parentExecutionId}' is absent from the observed trace`
        ));
        continue;
      }
      if (parent.rootExecutionId !== observation.rootExecutionId) {
        findings.push(new TelemetryMismatchFinding(
          executionId,
          `ROOT_LINEAGE_MISMATCH: parent '${parentExecutionId}' belongs to a different root execution`
        ));
      }
      const admittedTransition = capability.transitions.some((transition) =>
        transition.from.scenarioId === parent.scenarioId && transition.to.scenarioId === observation.scenarioId
      );
      if (!admittedTransition) {
        findings.push(new TelemetryMismatchFinding(
          executionId,
          `UNADMITTED_SCENARIO_TRANSITION: no transition admits '${parent.scenarioId}' -> '${observation.scenarioId}'`
        ));
      }
    }
    return new ConformanceSliceResult("telemetry", findings, {
      expected: expectedTelemetry(capability),
      observedExecutionIds: [...observationsByExecution.keys()]
    });
  }
}

class BehavioralClosureEvaluator {
  evaluate(_workspace, capability) {
    const findings = [];
    const scenarios = scenarioIndex(capability);
    const reachable = new Set();
    const pending = scenarios.has(capability.rootScenarioId) ? [capability.rootScenarioId] : [];
    while (pending.length > 0) {
      const scenarioId = pending.shift();
      if (reachable.has(scenarioId)) continue;
      reachable.add(scenarioId);
      for (const transition of capability.transitions.filter((candidate) => candidate.from.scenarioId === scenarioId)) {
        if (scenarios.has(transition.to.scenarioId)) pending.push(transition.to.scenarioId);
      }
    }
    for (const scenario of capability.scenarios) {
      if (!reachable.has(scenario.scenarioId)) {
        findings.push(new BehavioralClosureFinding(
          "UNREACHABLE_SCENARIO",
          "Scenario is not reachable from the capability root.",
          { scenarioId: scenario.scenarioId }
        ));
      }
      const outgoing = capability.transitions.filter((transition) => transition.from.scenarioId === scenario.scenarioId);
      if (!scenario.outcome.terminal && outgoing.length === 0) {
        findings.push(new BehavioralClosureFinding(
          "OPEN_BEHAVIORAL_PATH",
          "A non-terminal scenario has no governed transition.",
          { scenarioId: scenario.scenarioId }
        ));
      }
      if (scenario.outcome.terminal && outgoing.length > 0) {
        findings.push(new BehavioralClosureFinding(
          "TERMINAL_SCENARIO_HAS_TRANSITION",
          "A terminal scenario must not have an outgoing transition.",
          { scenarioId: scenario.scenarioId }
        ));
      }
    }
    return new ConformanceSliceResult("behavior", findings, { reachableScenarioIds: [...reachable] });
  }
}

module.exports = {
  FeatureClosureEvaluator,
  ScenarioClosureEvaluator,
  ContractClosureEvaluator,
  ExecutionAuthorityClosureEvaluator,
  TransitionClosureEvaluator,
  ProjectionClosureEvaluator,
  TelemetryClosureEvaluator,
  BehavioralClosureEvaluator,
  expectedTelemetry
};
