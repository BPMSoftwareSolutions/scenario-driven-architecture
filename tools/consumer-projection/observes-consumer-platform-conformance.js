#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { runJavaConformance } = require("../../artifacts/tools/dist/adapters/conformance/language-toolchains.cjs");
const { consumerPlatformInputDigest } = require("./computes-consumer-platform-input-digest");

const REPO_ROOT = path.resolve(__dirname, "../..");

const OBSERVATION_PATH = path.join(REPO_ROOT, "artifacts", "conformance", "consumer-platform-observations.json");
const CATALOG_PATH = path.join(
  REPO_ROOT,
  "kernel",
  "semantic-authority",
  "consumer",
  "sda-platform-capabilities.semantic-authority.json"
);
const PYTHON_DIR = path.join(REPO_ROOT, "languages", "python");
const PYTHON = [
  path.join(PYTHON_DIR, ".venv", "bin", "python"),
  path.join(PYTHON_DIR, ".venv", "Scripts", "python.exe")
].find((interpreterPath) => fs.existsSync(interpreterPath)) || path.join(PYTHON_DIR, ".venv", "bin", "python");

function commandAvailable(command, args = [], cwd = REPO_ROOT) {
  const execution = spawnSync(command, args, { cwd, encoding: "utf8", timeout: 30000 });
  return !execution.error && execution.status === 0;
}

function unavailableExecution() {
  return { error: new Error("required toolchain is not available"), status: null, stderr: "" };
}

function result(language, command, execution, catalog) {
  const ran = !execution.error;
  const conforming = ran && execution.status === 0;
  return {
    language,
    command,
    ran,
    exitCode: ran ? execution.status : null,
    conforming,
    disposition: !ran ? "NOT_OBSERVABLE" : conforming ? "SATISFIED" : "NOT_SATISFIED",
    proofInputDigest: consumerPlatformInputDigest(language, catalog),
    ...(ran ? {} : { reason: execution.error ? execution.error.message : "did not run" }),
    stderr: execution.stderr && execution.stderr.trim() ? execution.stderr.trim().slice(0, 2000) : undefined
  };
}

function runNode() {
  const mechanics = spawnSync(
    "node",
    ["--test", "--test-name-pattern", "^Node mandatory consumer mechanics", "tools/consumer-projection/tests/platform-capability-admission.test.js"],
    { cwd: REPO_ROOT, encoding: "utf8", timeout: 120000 }
  );
  if (mechanics.error || mechanics.status !== 0) return mechanics;
  return spawnSync(
    "node",
    ["--test", "examples/generic-capability/projected/node/capability.projected.test.mjs"],
    { cwd: REPO_ROOT, encoding: "utf8", timeout: 120000 }
  );
}

function runPython() {
  const adapters = spawnSync(PYTHON, ["-m", "pytest", "tests/conformance/test_platform_adapters.py", "-q"], {
    cwd: PYTHON_DIR,
    encoding: "utf8",
    timeout: 120000
  });
  if (adapters.error || adapters.status !== 0) return adapters;
  return spawnSync(
    "node",
    ["--test", "tools/consumer-projection/tests/python-consumer-projection.test.js"],
    { cwd: REPO_ROOT, encoding: "utf8", timeout: 120000 }
  );
}

function recordConsumerPlatformObservations() {
  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
  const executions = {
    csharp: [
      "dotnet test languages/csharp/tests/ScenarioKernel.ConformanceTests --filter AdapterConformanceTests --nologo",
      commandAvailable("dotnet", ["--version"])
        ? spawnSync(
        "dotnet",
        ["test", "languages/csharp/tests/ScenarioKernel.ConformanceTests", "--filter", "FullyQualifiedName~ScenarioKernel.ConformanceTests.AdapterConformanceTests", "--nologo"],
        { cwd: REPO_ROOT, encoding: "utf8", timeout: 120000 }
        )
        : unavailableExecution()
    ],
    java: [
      "java -ea scenario.kernel.conformance.ConformanceSuite consumer",
      commandAvailable("javac", ["-version"])
        ? runJavaConformance(path.join(REPO_ROOT, "languages", "java"), "consumer")
        : unavailableExecution()
    ],
    go: [
      "go test ./conformance -run TestConsumerPlatform",
      spawnSync("go", ["test", "./conformance", "-run", "TestConsumerPlatform"], {
        cwd: path.join(REPO_ROOT, "languages", "go"),
        encoding: "utf8",
        timeout: 120000
      })
    ],
    node: [
      "node consumer mechanics and projected zero-code circuit tests",
      runNode()
    ],
    python: [
      "python adapter and projected zero-code circuit tests",
      fs.existsSync(PYTHON) && commandAvailable(PYTHON, ["-c", "pass"], PYTHON_DIR)
        ? runPython()
        : unavailableExecution()
    ]
  };
  const results = Object.fromEntries(
    Object.entries(executions).map(([language, [command, execution]]) => [
      language,
      result(language, command, execution, catalog)
    ])
  );
  fs.mkdirSync(path.dirname(OBSERVATION_PATH), { recursive: true });
  fs.writeFileSync(
    OBSERVATION_PATH,
    JSON.stringify({ observedAt: new Date().toISOString(), results }, null, 2) + "\n",
    "utf8"
  );
  for (const observation of Object.values(results)) {
    console.log(`[consumer:${observation.language}] ran=${observation.ran} conforming=${observation.conforming}`);
  }
  return results;
}

if (require.main === module) recordConsumerPlatformObservations();

module.exports = { recordConsumerPlatformObservations, OBSERVATION_PATH, CATALOG_PATH };
