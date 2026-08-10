#!/usr/bin/env node
"use strict";

/**
 * Runs each language's REAL kernel — the same hand-written/projected
 * kernels proved by that language's own conformance suite, not a
 * reimplementation — against the shared execution corpus
 * (conformance/corpus/execution/), and records whether execution closure
 * held (see governance rules K011-K013).
 *
 * Node gets the rich, structured proof: it dynamically imports the real
 * built kernel, captures the scenario-execution-observation.v1 trace per
 * fixture, and evaluates each one with validates-execution-closure.js
 * directly — the genuinely end-to-end half of the proof, complementing
 * validates-execution-closure.js's own synthetic-trace unit tests (see
 * tools/conformance/tests/execution-closure.test.js).
 *
 * C#, Go, Java, and Python instead run that language's own conformance suite
 * via its real toolchain. Those suites assert the identical canonical-order
 * prefix + lineage closure check inline, against the real kernel and the
 * same shared corpus, so the toolchain's exit code already is the closure
 * verdict for that language. Same "exit code is the verdict" philosophy
 * observes-behavioral-conformance.js uses for behavioral conformance —
 * doing a cross-language JSON-over-stdout protocol just to route C#/
 * Python traces through the JS validator too would be new infrastructure
 * this project doesn't otherwise have, for no added rigor.
 *
 * Mirrors the observe-then-assert split established by observes-
 * behavioral-conformance.js and observes-execution-vector-projection.js:
 * an explicit synchronous recording step, then a separate test file reads
 * the recorded evidence (see tools/conformance/tests-execution-closure/).
 */

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const { REPO_ROOT } = require("./discovers-language-bindings");
const { evaluateExecutionClosure } = require("./validates-execution-closure");
const { runJavaConformance } = require("./observes-behavioral-conformance");

const NODE_DIR = path.join(REPO_ROOT, "languages", "node");
const GO_DIR = path.join(REPO_ROOT, "languages", "go");
const PYTHON_DIR = path.join(REPO_ROOT, "languages", "python");
const CORPUS_DIR = path.join(REPO_ROOT, "conformance", "corpus", "execution");
const OBSERVATION_PATH = path.join(REPO_ROOT, "artifacts", "conformance", "execution-closure-observations.json");
const PYTHON_VENV_EXECUTABLE = [
  path.join(PYTHON_DIR, ".venv", "bin", "python"),
  path.join(PYTHON_DIR, ".venv", "Scripts", "python.exe")
].find((candidate) => fs.existsSync(candidate)) || path.join(PYTHON_DIR, ".venv", "bin", "python");

// Same rationale as observes-behavioral-conformance.js: npm/npx ship as
// .cmd files on Windows, which spawnSync cannot execute without a shell.
// Every argument here is a static literal, never interpolated from
// dynamic input, so shell:true carries no injection risk.
const NPM_SPAWN_OPTIONS = { shell: true, encoding: "utf8" };

function commandAvailable(command, args = [], cwd = REPO_ROOT) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", timeout: 30000 });
  return !result.error && result.status === 0;
}

function notObservable(language, command) {
  return {
    language,
    command,
    ran: false,
    exitCode: null,
    conforming: false,
    disposition: "NOT_OBSERVABLE",
    reason: "required toolchain is not available"
  };
}

function importFromNodeDist(relativeDistPath) {
  return import(pathToFileURL(path.join(NODE_DIR, "dist", relativeDistPath)).href);
}

async function observeNodeExecutionClosure() {
  const build = spawnSync("npx", ["tsc"], { ...NPM_SPAWN_OPTIONS, cwd: NODE_DIR, timeout: 120000 });
  if (build.error || build.status !== 0) {
    return {
      language: "node",
      ran: false,
      conforming: false,
      reason: build.error ? build.error.message : `node build failed (exit ${build.status})`,
      fixtures: []
    };
  }

  const [{ ScenarioKernel }, { DispositionResolver }, { FixtureDrivenContractValidator }, { FixtureDrivenSemanticExecutor }, { PassthroughExecutionAuthorityResolver }, { InMemoryExecutionObserver }] =
    await Promise.all([
      importFromNodeDist("src/kernel/scenario-kernel.js"),
      importFromNodeDist("src/kernel/disposition-resolver.js"),
      importFromNodeDist("test/conformance/fixture-driven-contract-validator.js"),
      importFromNodeDist("test/conformance/fixture-driven-semantic-executor.js"),
      importFromNodeDist("test/conformance/passthrough-execution-authority-resolver.js"),
      importFromNodeDist("test/conformance/in-memory-execution-observer.js")
    ]);

  const fixtureFiles = fs
    .readdirSync(CORPUS_DIR)
    .filter((file) => file.endsWith(".json"))
    .sort();

  const fixtures = [];
  for (const file of fixtureFiles) {
    const fixture = JSON.parse(fs.readFileSync(path.join(CORPUS_DIR, file), "utf8"));
    const admissionBehaviors = [fixture.admitInput];
    if (fixture.admitOutcome) admissionBehaviors.push(fixture.admitOutcome);

    const observer = new InMemoryExecutionObserver();
    const kernel = new ScenarioKernel(
      new FixtureDrivenContractValidator(admissionBehaviors),
      new PassthroughExecutionAuthorityResolver(),
      new FixtureDrivenSemanticExecutor(fixture.executeEventAuthority ?? { outcome: "succeed" }),
      new DispositionResolver(),
      observer
    );

    const executionId = `${fixture.fixtureId}.execution`;
    const execution = await kernel.execute(fixture.scenario, {
      executionId,
      rootExecutionId: executionId,
      input: fixture.input
    });

    const closure = evaluateExecutionClosure(observer.observations);
    fixtures.push({
      fixtureId: fixture.fixtureId,
      executionId,
      disposition: execution.disposition,
      ...closure
    });
  }

  return {
    language: "node",
    ran: true,
    conforming: fixtures.every((f) => f.conforming),
    disposition: fixtures.every((f) => f.conforming) ? "SATISFIED" : "NOT_SATISFIED",
    fixtures
  };
}

function toolchainResult(language, command, spawnResult) {
  const ran = !spawnResult.error;
  const conforming = ran && spawnResult.status === 0;
  return {
    language,
    command,
    ran,
    exitCode: ran ? spawnResult.status : null,
    conforming,
    disposition: conforming ? "SATISFIED" : "NOT_SATISFIED",
    ...(ran ? {} : { reason: spawnResult.error ? spawnResult.error.message : "did not run" })
  };
}

function observeCSharpExecutionClosure() {
  const command = "dotnet test languages/csharp/tests/ScenarioKernel.ConformanceTests --filter ExecutionVectorFixtureTests --nologo";
  if (!commandAvailable("dotnet", ["--version"])) return notObservable("csharp", command);
  const result = spawnSync(
    "dotnet",
    [
      "test",
      "languages/csharp/tests/ScenarioKernel.ConformanceTests",
      "--filter",
      "FullyQualifiedName~ScenarioKernel.ConformanceTests.ExecutionVectorFixtureTests",
      "--nologo"
    ],
    { cwd: REPO_ROOT, encoding: "utf8", timeout: 120000 }
  );
  return toolchainResult("csharp", command, result);
}

function observePythonExecutionClosure() {
  const command = "python -m pytest tests/conformance/test_execution_vector.py -q";
  if (!fs.existsSync(PYTHON_VENV_EXECUTABLE) ||
      !commandAvailable(PYTHON_VENV_EXECUTABLE, ["-c", "pass"], PYTHON_DIR)) {
    return notObservable("python", command);
  }
  const result = spawnSync(
    PYTHON_VENV_EXECUTABLE,
    ["-m", "pytest", "tests/conformance/test_execution_vector.py", "-q"],
    { cwd: PYTHON_DIR, encoding: "utf8", timeout: 120000 }
  );
  return toolchainResult("python", command, result);
}

function observeJavaExecutionClosure() {
  const command = "javac --release 17 && java scenario.kernel.conformance.ConformanceSuite";
  if (!commandAvailable("javac", ["-version"])) return notObservable("java", command);
  const result = runJavaConformance(path.join(REPO_ROOT, "languages", "java"));
  return toolchainResult("java", command, result);
}

function observeGoExecutionClosure() {
  const command = "go test ./conformance -run ^TestSharedExecutionVector$";
  if (!commandAvailable("go", ["version"])) return notObservable("go", command);
  const result = spawnSync(
    "go",
    ["test", "./conformance", "-run", "^TestSharedExecutionVector$"],
    { cwd: GO_DIR, encoding: "utf8", timeout: 120000 }
  );
  return toolchainResult("go", command, result);
}

async function recordObservations() {
  const results = {};

  console.log("--- observing execution closure: node ---");
  results.node = await observeNodeExecutionClosure();
  for (const fixture of results.node.fixtures || []) {
    console.log(`  [${fixture.fixtureId}] conforming=${fixture.conforming} steps=${fixture.observedSteps.join(" -> ")}`);
  }
  console.log(`  [node] ran=${results.node.ran} conforming=${results.node.conforming}`);

  console.log("\n--- observing execution closure: csharp ---");
  results.csharp = observeCSharpExecutionClosure();
  console.log(`  [csharp] ran=${results.csharp.ran} conforming=${results.csharp.conforming}`);

  console.log("\n--- observing execution closure: python ---");
  results.python = observePythonExecutionClosure();
  console.log(`  [python] ran=${results.python.ran} conforming=${results.python.conforming}`);

  console.log("\n--- observing execution closure: java ---");
  results.java = observeJavaExecutionClosure();
  console.log(`  [java] ran=${results.java.ran} conforming=${results.java.conforming}`);

  console.log("\n--- observing execution closure: go ---");
  results.go = observeGoExecutionClosure();
  console.log(`  [go] ran=${results.go.ran} conforming=${results.go.conforming}`);

  const observation = { observedAt: new Date().toISOString(), results };
  fs.mkdirSync(path.dirname(OBSERVATION_PATH), { recursive: true });
  fs.writeFileSync(OBSERVATION_PATH, JSON.stringify(observation, null, 2) + "\n", "utf8");
  console.log(`\n(written to ${path.relative(REPO_ROOT, OBSERVATION_PATH)})`);

  return observation;
}

if (require.main === module) {
  recordObservations().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = {
  recordObservations,
  observeNodeExecutionClosure,
  observeCSharpExecutionClosure,
  observePythonExecutionClosure,
  observeJavaExecutionClosure,
  observeGoExecutionClosure,
  OBSERVATION_PATH
};
