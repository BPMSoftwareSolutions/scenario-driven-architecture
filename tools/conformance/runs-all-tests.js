#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { REPO_ROOT } = require("./discovers-language-bindings");

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const suites = [
  "test:tools",
  "test:kernel",
  "test:projection",
  "test:execution-projection",
  "test:execution-closure",
  "test:consumer-projection"
];

function run(command, args) {
  return spawnSync(command, args, {
    cwd: REPO_ROOT,
    stdio: "inherit",
    timeout: 600000,
    shell: process.platform === "win32"
  });
}

let failedSuite = null;
for (const suite of suites) {
  const result = run(npm, ["run", suite]);
  if (result.error || result.status !== 0) {
    failedSuite = { suite, result };
    break;
  }
}

// Several consumer tests intentionally exercise partial projection. Restore
// the checked-in all-target reference projection even when a suite fails so
// verification never leaves unrelated targets deleted.
const restore = run(process.execPath, [
  path.join(REPO_ROOT, "tools", "consumer-projection", "projects-consumer-capability.js"),
  path.join(REPO_ROOT, "examples", "generic-capability"),
  "--targets=node,csharp,python"
]);

if (failedSuite) {
  process.stderr.write(`Aggregate verification failed in ${failedSuite.suite}.\n`);
  process.exitCode = failedSuite.result.status || 1;
} else if (restore.error || restore.status !== 0) {
  process.stderr.write("Aggregate verification passed but reference projection restoration failed.\n");
  process.exitCode = restore.status || 1;
}
