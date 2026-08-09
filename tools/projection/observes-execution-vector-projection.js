#!/usr/bin/env node
"use strict";

/**
 * Runs each language's execution-vector projector, validates the result
 * with the real toolchain, and runs the shared fixture corpus through the
 * generated kernel — the behavioral half of the proof, and the stronger
 * one: a generated kernel can compile cleanly while still being
 * semantically wrong (see the admission-exception findings in
 * projects-node-execution-vector.js's and projects-python-execution-
 * vector.js's own doc comments, both caught by this exact step).
 *
 * Sibling to observes-projection-conformance.js (structural projection),
 * not a merger with it — the two answer different questions and are
 * verified by different means. Deliberately NOT wired into
 * evaluates-admission.js, for the same reason structural projection isn't:
 * whether execution-vector projection should ever inform or gate
 * admission is a real decision for whoever owns this project, not
 * something to default into existence.
 */

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { REPO_ROOT } = require("../conformance/discovers-language-bindings");
const {
  compileJavaConformance,
  runJavaConformance
} = require("../conformance/observes-behavioral-conformance");

const OBSERVATION_PATH = path.join(REPO_ROOT, "artifacts", "projection", "execution-vector-observations.json");
const PYTHON_VENV_EXECUTABLE = [
  path.join(REPO_ROOT, "languages", "python", ".venv", "bin", "python"),
  path.join(REPO_ROOT, "languages", "python", ".venv", "Scripts", "python.exe")
].find((candidate) => fs.existsSync(candidate)) || path.join(REPO_ROOT, "languages", "python", ".venv", "bin", "python");
const NPM_SPAWN_OPTIONS = { shell: true, encoding: "utf8" };
const NODE_DIR = path.join(REPO_ROOT, "languages", "node");
const PYTHON_DIR = path.join(REPO_ROOT, "languages", "python");
const JAVA_DIR = path.join(REPO_ROOT, "languages", "java");
const GO_DIR = path.join(REPO_ROOT, "languages", "go");

function toResult(command, spawnResult, extra) {
  const ran = !spawnResult.error;
  const conforming = ran && spawnResult.status === 0;
  return {
    command,
    ran,
    exitCode: ran ? spawnResult.status : null,
    conforming,
    ...(ran ? {} : { reason: spawnResult.error ? spawnResult.error.message : "did not run" }),
    ...(spawnResult.stderr && spawnResult.stderr.trim()
      ? { stderr: spawnResult.stderr.trim().slice(0, 2000) }
      : {}),
    ...(extra || {})
  };
}

function countFixtures() {
  const corpusDir = path.join(REPO_ROOT, "conformance", "corpus", "execution");
  return fs.readdirSync(corpusDir).filter((f) => f.endsWith(".json")).length;
}

const LANGUAGES = {
  csharp: {
    project: () => require("./projects-csharp-execution-vector"),
    toolchainCommand: "dotnet build languages/csharp/src/ScenarioKernel --nologo",
    runToolchain: () =>
      spawnSync("dotnet", ["build", "languages/csharp/src/ScenarioKernel", "--nologo"], {
        cwd: REPO_ROOT,
        encoding: "utf8",
        timeout: 120000
      }),
    behavioralCommand:
      'dotnet test languages/csharp/tests/ScenarioKernel.ConformanceTests --filter "FullyQualifiedName~GeneratedExecutionVectorFixtureTests" --nologo',
    runBehavioral: () =>
      spawnSync(
        "dotnet",
        [
          "test",
          "languages/csharp/tests/ScenarioKernel.ConformanceTests",
          "--filter",
          "FullyQualifiedName~GeneratedExecutionVectorFixtureTests",
          "--nologo"
        ],
        { cwd: REPO_ROOT, encoding: "utf8", timeout: 120000 }
      )
  },
  node: {
    project: () => require("./projects-node-execution-vector"),
    toolchainCommand: "npx tsc --noEmit",
    runToolchain: () =>
      spawnSync("npx", ["tsc", "--noEmit"], { ...NPM_SPAWN_OPTIONS, cwd: NODE_DIR, timeout: 120000 }),
    behavioralCommand: "npx tsc && node --test dist/test/projection/",
    runBehavioral: () => {
      const build = spawnSync("npx", ["tsc"], { ...NPM_SPAWN_OPTIONS, cwd: NODE_DIR, timeout: 120000 });
      if (build.error || build.status !== 0) return build;
      return spawnSync("node", ["--test", "dist/test/projection/"], {
        cwd: NODE_DIR,
        encoding: "utf8",
        timeout: 120000
      });
    }
  },
  java: {
    project: () => require("./projects-java-execution-vector"),
    toolchainCommand: "javac --release 17 (main and conformance sources)",
    runToolchain: () =>
      compileJavaConformance(JAVA_DIR, path.join(JAVA_DIR, "target", "projection-conformance-classes")),
    behavioralCommand: "java -ea scenario.kernel.conformance.ConformanceSuite generated",
    runBehavioral: () => runJavaConformance(JAVA_DIR, "generated")
  },
  go: {
    project: () => require("./projects-go-execution-vector"),
    toolchainCommand: "go test ./... -run '^$'",
    runToolchain: () =>
      spawnSync("go", ["test", "./...", "-run", "^$"], { cwd: GO_DIR, encoding: "utf8", timeout: 120000 }),
    behavioralCommand: "go test ./conformance -run TestGeneratedExecutionVector",
    runBehavioral: () =>
      spawnSync("go", ["test", "./conformance", "-run", "TestGeneratedExecutionVector"], {
        cwd: GO_DIR,
        encoding: "utf8",
        timeout: 120000
      })
  },
  python: {
    project: () => require("./projects-python-execution-vector"),
    toolchainCommand: ".venv/Scripts/python -m mypy",
    runToolchain: () =>
      spawnSync(PYTHON_VENV_EXECUTABLE, ["-m", "mypy"], { cwd: PYTHON_DIR, encoding: "utf8", timeout: 120000 }),
    behavioralCommand: '.venv/Scripts/python -m pytest tests/conformance -m generated -q',
    runBehavioral: () =>
      spawnSync(PYTHON_VENV_EXECUTABLE, ["-m", "pytest", "tests/conformance", "-m", "generated", "-q"], {
        cwd: PYTHON_DIR,
        encoding: "utf8",
        timeout: 120000
      })
  }
};

function observeLanguage(language) {
  const spec = LANGUAGES[language];
  spec.project().main();

  const toolchainResult = toResult(spec.toolchainCommand, spec.runToolchain());
  const behavioralResult = toResult(spec.behavioralCommand, spec.runBehavioral(), {
    totalFixtures: countFixtures()
  });

  return {
    executionVectorProjectionConformanceType: "scenario-kernel-execution-vector-projection-conformance.v1",
    language,
    observedAt: new Date().toISOString(),
    toolchainValidation: toolchainResult,
    behavioralValidation: behavioralResult,
    conforming: toolchainResult.conforming && behavioralResult.conforming
  };
}

function recordObservations() {
  const results = {};
  for (const language of Object.keys(LANGUAGES)) {
    console.log(`\n--- observing execution-vector projection conformance: ${language} ---`);
    results[language] = observeLanguage(language);
    const r = results[language];
    console.log(
      `  [${language}] conforming=${r.conforming} toolchain=${r.toolchainValidation.conforming} behavioral=${r.behavioralValidation.conforming}`
    );
  }

  fs.mkdirSync(path.dirname(OBSERVATION_PATH), { recursive: true });
  fs.writeFileSync(
    OBSERVATION_PATH,
    JSON.stringify({ observedAt: new Date().toISOString(), results }, null, 2) + "\n",
    "utf8"
  );
  console.log(`\n(written to ${path.relative(REPO_ROOT, OBSERVATION_PATH)})`);

  return results;
}

if (require.main === module) {
  recordObservations();
}

module.exports = { recordObservations, observeLanguage, OBSERVATION_PATH, LANGUAGES };
