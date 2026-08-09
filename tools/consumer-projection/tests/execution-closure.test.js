"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const { evaluateExecutionClosure } = require("../../conformance/validates-execution-closure");

/**
 * Proves the claim the consumer-projection milestone doesn't otherwise
 * make on its own: that a CONSUMER-authored, CONSUMER-projected capability
 * (examples/generic-capability — the same fixture deterministic-
 * regeneration.test.js proves is reconstructed identically from its
 * authority files) doesn't just validate structurally against the kernel
 * schema family, it actually EXECUTES through the real kernel and produces
 * a closed scenario-execution-observation.v1 trace for every one of its
 * scenarios — see governance rules K011-K013 and
 * kernel/schemas/scenario-execution-observation.schema.json.
 *
 * Runs the real, built Node kernel (dynamically imported from dist/, the
 * same approach tools/conformance/observes-execution-closure.js uses for
 * the shared conformance corpus) against the projected scenarios. The
 * generic example's contracts/authorities are placeholders (input-a-
 * contract.v1 etc.), not real JSON Schemas, so the adapters here always
 * admit/succeed — this test is about proving the EXECUTION VECTOR closes
 * for a consumer-projected Scenario, not about proving any particular
 * domain contract validates.
 */

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const NODE_DIR = path.join(REPO_ROOT, "languages", "node");
const PROJECTED_SCENARIOS_DIR = path.join(REPO_ROOT, "examples", "generic-capability", "projected", "scenarios");

function importFromNodeDist(relativeDistPath) {
  return import(pathToFileURL(path.join(NODE_DIR, "dist", relativeDistPath)).href);
}

class AlwaysAdmitContractValidator {
  async admit(_contract, value) {
    return value;
  }
}

class AlwaysSucceedSemanticExecutor {
  async execute(_authority, admittedInput) {
    return { echoedFrom: admittedInput };
  }
}

test("a consumer-projected capability's scenarios produce closed execution telemetry when actually run", async () => {
  const build = spawnSync("npx", ["tsc"], { shell: true, encoding: "utf8", cwd: NODE_DIR, timeout: 120000 });
  assert.equal(build.status, 0, `node build failed: ${build.stderr || build.stdout}`);

  const [{ ScenarioKernel }, { DispositionResolver }, { PassthroughExecutionAuthorityResolver }, { InMemoryExecutionObserver }] =
    await Promise.all([
      importFromNodeDist("src/kernel/scenario-kernel.js"),
      importFromNodeDist("src/kernel/disposition-resolver.js"),
      importFromNodeDist("test/conformance/passthrough-execution-authority-resolver.js"),
      importFromNodeDist("test/conformance/in-memory-execution-observer.js")
    ]);

  const scenarioFiles = fs.readdirSync(PROJECTED_SCENARIOS_DIR).filter((f) => f.endsWith(".json")).sort();
  assert.ok(scenarioFiles.length > 0, "expected the generic example capability to already be projected");

  for (const file of scenarioFiles) {
    const scenario = JSON.parse(fs.readFileSync(path.join(PROJECTED_SCENARIOS_DIR, file), "utf8"));

    const observer = new InMemoryExecutionObserver();
    const kernel = new ScenarioKernel(
      new AlwaysAdmitContractValidator(),
      new PassthroughExecutionAuthorityResolver(),
      new AlwaysSucceedSemanticExecutor(),
      new DispositionResolver(),
      observer
    );

    const executionId = `${scenario.scenarioId}.execution`;
    const execution = await kernel.execute(scenario, {
      executionId,
      rootExecutionId: executionId,
      input: { probe: `input for ${scenario.scenarioId}` }
    });

    assert.ok(
      execution.disposition === "completed" || execution.disposition === "terminated",
      `expected scenario '${scenario.scenarioId}' to run to completion with always-admitting adapters, got disposition '${execution.disposition}'`
    );

    const closure = evaluateExecutionClosure(observer.observations);
    assert.equal(
      closure.conforming,
      true,
      `scenario '${scenario.scenarioId}' failed execution closure: ${closure.reason}`
    );
    assert.deepEqual(closure.observedSteps, [
      "admit-input",
      "resolve-event-authority",
      "execute-event-authority",
      "admit-outcome",
      "resolve-disposition"
    ]);
  }
});
