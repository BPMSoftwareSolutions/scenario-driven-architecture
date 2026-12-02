// The observation trace of each canonical execution-vector run.
//
// Every fixture's execution, its disposition and the calls its ports receive
// are held on every kernel by conformance/suites/scenario-execution*.v1.json.
// What stays here is the trace the kernel emits through its observer (step
// order, lineage, sequence, terminal status): every observation carries
// observedAt, a clock reading, so it waits on the clock becoming a host port of
// every kernel. The ports answer as each fixture prescribes, through the same
// JSON entry the suites bind. The node kernel is TypeScript, so this reads its
// build (npm run build).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ADMISSION_REJECTED,
  executeGeneratedScenario,
  executeScenario
} from "../../dist/src/kernel/scenario-execution-entry.js";

const corpus = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../conformance/corpus/execution");

// Mirrors kernel/contracts/execution/scenario-kernel-execution-vector.json.
const CANONICAL_STEP_ORDER = [
  "admit-input",
  "resolve-event-authority",
  "execute-event-authority",
  "admit-outcome",
  "resolve-disposition"
];

function ports(fixture) {
  const admissions = [fixture.admitInput, ...(fixture.admitOutcome ? [fixture.admitOutcome] : [])];
  return [
    (_contract, _value) => {
      const behavior = admissions.shift();
      if (behavior.outcome === "reject") throw new Error(`${ADMISSION_REJECTED}: fixture-prescribed rejection`);
      return behavior.admittedValue;
    },
    (event) => ({ executionAuthorityId: event.executionAuthorityId }),
    (_authority, admittedInput) => {
      const behavior = fixture.executeEventAuthority ?? { outcome: "succeed", candidateOutcome: admittedInput };
      if (behavior.outcome === "throw") throw new Error("EXECUTION_FAILED: fixture-prescribed execution failure");
      return behavior.candidateOutcome;
    }
  ];
}

const fixtureFiles = fs.readdirSync(corpus).filter((file) => file.endsWith(".json")).sort();

for (const [kernel, entry] of [["kernel", executeScenario], ["generated", executeGeneratedScenario]]) {
  for (const file of fixtureFiles) {
    test(`${kernel}: fixture ${file} emits a canonical trace`, async () => {
      const fixture = JSON.parse(fs.readFileSync(path.join(corpus, file), "utf8"));
      const observations = [];
      const executionId = `${fixture.fixtureId}.execution`;
      await entry(
        fixture.scenario,
        { executionId, rootExecutionId: executionId, input: fixture.input },
        ...ports(fixture),
        (observation) => observations.push(observation)
      );

      // The trace is an exact, gap-free prefix of the canonical vector, in
      // canonical order, every observation sharing this execution's lineage
      // (governance rules K011-K013, scenario-execution-observation.schema.json).
      const stepIds = observations.map((observation) => observation.stepId);
      assert.ok(stepIds.length > 0, "no execution-vector step produced any observation");
      assert.deepEqual(stepIds, CANONICAL_STEP_ORDER.slice(0, stepIds.length));
      for (const [index, observation] of observations.entries()) {
        assert.equal(observation.executionId, executionId);
        assert.equal(observation.rootExecutionId, executionId);
        assert.equal(observation.scenarioId, fixture.scenario.scenarioId);
        assert.equal(observation.sequence, index);
        const stoppedEarly = index === observations.length - 1 && stepIds.length < CANONICAL_STEP_ORDER.length;
        if (stoppedEarly) assert.notEqual(observation.status, "observed", "the step where execution stopped must record why it stopped");
        else assert.equal(observation.status, "observed");
      }
    });
  }
}
