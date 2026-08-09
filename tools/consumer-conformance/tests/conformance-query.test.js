"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {
  FileSystemAuthorityRepository,
  ConsumerWorkspace,
  CapabilityAuthority
} = require("..");

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const EXAMPLE_ROOT = path.join(REPO_ROOT, "examples", "generic-capability");

function loadWorkspace(options) {
  return new FileSystemAuthorityRepository().loadConsumerWorkspace(EXAMPLE_ROOT, options);
}

function replaceCapability(workspace, changes) {
  const original = workspace.capabilities[0];
  const capability = new CapabilityAuthority({
    id: original.id,
    feature: original.feature,
    rootScenarioId: original.rootScenarioId,
    scenarios: original.scenarios,
    transitions: original.transitions,
    executionAuthorities: original.executionAuthorities,
    projectionAuthorities: original.projectionAuthorities,
    telemetry: original.telemetry,
    ...changes
  });
  return new ConsumerWorkspace({
    id: workspace.id,
    kernel: workspace.kernel,
    capabilities: [capability],
    governance: workspace.governance
  });
}

test("loads one canonical consumer authority graph and proves every closure", () => {
  const workspace = loadWorkspace();
  const result = workspace.queryConformance("capability-a");

  assert.equal(result.disposition, "CONFORMING");
  assert.deepEqual(Object.keys(result.closure), [
    "feature",
    "scenarios",
    "contracts",
    "executionAuthorities",
    "transitions",
    "projection",
    "telemetry",
    "behavior"
  ]);
  assert.ok(Object.values(result.closure).every((slice) => slice.disposition === "CONFORMING"));
  assert.equal(result.expectedTelemetry.rootScenarioId, "scenario-a");
  assert.deepEqual(
    result.expectedTelemetry.scenarios.map((scenario) => [scenario.scenarioId, scenario.expectedTransitionId]),
    [["scenario-a", "transition-a-to-b"], ["scenario-b", null]]
  );
  assert.deepEqual(result.expectedTelemetry.scenarios[0].steps, [
    "admit-input",
    "resolve-event-authority",
    "execute-event-authority",
    "admit-outcome",
    "resolve-disposition"
  ]);
});

test("missing execution authority is a typed, deterministic finding", () => {
  const workspace = loadWorkspace();
  const altered = replaceCapability(workspace, {
    executionAuthorities: workspace.capabilities[0].executionAuthorities.slice(1)
  });
  const result = altered.queryConformance("capability-a");

  assert.equal(result.disposition, "NON_CONFORMING");
  assert.equal(result.closure.executionAuthorities.disposition, "NON_CONFORMING");
  const finding = result.closure.executionAuthorities.findings[0];
  assert.equal(finding.constructor.name, "MissingExecutionAuthorityFinding");
  assert.equal(finding.code, "MISSING_EXECUTION_AUTHORITY");
  assert.equal(finding.message, "Scenario event has no execution authority.");
  assert.deepEqual(finding.context, {
    scenarioId: "scenario-a",
    expectedAuthorityId: "event-a-authority.v1"
  });
});

test("projection closure proves the binding authority joins both transition contracts", () => {
  const workspace = loadWorkspace();
  const altered = replaceCapability(workspace, { projectionAuthorities: [] });
  const result = altered.queryConformance("capability-a");

  assert.equal(result.closure.transitions.disposition, "CONFORMING");
  assert.equal(result.closure.projection.disposition, "NON_CONFORMING");
  assert.equal(result.closure.projection.findings[0].code, "MISSING_BINDING_AUTHORITY");
  assert.equal(result.closure.projection.findings[0].context.transitionId, "transition-a-to-b");
});

test("observed telemetry is compared with the canonical expected vector", () => {
  const common = {
    observationType: "scenario-execution-observation.v1",
    executionId: "execution-a",
    rootExecutionId: "execution-a",
    scenarioId: "scenario-a",
    status: "observed",
    observedAt: "2026-01-01T00:00:00Z"
  };
  const workspace = loadWorkspace({
    observations: [
      { ...common, stepId: "resolve-event-authority", sequence: 0 }
    ]
  });
  const result = workspace.queryConformance("capability-a");

  assert.equal(result.closure.telemetry.disposition, "NON_CONFORMING");
  assert.equal(result.closure.telemetry.findings[0].code, "TELEMETRY_MISMATCH");
  assert.match(result.closure.telemetry.findings[0].context.reason, /UNEXPECTED_STEP_ORDER/);
});

test("observed parent/root lineage must follow governed scenario transitions", () => {
  const steps = [
    "admit-input",
    "resolve-event-authority",
    "execute-event-authority",
    "admit-outcome",
    "resolve-disposition"
  ];
  const observations = steps.flatMap((stepId, sequence) => [
    {
      observationType: "scenario-execution-observation.v1",
      executionId: "execution-a",
      rootExecutionId: "execution-a",
      scenarioId: "scenario-a",
      stepId,
      sequence,
      status: "observed",
      observedAt: "2026-01-01T00:00:00Z"
    },
    {
      observationType: "scenario-execution-observation.v1",
      executionId: "execution-b",
      rootExecutionId: "execution-a",
      parentExecutionId: "execution-a",
      scenarioId: "scenario-b",
      stepId,
      sequence,
      status: "observed",
      observedAt: "2026-01-01T00:00:01Z"
    }
  ]);
  const result = loadWorkspace({ observations }).queryConformance("capability-a");

  assert.equal(result.closure.telemetry.disposition, "CONFORMING");
  assert.deepEqual(result.closure.telemetry.evidence.observedExecutionIds, ["execution-a", "execution-b"]);
});

test("unknown capabilities fail at the aggregate boundary", () => {
  assert.throws(
    () => loadWorkspace().queryConformance("not-owned"),
    /is not owned by consumer workspace/
  );
});
