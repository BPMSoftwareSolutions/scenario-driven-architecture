"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const assert = require("node:assert/strict");
const { projectConsumerCapability } = require("../projects-consumer-capability");
const { REPO_ROOT } = require("../../conformance/discovers-language-bindings");

const WORKSPACE_ROOT = path.join(REPO_ROOT, "examples", "generic-capability");
const PYTHON_SEAM = path.join(WORKSPACE_ROOT, "projected", "python", "consumer.generated.py");

function pythonExecutable() {
  const local = path.join(REPO_ROOT, "languages", "python", ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  return fs.existsSync(local) ? local : "python";
}

test("Python projects and executes the unchanged generic consumer authority", { timeout: 120000 }, (t) => {
  const executable = pythonExecutable();
  const availability = spawnSync(executable, ["-c", "pass"], { cwd: REPO_ROOT, encoding: "utf8" });
  if (availability.error || availability.status !== 0 || executable === "python") {
    return t.skip("required project Python toolchain is not available");
  }
  const projection = projectConsumerCapability(WORKSPACE_ROOT, {
    projectionTargets: ["node", "python"]
  });
  assert.equal(projection.mechanicResolutions.python.disposition, "RESOLVED");
  assert.ok(fs.existsSync(PYTHON_SEAM));

  const sourceRoot = path.join(REPO_ROOT, "languages", "python", "src");
  const execution = spawnSync(executable, [PYTHON_SEAM, "--test"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 120000,
    env: { ...process.env, PYTHONPATH: [sourceRoot, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter) }
  });
  assert.equal(execution.status, 0, execution.stderr || execution.stdout);
  const proof = JSON.parse(execution.stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(proof.projectionTarget, "python");
  assert.equal(proof.mechanicResolution, "RESOLVED");
  assert.equal(proof.executableOrigin, "PROJECTED_ONLY");
  assert.ok(proof.fixtures.every((fixture) => fixture.disposition === "PASS"));
  assert.equal(proof.disposition, "ADMITTED");
});
