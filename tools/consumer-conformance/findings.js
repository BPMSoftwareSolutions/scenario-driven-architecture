"use strict";

class ConformanceFinding {
  constructor(code, message, context = {}) {
    this.code = code;
    this.message = message;
    this.context = Object.freeze({ ...context });
    Object.freeze(this);
  }
}

class MissingExecutionAuthorityFinding extends ConformanceFinding {
  constructor(scenarioId, expectedAuthorityId) {
    super("MISSING_EXECUTION_AUTHORITY", "Scenario event has no execution authority.", { scenarioId, expectedAuthorityId });
  }
}

class TransitionContractMismatchFinding extends ConformanceFinding {
  constructor(transitionId, endpoint, declared, actual) {
    super("TRANSITION_CONTRACT_MISMATCH", "Transition contract does not match its scenario endpoint.", {
      transitionId, endpoint, declared, actual
    });
  }
}

class MissingBindingAuthorityFinding extends ConformanceFinding {
  constructor(transitionId, bindingAuthorityId = null) {
    super("MISSING_BINDING_AUTHORITY", "A cross-contract transition must resolve an admitted projection authority.", {
      transitionId, bindingAuthorityId
    });
  }
}

class FeatureIntentMismatchFinding extends ConformanceFinding {
  constructor(scenarioId, field, intended, authoritative) {
    super("FEATURE_INTENT_MISMATCH", "Gherkin intent does not tie out to scenario authority.", {
      scenarioId, field, intended, authoritative
    });
  }
}

class MissingScenarioFinding extends ConformanceFinding {
  constructor(scenarioId, relationship) {
    super("MISSING_SCENARIO", "A semantic relationship references an unknown scenario.", { scenarioId, relationship });
  }
}

class DuplicateIdentityFinding extends ConformanceFinding {
  constructor(identityKind, identity) {
    super("DUPLICATE_SEMANTIC_IDENTITY", "A semantic identity must be unique within its authority scope.", {
      identityKind, identity
    });
  }
}

class ExecutionAuthorityOwnershipFinding extends ConformanceFinding {
  constructor(authorityId, expectedScenarioId, owningScenarioId) {
    super("EXECUTION_AUTHORITY_OWNERSHIP_MISMATCH", "Execution authority is owned by a different scenario.", {
      authorityId, expectedScenarioId, owningScenarioId
    });
  }
}

class ProjectionContractMismatchFinding extends ConformanceFinding {
  constructor(transitionId, projectionId) {
    super("PROJECTION_CONTRACT_MISMATCH", "Projection authority does not connect the transition's contracts.", {
      transitionId, projectionId
    });
  }
}

class TelemetryMismatchFinding extends ConformanceFinding {
  constructor(executionId, reason) {
    super("TELEMETRY_MISMATCH", "Observed execution does not conform to expected telemetry.", { executionId, reason });
  }
}

class BehavioralClosureFinding extends ConformanceFinding {
  constructor(code, message, context) {
    super(code, message, context);
  }
}

module.exports = {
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
};
