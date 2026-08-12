import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { invokeBatchFsShaper } from "./node-native-mechanic-providers.mjs";

test("batch filesystem shaper port invokes only a closed local configuration and returns receipt lineage", async () => {
  const base = await mkdtemp(path.join(tmpdir(), "sda-fs-shaper-port-"));
  try {
    const source = path.join(base, "source"); const target = path.join(base, "target");
    await mkdir(source); await mkdir(target); await writeFile(path.join(source, "candidate.txt"), "candidate");
    const result = await invokeBatchFsShaper({
      fsShaperRootRef: pathToFileURL("C:\\lab\\repos\\fs-shaper\\").href,
      sourceRootRef: pathToFileURL(source + path.sep).href,
      targetRootRef: pathToFileURL(target + path.sep).href,
      lineageMode: "retain-effect-lineage",
      lineage: ["consumer"],
      shape: { shapeId: "batch-port", authorities: { sourceWorkspace: "source", targetWorkspace: "target" }, policy: { missingSource: "reject", existingTarget: "reject", unmappedTargetBody: "preserve", sourceAfterCopy: "preserve", sourceAfterMove: "remove", pathTraversal: "reject", symbolicLinks: "reject" }, mappings: [{ mappingId: "candidate", source: { authority: "source", path: "candidate.txt" }, target: { authority: "target", path: "delivered/candidate.txt" }, transformation: { operation: "copy" } }] }
    }, {}, { rootExecutionId: "root" }, pathToFileURL(path.join(process.cwd(), "fixture", "binding.json")));
    assert.equal(result.carrierType, "batch-file-system-shape-evidence.v1"); assert.equal(result.receipt.disposition, "SHAPE_APPLIED");
    assert.equal(await readFile(path.join(target, "delivered", "candidate.txt"), "utf8"), "candidate");
    assert.deepEqual(result.effectLineage, ["consumer", "root"]);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test("batch filesystem shaper port rejects non-local authority", async () => {
  await assert.rejects(() => invokeBatchFsShaper({ fsShaperRootRef: "https://example.com/", sourceRootRef: "file:///source/", targetRootRef: "file:///target/", lineageMode: "retain-effect-lineage", shape: {} }, {}, { rootExecutionId: "root" }, pathToFileURL(path.join(process.cwd(), "fixture", "binding.json"))), /BATCH_FS_SHAPER_LOCAL_FILE_AUTHORITY_REQUIRED/);
});

test("batch filesystem shaper port accepts governed shape and roots from the current carrier", async () => {
  const base = await mkdtemp(path.join(tmpdir(), "sda-fs-shaper-carrier-"));
  try {
    const source = path.join(base, "source"); const target = path.join(base, "target");
    await mkdir(source); await mkdir(target); await writeFile(path.join(source, "candidate.txt"), "candidate");
    const input = { batch: { sourceRootRef: pathToFileURL(source + path.sep).href, targetRootRef: pathToFileURL(target + path.sep).href, shape: { shapeId: "carrier-port", authorities: { sourceWorkspace: "source", targetWorkspace: "target" }, policy: { missingSource: "reject", existingTarget: "reject", unmappedTargetBody: "preserve", sourceAfterCopy: "preserve", sourceAfterMove: "remove", pathTraversal: "reject", symbolicLinks: "reject" }, mappings: [{ mappingId: "candidate", source: { authority: "source", path: "candidate.txt" }, target: { authority: "target", path: "candidate.txt" }, transformation: { operation: "copy" } }] } } };
    const result = await invokeBatchFsShaper({ fsShaperRootRef: pathToFileURL("C:\\lab\\repos\\fs-shaper\\").href, shapePath: "batch.shape", sourceRootPath: "batch.sourceRootRef", targetRootPath: "batch.targetRootRef", lineageMode: "retain-effect-lineage" }, input, { rootExecutionId: "root" }, pathToFileURL(path.join(process.cwd(), "fixture", "binding.json")));
    assert.equal(result.receipt.disposition, "SHAPE_APPLIED");
    assert.equal(await readFile(path.join(target, "candidate.txt"), "utf8"), "candidate");
  } finally { await rm(base, { recursive: true, force: true }); }
});
