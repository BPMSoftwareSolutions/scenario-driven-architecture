"use strict";

/**
 * Semantic objects are immutable views of authority, identity, relationships,
 * observations, and proof results. Runtime mechanics remain in the kernel.
 */

function freezeList(values) {
  return Object.freeze([...values]);
}

class FeatureScenarioIntent {
  constructor({ scenarioId, inputId, eventId, outcomeId, gherkin }) {
    this.scenarioId = scenarioId;
    this.inputId = inputId;
    this.eventId = eventId;
    this.outcomeId = outcomeId;
    this.gherkin = Object.freeze({ ...gherkin });
    Object.freeze(this);
  }
}

class FeatureIntent {
  constructor({ featureId, userStory, scenarios }) {
    this.featureId = featureId;
    this.userStory = Object.freeze({ ...userStory });
    this.scenarios = freezeList(scenarios);
    Object.freeze(this);
  }
}

class ScenarioInput {
  constructor({ inputId, contract }) {
    this.inputId = inputId;
    this.contract = Object.freeze({ ...contract });
    Object.freeze(this);
  }
}

class ScenarioEvent {
  constructor({ eventId, executionAuthorityId }) {
    this.eventId = eventId;
    this.executionAuthorityId = executionAuthorityId;
    Object.freeze(this);
  }
}

class ScenarioOutcome {
  constructor({ outcomeId, contract, terminal = false }) {
    this.outcomeId = outcomeId;
    this.contract = Object.freeze({ ...contract });
    this.terminal = terminal;
    Object.freeze(this);
  }
}

class ScenarioAuthority {
  constructor({ scenarioId, input, event, outcome, gherkin = null }) {
    this.scenarioId = scenarioId;
    this.input = new ScenarioInput(input);
    this.event = new ScenarioEvent(event);
    this.outcome = new ScenarioOutcome(outcome);
    this.gherkin = gherkin ? Object.freeze({ ...gherkin }) : null;
    Object.freeze(this);
  }
}

class ScenarioEndpoint {
  constructor({ scenarioId, semanticStateId, contract }) {
    this.scenarioId = scenarioId;
    this.semanticStateId = semanticStateId;
    this.contract = Object.freeze({ ...contract });
    Object.freeze(this);
  }
}

class TransitionAuthority {
  constructor({ transitionId, from, to, bindingAuthorityId = null, semanticProgress }) {
    this.transitionId = transitionId;
    this.from = new ScenarioEndpoint(from);
    this.to = new ScenarioEndpoint(to);
    this.bindingAuthorityId = bindingAuthorityId;
    this.semanticProgress = semanticProgress;
    Object.freeze(this);
  }
}

class ExecutionOperation {
  constructor(kind) {
    this.kind = kind;
  }
}

class InvokeScenarioOperation extends ExecutionOperation {
  constructor(scenarioId) {
    super("invoke-scenario");
    this.scenarioId = scenarioId;
    Object.freeze(this);
  }
}

class InvokePortOperation extends ExecutionOperation {
  constructor(portId) {
    super("invoke-port");
    this.portId = portId;
    Object.freeze(this);
  }
}

class ProjectStateOperation extends ExecutionOperation {
  constructor(projectionId) {
    super("project-state");
    this.projectionId = projectionId;
    Object.freeze(this);
  }
}

function executionOperation(authority) {
  switch (authority.kind) {
    case "invoke-scenario": return new InvokeScenarioOperation(authority.scenarioId);
    case "invoke-port": return new InvokePortOperation(authority.portId);
    case "project-state": return new ProjectStateOperation(authority.projectionId);
    default: throw new Error(`Unknown execution operation kind '${authority.kind}'.`);
  }
}

class ExecutionAuthority {
  constructor({ id, owningScenarioId, operations }) {
    this.id = id;
    this.owningScenarioId = owningScenarioId;
    this.operations = freezeList(operations.map(executionOperation));
    Object.freeze(this);
  }
}

class ProjectionAuthority {
  constructor({ id, inputContract, outputContract, kind }) {
    this.id = id;
    this.inputContract = Object.freeze({ ...inputContract });
    this.outputContract = Object.freeze({ ...outputContract });
    this.kind = kind;
    Object.freeze(this);
  }
}

class TelemetryAuthority {
  constructor({ executionVector, observations = [] }) {
    this.executionVector = Object.freeze({
      ...executionVector,
      steps: freezeList(executionVector.steps.map((step) => Object.freeze({ ...step })))
    });
    this.observations = freezeList(observations.map((observation) => Object.freeze({ ...observation })));
    Object.freeze(this);
  }
}

class CapabilityAuthority {
  constructor({ id, feature, rootScenarioId, scenarios, transitions, executionAuthorities, projectionAuthorities, telemetry }) {
    this.id = id;
    this.feature = feature;
    this.rootScenarioId = rootScenarioId;
    this.scenarios = freezeList(scenarios);
    this.transitions = freezeList(transitions);
    this.executionAuthorities = freezeList(executionAuthorities);
    this.projectionAuthorities = freezeList(projectionAuthorities);
    this.telemetry = telemetry;
    Object.freeze(this);
  }
}

class ConsumerWorkspace {
  constructor({ id, kernel, capabilities, governance }) {
    this.id = id;
    this.kernel = Object.freeze({ ...kernel });
    this.capabilities = freezeList(capabilities);
    this.governance = Object.freeze({ ...governance });
    Object.freeze(this);
  }

  queryConformance(capabilityId, options = {}) {
    const { ConformanceQuery } = require("./conformance-query");
    return new ConformanceQuery({ workspace: this, capabilityId, ...options }).evaluate();
  }
}

module.exports = {
  ConsumerWorkspace,
  CapabilityAuthority,
  FeatureIntent,
  FeatureScenarioIntent,
  ScenarioAuthority,
  ScenarioInput,
  ScenarioEvent,
  ScenarioOutcome,
  TransitionAuthority,
  ScenarioEndpoint,
  ExecutionAuthority,
  ExecutionOperation,
  InvokeScenarioOperation,
  InvokePortOperation,
  ProjectStateOperation,
  ProjectionAuthority,
  TelemetryAuthority
};
