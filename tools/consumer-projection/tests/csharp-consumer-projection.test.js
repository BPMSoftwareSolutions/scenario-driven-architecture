"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const assert = require("node:assert/strict");
const { projectConsumerCapability } = require("../projects-consumer-capability");
const { REPO_ROOT } = require("../../conformance/discovers-language-bindings");

const WORKSPACE_ROOT = path.join(REPO_ROOT, "examples", "generic-capability");
const CSHARP_PROJECT = path.join(
  WORKSPACE_ROOT,
  "projected",
  "csharp",
  "ProjectedConsumer.generated.csproj"
);

test("C# projects and executes the unchanged generic consumer authority", { timeout: 120000 }, (t) => {
  const availability = spawnSync("dotnet", ["--version"], { cwd: REPO_ROOT, encoding: "utf8" });
  if (availability.error || availability.status !== 0) return t.skip("required dotnet toolchain is not available");
  const projection = projectConsumerCapability(WORKSPACE_ROOT, {
    projectionTargets: ["node", "csharp"]
  });
  assert.equal(projection.mechanicResolutions.csharp.disposition, "RESOLVED");
  assert.ok(fs.existsSync(CSHARP_PROJECT));
  assert.ok(fs.existsSync(path.join(path.dirname(CSHARP_PROJECT), "Program.generated.cs")));

  const execution = spawnSync(
    "dotnet",
    ["run", "--project", CSHARP_PROJECT, "--", "--test"],
    { cwd: REPO_ROOT, encoding: "utf8", timeout: 120000 }
  );
  spawnSync("dotnet", ["build-server", "shutdown"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 30000
  });
  assert.equal(execution.status, 0, execution.stderr || execution.stdout);
  const proof = JSON.parse(execution.stdout.trim().split(/\r?\n/).at(-1));
  assert.equal(proof.projectionTarget, "csharp");
  assert.equal(proof.mechanicResolution, "RESOLVED");
  assert.equal(proof.executableOrigin, "PROJECTED_ONLY");
  assert.ok(proof.fixtures.every((fixture) => fixture.disposition === "PASS"));
  assert.equal(proof.disposition, "ADMITTED");
});
