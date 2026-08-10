"use strict";

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { pathToFileURL } = require("node:url");
const test = require("node:test");
const assert = require("node:assert/strict");
const { REPO_ROOT } = require("../conformance/discovers-language-bindings");
const { main: projectLegacyNodeStructuralModel } = require("../projection/projects-node-structural-model");

const DIST_ROOT = path.join(REPO_ROOT, "artifacts", "tools", "dist");

function importDist(...segments) {
  return import(pathToFileURL(path.join(DIST_ROOT, ...segments)).href);
}

async function modules() {
  const [run, obligation] = await Promise.all([
    importDist("interfaces", "structural-model-projection", "run.js"),
    importDist(
      "capabilities",
      "structural-model-projection",
      "determine-projected-shape-equivalence",
      "obligation.js"
    )
  ]);
  return { ...run, ...obligation };
}

test("TypeScript Node structural projection plan is byte-identical to the legacy generator's output", async () => {
  const { runStructuralModelProjection } = await modules();

  const legacyRelativeOutDir = path.join("__test-tmp__", `legacy-structural-${process.pid}`);
  const legacyOutDir = path.join(REPO_ROOT, "languages", "node", legacyRelativeOutDir);
  try {
    projectLegacyNodeStructuralModel({ outputDirectory: legacyRelativeOutDir });
    const legacyFiles = new Map(
      fs.readdirSync(legacyOutDir)
        .filter((f) => f.endsWith(".ts"))
        .map((f) => [f, fs.readFileSync(path.join(legacyOutDir, f), "utf8")])
    );

    const result = await runStructuralModelProjection({
      repositoryRoot: REPO_ROOT,
      executionId: "parity-structural-model-projection"
    });

    assert.equal(result.reproduction.obligationDisposition.kind, "SATISFIED");
    assert.equal(result.reproduction.experienceDisposition, "REALIZED");

    const planFiles = new Map(result.reproduction.evidence.files.map((f) => [f.relativePath, f.content]));
    assert.deepEqual([...planFiles.keys()].sort(), [...legacyFiles.keys()].sort());
    for (const [name, content] of legacyFiles) {
      assert.equal(planFiles.get(name), content, `content mismatch for ${name}`);
    }

    assert.equal(result.equivalence.obligationDisposition.kind, "SATISFIED");
    assert.equal(result.equivalence.experienceDisposition, "REALIZED");
    assert.equal(result.equivalence.evidence.matchCount, result.equivalence.evidence.totalCount);
  } finally {
    fs.rmSync(legacyOutDir, { recursive: true, force: true });
  }
});

test("running the reproduction twice produces byte-identical plans (deterministic regeneration)", async () => {
  const { runStructuralModelProjection } = await modules();
  const first = await runStructuralModelProjection({ repositoryRoot: REPO_ROOT, executionId: "determinism-1" });
  const second = await runStructuralModelProjection({ repositoryRoot: REPO_ROOT, executionId: "determinism-2" });
  assert.deepEqual(first.reproduction.evidence.files, second.reproduction.evidence.files);
});

test("shape equivalence obligation flags mismatches and dangling-only types", async () => {
  const { DetermineProjectedShapeEquivalenceObligation } = await modules();
  const obligation = new DetermineProjectedShapeEquivalenceObligation();

  const allMatch = obligation.evaluate({
    results: [{ typeName: "A", status: "MATCH" }],
    matchCount: 1,
    totalCount: 1
  });
  assert.equal(allMatch.kind, "SATISFIED");

  const withMismatch = obligation.evaluate({
    results: [
      { typeName: "A", status: "MATCH" },
      { typeName: "B", status: "MISMATCH", detail: "x" },
      { typeName: "C", status: "GENERATED_ONLY" }
    ],
    matchCount: 1,
    totalCount: 3
  });
  assert.equal(withMismatch.kind, "NOT_SATISFIED");
});
