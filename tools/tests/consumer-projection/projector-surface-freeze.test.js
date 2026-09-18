"use strict";

const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  evaluateMechanicalSterility
} = require("../../../artifacts/tools/dist/consumer-projection/proof/mechanical-sterility-evaluator.js");

const REPO_ROOT = path.resolve(__dirname, "../../..");
const POLICY_PATH = path.join(REPO_ROOT, "governance", "projector-surface-freeze.policy.v1.json");
const SUBJECT_ROOT = "tools/src/consumer-projection/projection";
const EVALUATOR_EXTENSIONS = /\.(?:js|mjs|cjs|ts|tsx|cs|py|java|swift|kt|cpp)$/;
const HAND_AUTHORED_EXTENSIONS = /\.(?:js|mjs|cjs|ts|tsx|cs|py|java|swift|kt|cpp|go)$/;

function toPosix(value) {
  return value.split(path.sep).join("/");
}

function loadPolicy() {
  return JSON.parse(fs.readFileSync(POLICY_PATH, "utf8"));
}

function collectFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const resolved = path.join(directory, entry.name);
    return entry.isDirectory() ? collectFiles(resolved) : [resolved];
  }).sort();
}

function loadSubjectFiles() {
  return collectFiles(path.join(REPO_ROOT, SUBJECT_ROOT)).map((absolute) => ({
    absolute,
    relativePath: toPosix(path.relative(REPO_ROOT, absolute)),
    content: fs.readFileSync(absolute, "utf8")
  }));
}

function loadDeclaredResolverBoundaries() {
  const languagesRoot = path.join(REPO_ROOT, "languages");
  return fs.readdirSync(languagesRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const bindingPath = path.join(languagesRoot, entry.name, "binding", `scenario-kernel-${entry.name}.binding.json`);
      if (!fs.existsSync(bindingPath)) return [];
      const binding = JSON.parse(fs.readFileSync(bindingPath, "utf8"));
      const kernelRef = binding.projectReferences && binding.projectReferences.kernel;
      if (typeof kernelRef !== "string" || kernelRef.length === 0) return [];
      return [{
        language: entry.name,
        path: toPosix(path.relative(REPO_ROOT, path.join(languagesRoot, entry.name, kernelRef)))
      }];
    });
}

function coversSubjectRoot(boundary) {
  return boundary.path === SUBJECT_ROOT
    || boundary.path.startsWith(`${SUBJECT_ROOT}/`)
    || SUBJECT_ROOT.startsWith(`${boundary.path}/`);
}

function isInsideBoundary(relativePath, boundaries) {
  return boundaries.some((boundary) =>
    relativePath === boundary.path || relativePath.startsWith(`${boundary.path}/`));
}

function measure(file) {
  const evidence = evaluateMechanicalSterility([{
    relativePath: file.relativePath,
    content: file.content,
    digest: "projector-surface-freeze",
    sourcePointers: ["governance/projector-surface-freeze.policy.v1.json"],
    target: "node"
  }]);
  return evidence.violations.reduce((sum, violation) => sum + violation.count, 0);
}

function evaluateProjectorFreeze({ files, policy, boundaries }) {
  const findings = [];
  const frozen = new Map(policy.surface.map((entry) => [entry.path, entry.mechanics]));
  const counted = [];
  let totalMechanics = 0;
  for (const file of files) {
    if (isInsideBoundary(file.relativePath, boundaries)) continue;
    if (!HAND_AUTHORED_EXTENSIONS.test(file.relativePath)) continue;
    if (file.relativePath.endsWith("/Package.swift")) continue;
    if (!EVALUATOR_EXTENSIONS.test(file.relativePath)) {
      findings.push({
        code: policy.unmeasurableDisposition,
        path: file.relativePath,
        detail: "hand-authored executable the twelve-counter evaluator cannot measure"
      });
      continue;
    }
    const mechanics = measure(file);
    counted.push({ path: file.relativePath, mechanics });
    totalMechanics += mechanics;
    if (!frozen.has(file.relativePath)) {
      findings.push({
        code: policy.growthDisposition,
        path: file.relativePath,
        mechanics,
        detail: "hand-authored projector file outside a declared resolver boundary and the frozen surface"
      });
      continue;
    }
    if (mechanics > frozen.get(file.relativePath)) {
      findings.push({
        code: policy.mechanicGrowthDisposition,
        path: file.relativePath,
        mechanics,
        frozenMechanics: frozen.get(file.relativePath),
        detail: "mechanic count grew above the frozen baseline"
      });
    }
  }
  if (totalMechanics > policy.baseline.totalMechanics) {
    findings.push({
      code: policy.growthDisposition,
      totalMechanics,
      frozenTotalMechanics: policy.baseline.totalMechanics,
      detail: "projector mechanic total grew above the frozen baseline"
    });
  }
  return { findings, counted, totalMechanics };
}

test("the central consumer projector surface is frozen at its N-PROJ mechanic baseline", () => {
  const policy = loadPolicy();
  const boundaries = loadDeclaredResolverBoundaries();
  const covering = boundaries.filter(coversSubjectRoot);
  assert.deepEqual(
    covering,
    [],
    `${policy.boundaryAbuseDisposition}: projection tooling cannot be declared a resolver boundary`
  );

  const report = evaluateProjectorFreeze({ files: loadSubjectFiles(), policy, boundaries });
  assert.deepEqual(report.findings, []);
  assert.ok(report.counted.length > 0, "the frozen projector surface cannot be empty while it is still homing");
  assert.ok(
    report.totalMechanics <= policy.baseline.totalMechanics,
    `${policy.growthDisposition}: ${report.totalMechanics} > ${policy.baseline.totalMechanics}`
  );
});

test("the projector freeze fails on a synthetic hand-authored addition", () => {
  const policy = loadPolicy();
  const boundaries = loadDeclaredResolverBoundaries();
  const probe = {
    relativePath: `${SUBJECT_ROOT}/__freeze-probe__/new-emitter.ts`,
    content: "export function emit(value) {\n  if (value) { throw new Error(JSON.stringify(value)); }\n  return value.map((item) => item);\n}\n"
  };
  const files = loadSubjectFiles();
  files.push(probe);
  const report = evaluateProjectorFreeze({ files, policy, boundaries });
  assert.ok(
    report.findings.some((finding) => finding.code === policy.growthDisposition && finding.path === probe.relativePath),
    "an undeclared hand-authored projector file must be PROJECTOR_SURFACE_EXPANSION"
  );
});

test("the projector freeze fails when a frozen projector file grows a mechanic", () => {
  const policy = loadPolicy();
  const boundaries = loadDeclaredResolverBoundaries();
  const target = `${SUBJECT_ROOT}/expression-emitter.ts`;
  const files = loadSubjectFiles().map((file) => file.relativePath === target
    ? { ...file, content: `${file.content}\nexport function freezeProbe(value) { if (value) { throw new Error("freeze-probe"); } }\n` }
    : file);
  const report = evaluateProjectorFreeze({ files, policy, boundaries });
  assert.ok(
    report.findings.some((finding) => finding.code === policy.mechanicGrowthDisposition && finding.path === target),
    "an added mechanic in a frozen projector file must be PROJECTOR_MECHANIC_GROWTH"
  );
});

test("the projector freeze refuses a hand-authored executable it cannot measure", () => {
  const policy = loadPolicy();
  const boundaries = loadDeclaredResolverBoundaries();
  const probe = {
    relativePath: `${SUBJECT_ROOT}/__freeze-probe__/emitter.go`,
    content: "package main\n\nfunc main() {\n\tif true {\n\t\tpanic(\"freeze-probe\")\n\t}\n}\n"
  };
  const report = evaluateProjectorFreeze({ files: [probe], policy, boundaries });
  assert.ok(report.findings.some((finding) => finding.code === policy.unmeasurableDisposition));
});

test("declaring the central projector as a resolver boundary would hide it from the freeze", () => {
  const policy = loadPolicy();
  const abused = [...loadDeclaredResolverBoundaries(), { language: "probe", path: SUBJECT_ROOT }];
  assert.equal(abused.filter(coversSubjectRoot).length, 1, "the abuse guard must see a boundary covering the projector");
  const report = evaluateProjectorFreeze({ files: loadSubjectFiles(), policy, boundaries: abused });
  assert.equal(report.counted.length, 0, "an abused boundary would exempt the whole subject from measurement");
});
