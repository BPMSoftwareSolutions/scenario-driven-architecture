#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const { REPO_ROOT } = require("../conformance/discovers-language-bindings");

const RUNNER_PATH = path.join(
  REPO_ROOT,
  "artifacts",
  "tools",
  "dist",
  "interfaces",
  "authority-conformance",
  "run.js"
);

const LANGUAGE_BINDING_DISCOVERY_RUNNER_PATH = path.join(
  REPO_ROOT,
  "artifacts",
  "tools",
  "dist",
  "interfaces",
  "language-binding-discovery",
  "run.js"
);

const LANGUAGE_OBLIGATION_DETERMINATION_RUNNER_PATH = path.join(
  REPO_ROOT,
  "artifacts",
  "tools",
  "dist",
  "interfaces",
  "language-obligation-determination",
  "run.js"
);

const STRUCTURAL_MODEL_PROJECTION_RUNNER_PATH = path.join(
  REPO_ROOT,
  "artifacts",
  "tools",
  "dist",
  "interfaces",
  "structural-model-projection",
  "run.js"
);

function usage() {
  return [
    "Usage:",
    "  sda authority-conformance --language <csharp|go|java|node|python>",
    "  sda language-binding-discovery",
    "  sda language-obligation-determination",
    "  sda structural-model-projection",
    "  sda capability-catalog"
  ].join("\n");
}

function argument(name) {
  const prefix = `--${name}=`;
  const inline = process.argv.find((value) => value.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function ensureBuild(runnerPath) {
  if (fs.existsSync(runnerPath)) return;
  const result = spawnSync("npm", ["run", "build:tools"], {
    cwd: REPO_ROOT,
    stdio: "inherit",
    shell: process.platform === "win32"
  });
  if (result.error || result.status !== 0) {
    throw new Error(`Unable to build the SDA tooling host (exit ${result.status ?? "unknown"}).`);
  }
}

async function main() {
  const command = process.argv[2];
  if (command === "authority-conformance") {
    const language = argument("language");
    if (!language) throw new Error(`--language is required.\n\n${usage()}`);
    ensureBuild(RUNNER_PATH);
    const { runAuthorityConformance } = await import(pathToFileURL(RUNNER_PATH).href);
    const result = await runAuthorityConformance({ repositoryRoot: REPO_ROOT, language });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "language-binding-discovery") {
    ensureBuild(LANGUAGE_BINDING_DISCOVERY_RUNNER_PATH);
    const { runLanguageBindingDiscovery } = await import(pathToFileURL(LANGUAGE_BINDING_DISCOVERY_RUNNER_PATH).href);
    const result = await runLanguageBindingDiscovery({ repositoryRoot: REPO_ROOT });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "language-obligation-determination") {
    ensureBuild(LANGUAGE_OBLIGATION_DETERMINATION_RUNNER_PATH);
    const { runLanguageObligationDetermination } = await import(
      pathToFileURL(LANGUAGE_OBLIGATION_DETERMINATION_RUNNER_PATH).href
    );
    const result = await runLanguageObligationDetermination({ repositoryRoot: REPO_ROOT });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "structural-model-projection") {
    ensureBuild(STRUCTURAL_MODEL_PROJECTION_RUNNER_PATH);
    const { runStructuralModelProjection } = await import(pathToFileURL(STRUCTURAL_MODEL_PROJECTION_RUNNER_PATH).href);
    const result = await runStructuralModelProjection({ repositoryRoot: REPO_ROOT });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "capability-catalog") {
    const catalogPath = path.join(REPO_ROOT, "capabilities", "sda-tooling", "catalog.json");
    process.stdout.write(fs.readFileSync(catalogPath, "utf8"));
    return;
  }
  throw new Error(usage());
}

main().catch((error) => {
  process.stderr.write(`SDA tooling failed: ${error.stack || error.message}\n`);
  process.exitCode = 1;
});
