"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const { REPO_ROOT } = require("../conformance/discovers-language-bindings");

const MODULE_PATH = path.join(
  REPO_ROOT,
  "artifacts",
  "tools",
  "dist",
  "interfaces",
  "structural-model-projection",
  "generate-node-structural-model.js"
);

function ensureBuild() {
  if (fs.existsSync(MODULE_PATH)) return;
  const result = spawnSync("npm", ["run", "build:tools"], {
    cwd: REPO_ROOT,
    stdio: "inherit",
    shell: process.platform === "win32"
  });
  if (result.error || result.status !== 0) {
    throw new Error(`Unable to build the SDA tooling host (exit ${result.status ?? "unknown"}).`);
  }
}

function loadNodeStructuralModelModule() {
  ensureBuild();
  return import(pathToFileURL(MODULE_PATH).href);
}

module.exports = { loadNodeStructuralModelModule, MODULE_PATH };
