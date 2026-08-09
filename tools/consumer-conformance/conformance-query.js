"use strict";

const { CapabilityClosure, ConformanceResult } = require("./conformance-result");
const {
  FeatureClosureEvaluator,
  ScenarioClosureEvaluator,
  ContractClosureEvaluator,
  ExecutionAuthorityClosureEvaluator,
  TransitionClosureEvaluator,
  ProjectionClosureEvaluator,
  TelemetryClosureEvaluator,
  BehavioralClosureEvaluator,
  expectedTelemetry
} = require("./evaluators");

const DEFAULT_EVALUATORS = Object.freeze({
  feature: new FeatureClosureEvaluator(),
  scenarios: new ScenarioClosureEvaluator(),
  contracts: new ContractClosureEvaluator(),
  executionAuthorities: new ExecutionAuthorityClosureEvaluator(),
  transitions: new TransitionClosureEvaluator(),
  projection: new ProjectionClosureEvaluator(),
  telemetry: new TelemetryClosureEvaluator(),
  behavior: new BehavioralClosureEvaluator()
});

class ConformanceQuery {
  constructor({ workspace, capabilityId, evaluators = DEFAULT_EVALUATORS }) {
    this.workspace = workspace;
    this.capabilityId = capabilityId;
    this.evaluators = evaluators;
  }

  evaluate() {
    const capability = this.workspace.capabilities.find((candidate) => candidate.id === this.capabilityId);
    if (!capability) {
      throw new Error(`Capability '${this.capabilityId}' is not owned by consumer workspace '${this.workspace.id}'.`);
    }
    const slices = Object.fromEntries(
      Object.entries(this.evaluators).map(([name, evaluator]) => [name, evaluator.evaluate(this.workspace, capability)])
    );
    return new ConformanceResult({
      capabilityId: capability.id,
      closure: new CapabilityClosure(slices),
      expectedTelemetry: expectedTelemetry(capability)
    });
  }
}

module.exports = { ConformanceQuery, DEFAULT_EVALUATORS };
