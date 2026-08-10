"use strict";

const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { projectConsumerCapability } = require("../projects-consumer-capability");
const { resolvePlatformMechanics } = require("../resolves-platform-mechanics");
const { REPO_ROOT } = require("../../conformance/discovers-language-bindings");

const WORKSPACE_ROOT = path.join(REPO_ROOT, "examples", "generic-capability");
const PROJECTED_DIR = path.join(WORKSPACE_ROOT, "projected");

function snapshot(dir) {
  const files = new Map();
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      if (entry.isDirectory() && (entry.name === "bin" || entry.name === "obj")) continue;
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.set(path.relative(PROJECTED_DIR, full), fs.readFileSync(full, "utf8"));
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return files;
}

function mapsEqual(a, b) {
  if (a.size !== b.size) return false;
  for (const [key, value] of a) {
    if (b.get(key) !== value) return false;
  }
  return true;
}

function deleteProjectionArtifacts(directory) {
  if (!fs.existsSync(directory)) return;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory() && (entry.name === "bin" || entry.name === "obj")) continue;
    if (entry.isDirectory()) deleteProjectionArtifacts(full);
    if (!entry.isDirectory() || fs.readdirSync(full).length === 0) {
      fs.rmSync(full, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }
}

test("the generic example capability's projected artifacts validate (acceptance: run once)", () => {
  const result = projectConsumerCapability(WORKSPACE_ROOT);
  assert.strictEqual(result.scenarios.length, 2);
  assert.strictEqual(result.transitions.length, 1);
  assert.ok(result.capability.capabilityId);
  assert.strictEqual(result.query.requiredClosures.length, 12);
  assert.strictEqual(result.mechanicResolution.disposition, "RESOLVED");
  assert.strictEqual(result.mechanicResolution.resolutions.length, 20);
  assert.ok(result.mechanicResolution.resolutions.every((resolution) => resolution.status === "AVAILABLE"));
  assert.strictEqual(result.expectedTelemetry.scenarios.length, 2);
  for (const relativePath of [
    "query/conformance-query.json",
    "query/platform-mechanic-resolution.json",
    "telemetry/expected-trace.json",
    "node/conformance-query.generated.mjs",
    "node/capability-runtime.generated.mjs",
    "node/generic-cli.generated.mjs",
    "application-binding.json",
    "projection-conformance.json",
    "projection-manifest.json",
    "node/capability.projected.test.mjs"
  ]) {
    assert.ok(fs.existsSync(path.join(PROJECTED_DIR, relativePath)), `missing projected artifact: ${relativePath}`);
  }
});

test("the consumer workspace contains authority but no handwritten executable mechanics", () => {
  const handwrittenRuntime = [];
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === "projected") continue;
      if (entry.isDirectory() && entry.name === "csharp-projection-build") continue;
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(?:js|mjs|cjs|ts|cs|py|java)$/.test(entry.name)) handwrittenRuntime.push(full);
    }
  };
  walk(WORKSPACE_ROOT);
  assert.deepEqual(handwrittenRuntime, []);
});

test("an unknown physical binding resolves to a structured missing-capability result", () => {
  const result = resolvePlatformMechanics({
    requirements: [{
      mechanicId: "contract-validation",
      capabilityKind: "contract-validator",
      requiredBy: "scenario-contract-admission",
      requestedCapabilityId: "unknown-validator"
    }],
    projectionTarget: "node",
    platformCapabilityCatalog: { capabilities: [] },
    repositoryRoot: REPO_ROOT
  });

  assert.equal(result.disposition, "MISSING");
  assert.deepEqual(result.resolutions[0], {
    mechanicId: "contract-validation",
    capabilityKind: "contract-validator",
    requiredBy: "scenario-contract-admission",
    requestedCapabilityId: "unknown-validator",
    status: "MISSING",
    reason: "CAPABILITY_NOT_FOUND"
  });
});

test("acceptance criterion: delete all projected artifacts, rerun, reconstruct identically", () => {
  // First run establishes a baseline.
  projectConsumerCapability(WORKSPACE_ROOT);
  const before = snapshot(PROJECTED_DIR);
  assert.ok(before.size > 0, "expected the first run to have produced projected artifacts");

  // Delete everything projection produced.
  deleteProjectionArtifacts(PROJECTED_DIR);
  assert.equal(snapshot(PROJECTED_DIR).size, 0, "expected every projector artifact to be gone after deletion");

  // Rerun from the same canonical human-authored authority alone.
  projectConsumerCapability(WORKSPACE_ROOT);
  const after = snapshot(PROJECTED_DIR);

  assert.ok(mapsEqual(before, after), "regenerated projected artifacts differ from the pre-deletion baseline");
});

test("partial targets preserve untargeted artifacts and failed publication preserves the admitted projection", () => {
  projectConsumerCapability(WORKSPACE_ROOT, { projectionTargets: ["node", "csharp", "python"] });
  const csharpBefore = snapshot(path.join(PROJECTED_DIR, "csharp"));
  const pythonBefore = snapshot(path.join(PROJECTED_DIR, "python"));

  projectConsumerCapability(WORKSPACE_ROOT, { projectionTargets: ["node"] });
  assert.ok(mapsEqual(csharpBefore, snapshot(path.join(PROJECTED_DIR, "csharp"))));
  assert.ok(mapsEqual(pythonBefore, snapshot(path.join(PROJECTED_DIR, "python"))));

  const beforeFailure = snapshot(PROJECTED_DIR);
  assert.throws(
    () => projectConsumerCapability(WORKSPACE_ROOT, {
      projectionTargets: ["node"],
      failureInjection: "before-publish"
    }),
    /INJECTED_PROJECTION_FAILURE/
  );
  assert.ok(mapsEqual(beforeFailure, snapshot(PROJECTED_DIR)), "failed projection changed admitted artifacts");
  const leakedStages = fs.readdirSync(WORKSPACE_ROOT).filter((name) => name.startsWith(".projected.stage-"));
  assert.deepEqual(leakedStages, []);
});
