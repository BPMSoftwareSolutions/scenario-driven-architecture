import type { Scenario } from "../../src/contracts/index.js";

// Projected from kernel/schemas/scenario-execution-vector-fixture.schema.json
// and scenario-execution-vector-expectation.schema.json.

export interface AdmissionBehavior {
  outcome: "admit" | "reject";
  admittedValue?: unknown;
}

export interface ExecutionBehavior {
  outcome: "succeed" | "throw";
  candidateOutcome?: unknown;
}

export interface ExecutionVectorFixture {
  fixtureId: string;
  expectationId: string;
  description?: string;
  scenario: Scenario;
  input: unknown;
  admitInput: AdmissionBehavior;
  executeEventAuthority?: ExecutionBehavior;
  admitOutcome?: AdmissionBehavior;
}

export interface ExecutionVectorExpectation {
  expectationId: string;
  fixtureId: string;
  expected: {
    disposition: string;
  };
}
