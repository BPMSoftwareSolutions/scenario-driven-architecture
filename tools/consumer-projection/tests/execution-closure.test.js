"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { projectConsumerCapability } = require("../projects-consumer-capability");

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const WORKSPACE_ROOT = path.join(REPO_ROOT, "examples", "generic-capability");
const PROJECTED_TEST = path.join(WORKSPACE_ROOT, "projected", "node", "capability.projected.test.mjs");
const PROJECTED_CLI = path.join(WORKSPACE_ROOT, "projected", "node", "generic-cli.generated.mjs");

test("authority alone projects an executable consumer runtime, query, telemetry, and passing tests", () => {
  const result = projectConsumerCapability(WORKSPACE_ROOT);
  assert.equal(result.query.queryType, "projected-consumer-conformance-query.v1");
  assert.equal(result.expectedTelemetry.scenarios.length, result.scenarios.length);

  const run = spawnSync(process.execPath, ["--test", PROJECTED_TEST], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 120000
  });
  assert.equal(run.status, 0, `projected consumer tests failed:\n${run.stderr || run.stdout}`);

  const cli = spawnSync(process.execPath, [PROJECTED_CLI, JSON.stringify({ value: "interface-input" })], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 120000
  });
  assert.equal(cli.status, 0, `projected CLI failed:\n${cli.stderr || cli.stdout}`);
  const delivered = JSON.parse(cli.stdout);
  assert.equal(delivered.disposition, "terminated");
  assert.deepEqual(delivered.executions.map((execution) => execution.scenarioId), ["scenario-a", "scenario-b"]);
});
