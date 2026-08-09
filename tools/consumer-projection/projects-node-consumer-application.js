"use strict";

const PLATFORM_RUNTIME_REF = "../../../../languages/node/platform/admitted-consumer-platform.mjs";

function renderRuntime() {
  return `// GENERATED PURE PROJECTION SEAM. Do not hand-edit.
import bind from "${PLATFORM_RUNTIME_REF}";
export const executeCapability = bind(import.meta.url, "../application-binding.json");
`;
}

function renderQuery() {
  return `// GENERATED PURE PROJECTION SEAM. Do not hand-edit.
import query from "${PLATFORM_RUNTIME_REF}";
export const queryConformance = query.conformance(import.meta.url, "../application-binding.json");
`;
}

function renderCli() {
  return `#!/usr/bin/env node
// GENERATED PURE PROJECTION SEAM. Do not hand-edit.
import deliver from "${PLATFORM_RUNTIME_REF}";
deliver.cli(import.meta.url, "../application-binding.json");
`;
}

function renderProjectedTest() {
  return `// GENERATED PURE PROJECTION SEAM. Do not hand-edit.
import prove from "${PLATFORM_RUNTIME_REF}";
prove.tests(import.meta.url, "../application-binding.json");
`;
}

module.exports = { renderRuntime, renderQuery, renderCli, renderProjectedTest, PLATFORM_RUNTIME_REF };
