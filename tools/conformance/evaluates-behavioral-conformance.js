"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const { REPO_ROOT } = require("./discovers-language-bindings");

const RUNNERS = {
  csharp: (projectPath) =>
    spawnSync("dotnet", ["test", projectPath, "--nologo"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      timeout: 120000
    })
};

const TOOLCHAIN_CHECKS = {
  csharp: () => spawnSync("dotnet", ["--version"], { encoding: "utf8" })
};

function parseSummary(stdout) {
  if (!stdout) return null;
  try {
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
  } catch {
    return null;
  }
}

/**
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
function evaluateBehavioralConformance(obligation) {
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

  const projectPath = path.join(REPO_ROOT, "languages", language, conformanceTestsRelativePath);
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

  const result = runner(projectPath);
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
  const summary = parseSummary(result.stdout);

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

module.exports = { evaluateBehavioralConformance };
