"use strict";

const path = require("node:path");
const { pathToFileURL } = require("node:url");

const PLATFORM_RUNTIME_PATH = path.resolve(
  __dirname,
  "..",
  "..",
  "languages",
  "node",
  "platform",
  "admitted-consumer-platform.mjs"
);

function resolvePlatformRuntimeRef(projectedNodeDir) {
  const relative = path.relative(projectedNodeDir, PLATFORM_RUNTIME_PATH);
  if (path.isAbsolute(relative)) return pathToFileURL(PLATFORM_RUNTIME_PATH).href;
  const normalized = relative.replaceAll("\\", "/");
  return normalized.startsWith(".") ? normalized : `./${normalized}`;
}

function renderRuntime(platformRuntimeRef) {
  return `// GENERATED PURE PROJECTION SEAM. Do not hand-edit.
import bind from "${platformRuntimeRef}";
export const executeCapability = bind(import.meta.url, "../application-binding.json");
`;
}

function renderQuery(platformRuntimeRef) {
  return `// GENERATED PURE PROJECTION SEAM. Do not hand-edit.
import query from "${platformRuntimeRef}";
export const queryConformance = query.conformance(import.meta.url, "../application-binding.json");
`;
}

function renderCli(platformRuntimeRef) {
  return `#!/usr/bin/env node
// GENERATED PURE PROJECTION SEAM. Do not hand-edit.
import deliver from "${platformRuntimeRef}";
deliver.cli(import.meta.url, "../application-binding.json");
`;
}

function renderProjectedTest(platformRuntimeRef) {
  return `// GENERATED PURE PROJECTION SEAM. Do not hand-edit.
import prove from "${platformRuntimeRef}";
prove.tests(import.meta.url, "../application-binding.json");
`;
}

module.exports = {
  renderRuntime,
  renderQuery,
  renderCli,
  renderProjectedTest,
  resolvePlatformRuntimeRef,
  PLATFORM_RUNTIME_PATH
};
