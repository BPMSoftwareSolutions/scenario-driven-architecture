"use strict";

class ConformanceSliceResult {
  constructor(dimension, findings = [], evidence = {}) {
    this.dimension = dimension;
    this.disposition = findings.length === 0 ? "CONFORMING" : "NON_CONFORMING";
    this.findings = Object.freeze([...findings]);
    this.evidence = Object.freeze({ ...evidence });
    Object.freeze(this);
  }
}

class ExpectedScenarioExecution {
  constructor({ scenarioId, steps, expectedTransitionId = null }) {
    this.scenarioId = scenarioId;
    this.steps = Object.freeze([...steps]);
    this.expectedTransitionId = expectedTransitionId;
    Object.freeze(this);
  }
}

class ExpectedExecutionTrace {
  constructor({ capabilityId, rootScenarioId, scenarios }) {
    this.capabilityId = capabilityId;
    this.rootScenarioId = rootScenarioId;
    this.scenarios = Object.freeze([...scenarios]);
    Object.freeze(this);
  }
}

class CapabilityClosure {
  constructor(slices) {
    this.feature = slices.feature;
    this.scenarios = slices.scenarios;
    this.contracts = slices.contracts;
    this.executionAuthorities = slices.executionAuthorities;
    this.transitions = slices.transitions;
    this.projection = slices.projection;
    this.telemetry = slices.telemetry;
    this.behavior = slices.behavior;
    Object.freeze(this);
  }
}

class ConformanceResult {
  constructor({ capabilityId, closure, expectedTelemetry }) {
    this.capabilityId = capabilityId;
    this.closure = closure;
    this.expectedTelemetry = expectedTelemetry;
    this.findings = Object.freeze(
      Object.values(closure).flatMap((slice) => slice.findings)
    );
    this.disposition = this.findings.length === 0 ? "CONFORMING" : "NON_CONFORMING";
    Object.freeze(this);
  }
}

module.exports = {
  ConformanceSliceResult,
  ExpectedScenarioExecution,
  ExpectedExecutionTrace,
  CapabilityClosure,
  ConformanceResult
};
