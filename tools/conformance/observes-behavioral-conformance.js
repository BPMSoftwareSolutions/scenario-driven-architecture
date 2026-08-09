#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { REPO_ROOT } = require("./discovers-language-bindings");
const { evaluateObligations } = require("./evaluates-language-obligations");

const OBSERVATION_PATH = path.join(REPO_ROOT, "artifacts", "conformance", "behavioral-observations.json");

// npm ships as npm.cmd on Windows, which Node's spawnSync cannot execute
// directly without a shell (it fails with EINVAL — .cmd files aren't real
// executables, they need cmd.exe to interpret them). shell: true is safe
// here specifically because every argument is a static literal, never
// interpolated from user/dynamic input, so there's nothing for shell
// parsing to inject.
const NPM_SPAWN_OPTIONS = { shell: true, encoding: "utf8" };

// Invoke the repository venv directly on both POSIX and Windows. A missing
// venv remains an unavailable toolchain; it must never fall through to an
// unrelated globally installed pytest.
const PYTHON_VENV_EXECUTABLE = [
  path.join(REPO_ROOT, "languages", "python", ".venv", "bin", "python"),
  path.join(REPO_ROOT, "languages", "python", ".venv", "Scripts", "python.exe")
].find((candidate) => fs.existsSync(candidate)) || path.join(REPO_ROOT, "languages", "python", ".venv", "bin", "python");

function javaSources(packageRoot) {
  const roots = [path.join(packageRoot, "src", "main", "java"), path.join(packageRoot, "src", "test", "java")];
  const files = [];
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const resolved = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(resolved);
      else if (entry.isFile() && entry.name.endsWith(".java")) files.push(resolved);
    }
  };
  for (const root of roots) walk(root);
  return files.sort();
}

function compileJavaConformance(packageRoot, outputDirectory) {
  fs.rmSync(outputDirectory, { recursive: true, force: true });
  fs.mkdirSync(outputDirectory, { recursive: true });
  return spawnSync(
    "javac",
    ["--release", "17", "-d", outputDirectory, ...javaSources(packageRoot)],
    { cwd: REPO_ROOT, encoding: "utf8", timeout: 120000 }
  );
}

function runJavaConformance(packageRoot, suite = "kernel") {
  const outputDirectory = path.join(packageRoot, "target", "conformance-classes");
  const compile = compileJavaConformance(packageRoot, outputDirectory);
  if (compile.error || compile.status !== 0) return compile;
  return spawnSync(
    "java",
    ["-ea", "-cp", outputDirectory, "scenario.kernel.conformance.ConformanceSuite", suite],
    { cwd: REPO_ROOT, encoding: "utf8", timeout: 120000 }
  );
}

// Each runner receives { projectPath, packageRoot } and resolves whatever
// invocation convention that language's own tooling uses — dotnet test
// takes a project directory directly; a Node package's own `test` script
// is the entry point and must run with the package root (where
// package.json lives) as cwd, not the test-file subdirectory itself;
// pytest takes a test directory directly, same shape as dotnet test.
const RUNNERS = {
  // Excludes GeneratedExecutionVectorFixtureTests — those exercise the
  // execution-vector PROJECTOR's output (tools/projection/projects-csharp-
  // execution-vector.js), not the hand-written kernel this obligation is
  // actually proving. Same project, same fixtures, isolated by test-name
  // filter rather than a separate project so the fixture-loading
  // infrastructure stays shared — see
  // tools/projection/observes-execution-vector-projection.js for the
  // (non-admission-gating) inverse filter that runs ONLY these tests.
  csharp: ({ projectPath }) =>
    spawnSync(
      "dotnet",
      ["test", projectPath, "--filter", "FullyQualifiedName~ScenarioKernel.ConformanceTests.ExecutionVectorFixtureTests", "--nologo"],
      {
        cwd: REPO_ROOT,
        encoding: "utf8",
        timeout: 120000
      }
    ),
  node: ({ packageRoot }) =>
    spawnSync("npm", ["test"], {
      ...NPM_SPAWN_OPTIONS,
      cwd: packageRoot,
      timeout: 120000
    }),
  go: ({ packageRoot }) =>
    spawnSync("go", ["test", "./..."], {
      cwd: packageRoot,
      encoding: "utf8",
      timeout: 120000
    }),
  java: ({ packageRoot }) => runJavaConformance(packageRoot),
  // -m "not generated" excludes test_generated_execution_vector.py's
  // tests — those exercise the execution-vector PROJECTOR's output, not
  // the hand-written kernel this obligation is actually proving. See the
  // csharp entry above for the equivalent exclusion and
  // tools/projection/observes-execution-vector-projection.js for the
  // (non-admission-gating) inverse selection.
  python: ({ projectPath, packageRoot }) =>
    spawnSync(PYTHON_VENV_EXECUTABLE, ["-m", "pytest", path.join(projectPath, "test_execution_vector.py"), "-q"], {
      cwd: packageRoot,
      encoding: "utf8",
      timeout: 120000
    })
};

const TOOLCHAIN_CHECKS = {
  csharp: () => spawnSync("dotnet", ["--version"], { encoding: "utf8" }),
  java: () => spawnSync("javac", ["-version"], { encoding: "utf8" }),
  node: () => spawnSync("npm", ["--version"], NPM_SPAWN_OPTIONS),
  go: () => spawnSync("go", ["version"], { encoding: "utf8" }),
  python: () => spawnSync(PYTHON_VENV_EXECUTABLE, ["-m", "pytest", "--version"], { encoding: "utf8" })
};

function parseDotnetSummary(stdout) {
  if (!stdout) return null;
  const match = stdout.match(
    /(Passed!|Failed!).*?Failed:\s*(\d+),\s*Passed:\s*(\d+),\s*Skipped:\s*(\d+),\s*Total:\s*(\d+)/
  );
  if (!match) return null;
  return {
    summary: match[0].trim(),
    testsFailed: Number(match[2]),
    testsPassed: Number(match[3]),
    testsSkipped: Number(match[4]),
    testsTotal: Number(match[5])
  };
}

function parseNodeTapSummary(stdout) {
  if (!stdout) return null;
  const pass = stdout.match(/^# pass (\d+)$/m);
  const fail = stdout.match(/^# fail (\d+)$/m);
  const tests = stdout.match(/^# tests (\d+)$/m);
  const skipped = stdout.match(/^# skipped (\d+)$/m);
  if (!pass || !fail || !tests) return null;
  const testsPassed = Number(pass[1]);
  const testsFailed = Number(fail[1]);
  const testsTotal = Number(tests[1]);
  return {
    summary: `tests ${testsTotal}, pass ${testsPassed}, fail ${testsFailed}`,
    testsFailed,
    testsPassed,
    testsSkipped: skipped ? Number(skipped[1]) : 0,
    testsTotal
  };
}

function parsePytestSummary(stdout) {
  if (!stdout) return null;
  const lastLine = stdout
    .trim()
    .split("\n")
    .map((line) => line.trim())
    .pop();
  if (!lastLine || !/ in [\d.]+s/.test(lastLine)) return null;

  const passed = lastLine.match(/(\d+) passed/);
  const failed = lastLine.match(/(\d+) failed/);
  const errors = lastLine.match(/(\d+) error/);
  const skipped = lastLine.match(/(\d+) skipped/);

  const testsPassed = passed ? Number(passed[1]) : 0;
  const testsFailed = (failed ? Number(failed[1]) : 0) + (errors ? Number(errors[1]) : 0);
  const testsSkipped = skipped ? Number(skipped[1]) : 0;

  return {
    summary: lastLine,
    testsFailed,
    testsPassed,
    testsSkipped,
    testsTotal: testsPassed + testsFailed + testsSkipped
  };
}

function parseJavaSummary(stdout) {
  if (!stdout) return null;
  const match = stdout.match(/JAVA(?: [A-Z]+)* CONFORMANCE: tests (\d+), pass (\d+), fail (\d+)/);
  if (!match) return null;
  return {
    summary: match[0],
    testsTotal: Number(match[1]),
    testsPassed: Number(match[2]),
    testsFailed: Number(match[3]),
    testsSkipped: 0
  };
}

const SUMMARY_PARSERS = {
  csharp: parseDotnetSummary,
  go: () => null,
  java: parseJavaSummary,
  node: parseNodeTapSummary,
  python: parsePytestSummary
};

function parseSummary(language, stdout) {
  const parser = SUMMARY_PARSERS[language];
  if (!parser) return null;
  try {
    return parser(stdout);
  } catch {
    return null;
  }
}

/**
 * The one place that actually shells out to a language's toolchain.
 * Behavioral conformance can't be proven by validating a manifest — it has
 * to actually run the language's conformance test project against the
 * shared corpus and see what happens. The verdict is the process exit code
 * alone; any parsed stdout (pass/fail counts, the human summary line) is
 * attached purely as reporting evidence and never consulted for
 * `conforming` — CLI output formats aren't a contract to depend on the way
 * an exit code is.
 *
 * "No runner wired up for this language" and "toolchain not on PATH" are
 * both reported as ran:false, distinct from a real run that failed —
 * an environment gap must never masquerade as a code defect.
 */
function observeBehavioralConformance(obligation) {
  const { language, binding } = obligation;
  const runner = RUNNERS[language];
  const toolchainCheck = TOOLCHAIN_CHECKS[language];

  if (!runner || !toolchainCheck) {
    return {
      language,
      toolchainAvailable: false,
      ran: false,
      conforming: false,
      reason: `no behavioral conformance runner is wired up for language "${language}" yet`
    };
  }

  const conformanceTestsRelativePath = binding.projectReferences && binding.projectReferences.conformanceTests;
  if (!conformanceTestsRelativePath) {
    return {
      language,
      toolchainAvailable: false,
      ran: false,
      conforming: false,
      reason: "binding manifest has no projectReferences.conformanceTests path"
    };
  }

  const packageRoot = path.join(REPO_ROOT, "languages", language);
  const projectPath = path.join(packageRoot, conformanceTestsRelativePath);
  if (!fs.existsSync(projectPath)) {
    return {
      language,
      toolchainAvailable: false,
      ran: false,
      conforming: false,
      reason: `conformance test project not found at ${projectPath}`
    };
  }

  const versionCheck = toolchainCheck();
  if (versionCheck.error || versionCheck.status !== 0) {
    return {
      language,
      toolchainAvailable: false,
      ran: false,
      conforming: false,
      reason: `${language} toolchain not available on PATH`
    };
  }

  const result = runner({ projectPath, packageRoot });
  if (result.error) {
    return {
      language,
      toolchainAvailable: true,
      ran: false,
      conforming: false,
      reason: `failed to launch behavioral conformance run: ${result.error.message}`
    };
  }

  const exitCode = result.status;
  const conforming = exitCode === 0;
  const summary = parseSummary(language, result.stdout);

  return {
    language,
    toolchainAvailable: true,
    ran: true,
    exitCode,
    conforming,
    ...(summary || {}),
    stderr: result.stderr && result.stderr.trim() ? result.stderr.trim().slice(0, 2000) : undefined
  };
}

/**
 * Records exactly one observation per active language obligation to
 * OBSERVATION_PATH, unconditionally overwriting whatever was there before.
 *
 * Why this exists as a separate recording step rather than each consumer
 * calling observeBehavioralConformance() directly: admission evaluation
 * (evaluates-admission.js, consumed by both admission.test.js and
 * generate-conformance-report.js) and the standalone
 * behavioral-conformance.test.js each need a behavioral verdict, and
 * `node --test` runs test files as separate concurrent processes — so two
 * independent live invocations of `dotnet test`/`npm test` for the same
 * project can race on the same MSBuild/npm build output. Recording the
 * observation once, as an explicit synchronous step that package.json
 * always runs before the parallel test files start (see test:kernel,
 * test:behavioral, test:admission, report:conformance), means every
 * consumer reads the same single, already-completed observation instead
 * of re-triggering the toolchain itself. See
 * evaluates-behavioral-conformance.js for the read side.
 */
function recordObservations() {
  const activeObligations = evaluateObligations().filter((o) => o.isActiveObligation);
  const results = {};
  for (const obligation of activeObligations) {
    results[obligation.language] = observeBehavioralConformance(obligation);
  }

  fs.mkdirSync(path.dirname(OBSERVATION_PATH), { recursive: true });
  fs.writeFileSync(
    OBSERVATION_PATH,
    JSON.stringify({ observedAt: new Date().toISOString(), results }, null, 2) + "\n",
    "utf8"
  );

  for (const [language, result] of Object.entries(results)) {
    console.log(
      `  [observed] [${language}] ran=${result.ran} conforming=${result.conforming} ${result.summary || result.reason || ""}`
    );
  }
}

if (require.main === module) {
  recordObservations();
}

module.exports = {
  observeBehavioralConformance,
  recordObservations,
  compileJavaConformance,
  runJavaConformance,
  OBSERVATION_PATH
};
