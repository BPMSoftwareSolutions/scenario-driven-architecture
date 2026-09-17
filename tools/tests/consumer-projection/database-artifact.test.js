"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const test = require("node:test");
const assert = require("node:assert/strict");
const { REPO_ROOT, createReferenceWorkspace } = require("./reference-workspace.cjs");
const { projectConsumerCapability } = require("../../../artifacts/tools/dist/interfaces/consumer-projection/project.js");
const { AjvSchemaAdmission } = require("../../../artifacts/tools/dist/adapters/contracts/ajv-schema-admission.cjs");

const DATABASE_ARTIFACT_PATH = "database/publish-projected-bodies.sql";
const GENERATION_KEY = "projected-body-generation.v1";

const sha256 = (value) => `sha256:${crypto.createHash("sha256").update(value).digest("hex")}`;

function readManifest(result) {
  return JSON.parse(fs.readFileSync(path.join(result.outDir, "projection-manifest.json"), "utf8"));
}

function bodyEntries(manifest, artifact) {
  const declared = new Map(manifest.files.map((file) => [file.path, file]));
  return artifact.bodies.map((body) => declared.get(body.relativePath));
}

test("the database artifact target is additive and the filesystem target is unchanged", async () => {
  const workspaceRoot = createReferenceWorkspace();
  const result = await projectConsumerCapability(workspaceRoot, { repositoryRoot: REPO_ROOT });
  const manifest = readManifest(result);
  assert.equal(manifest.databaseArtifact, undefined);
  assert.equal(fs.existsSync(path.join(result.outDir, "database")), false);
  assert.ok(fs.existsSync(path.join(result.outDir, "projection-conformance.json")));
});

test("the database artifact carries the estate's row shape, generation key and manifest listing", async () => {
  const workspaceRoot = createReferenceWorkspace();
  const result = await projectConsumerCapability(workspaceRoot, { repositoryRoot: REPO_ROOT, databaseArtifact: {} });
  const capabilityId = String(result.capability.capabilityId);
  const manifest = readManifest(result);
  const artifact = manifest.databaseArtifact;
  assert.ok(artifact, "manifest.databaseArtifact is missing");
  assert.equal(artifact.artifactType, "projected-bodies-database-artifact.v1");
  assert.equal(artifact.artifactPath, DATABASE_ARTIFACT_PATH);
  assert.equal(artifact.capabilityId, capabilityId);
  assert.equal(artifact.generationKey, GENERATION_KEY);
  assert.equal(artifact.disposition, "ROLLBACK");

  const sql = fs.readFileSync(path.join(result.outDir, DATABASE_ARTIFACT_PATH), "utf8");
  assert.equal(artifact.artifactDigest, sha256(sql));
  assert.ok(sql.trimEnd().endsWith("ROLLBACK TRANSACTION;\n-- Verification only: nothing is written. Install with a COMMIT disposition."));
  for (const fragment of [
    "INSERT source.estate_snapshot (snapshot_digest, estate_manifest_digest, source_head, captured_at)",
    "INSERT source.content_object (content_digest, content_bytes, byte_length)",
    "INSERT source.source_appearance (estate_snapshot_pk, content_object_pk, appearance_digest, source_path, source_class, container_locator, capsule_digest, referenced_authority_digest, entry_id)",
    "'PROJECTED_BODY'",
    `N'projected-bodies/${capabilityId}/`,
    "SELECT '1_generation' AS result_set",
    "SELECT '2_capability_listing' AS result_set",
    "SELECT '3_manifest_conformance' AS result_set",
    "SELECT '4_hot_path_isolation' AS result_set",
    "BEGIN TRANSACTION;"
  ]) {
    assert.ok(sql.includes(fragment), `missing SQL fragment: ${fragment}`);
  }

  // The generation is a pure function of the capability and the manifest
  // digest, and the manifest digest is recomputable from the published entries
  // of exactly the listed bodies.
  assert.equal(artifact.generation, sha256(`${GENERATION_KEY}|${capabilityId}|${artifact.manifestDigest.slice("sha256:".length)}`));
  const entries = bodyEntries(manifest, artifact);
  assert.equal(entries.length, artifact.bodies.length);
  assert.ok(entries.every((entry) => entry), "a listed body is absent from the projection manifest");
  const canonical = entries.map((entry) => ({
    path: entry.path,
    executableOrigin: entry.executableOrigin,
    sha256: entry.sha256,
    digest: entry.digest
  }));
  assert.equal(artifact.manifestDigest, sha256(JSON.stringify(canonical)));

  // The body list is sorted, excludes the artifact itself, and carries the
  // published bytes and content addresses.
  const paths = artifact.bodies.map((body) => body.relativePath);
  assert.deepEqual(paths, [...paths].sort((left, right) => left.localeCompare(right)));
  assert.ok(!paths.some((relativePath) => relativePath.startsWith("database/")));
  for (const body of artifact.bodies) {
    const entry = manifest.files.find((file) => file.path === body.relativePath);
    assert.ok(entry, `missing manifest entry for ${body.relativePath}`);
    assert.equal(body.digest, entry.digest);
    assert.equal(body.byteLength, Buffer.byteLength(fs.readFileSync(path.join(result.outDir, body.relativePath)), "utf8"));
    assert.ok(["node", "csharp", "python", "shared"].includes(body.projectionTarget));
    assert.ok(sql.includes(`0x${body.digest.slice("sha256:".length)}`), `missing digest literal for ${body.relativePath}`);
  }
  assert.ok(artifact.bodies.some((body) => body.relativePath === "projection-conformance.json"), "sterility proof body missing");

  const validation = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel", "schemas"))
    .validate(artifact, "projected-bodies-database-artifact.schema.json");
  assert.equal(validation.valid, true, JSON.stringify(validation.errors));
});

test("the database artifact is deterministic and the commit disposition only flips the footer", async () => {
  const first = await projectConsumerCapability(createReferenceWorkspace(), { repositoryRoot: REPO_ROOT, databaseArtifact: {} });
  const second = await projectConsumerCapability(createReferenceWorkspace(), { repositoryRoot: REPO_ROOT, databaseArtifact: {} });
  const firstSql = fs.readFileSync(path.join(first.outDir, DATABASE_ARTIFACT_PATH), "utf8");
  const secondSql = fs.readFileSync(path.join(second.outDir, DATABASE_ARTIFACT_PATH), "utf8");
  assert.equal(firstSql, secondSql);
  assert.equal(first.databaseArtifact.generation, second.databaseArtifact.generation);
  assert.equal(first.databaseArtifact.manifestDigest, second.databaseArtifact.manifestDigest);

  const committed = await projectConsumerCapability(createReferenceWorkspace(), {
    repositoryRoot: REPO_ROOT,
    databaseArtifact: { disposition: "COMMIT" }
  });
  const committedSql = fs.readFileSync(path.join(committed.outDir, DATABASE_ARTIFACT_PATH), "utf8");
  assert.ok(committedSql.trimEnd().endsWith("COMMIT TRANSACTION;\n-- Installed copy: the generation, the content objects and the mapping rows persist."));
  assert.equal(committed.databaseArtifact.disposition, "COMMIT");
  assert.equal(committed.databaseArtifact.generation, first.databaseArtifact.generation);
  assert.equal(committed.databaseArtifact.manifestDigest, first.databaseArtifact.manifestDigest);
  assert.notEqual(committed.databaseArtifact.artifactDigest, first.databaseArtifact.artifactDigest);
});

test("the projector CLI selects the database artifact target and reports the generation", () => {
  const { execFileSync } = require("node:child_process");
  const workspaceRoot = createReferenceWorkspace();
  const cli = path.join(REPO_ROOT, "artifacts", "tools", "dist", "interfaces", "consumer-projection", "project.js");
  const output = execFileSync(process.execPath, [cli, workspaceRoot, "--database-artifact=commit"], { cwd: REPO_ROOT, encoding: "utf8" });
  assert.match(output, /Database artifact 'database\/publish-projected-bodies\.sql' \(\d+ body row\(s\), generation sha256:[0-9a-f]{64}, COMMIT\)\./);
  const manifest = readManifest({ outDir: path.join(workspaceRoot, "projected") });
  assert.equal(manifest.databaseArtifact.disposition, "COMMIT");
  assert.ok(fs.readFileSync(path.join(workspaceRoot, "projected", DATABASE_ARTIFACT_PATH), "utf8").includes("COMMIT TRANSACTION;"));
});

test("a custom database artifact path stays inside the projected database directory", async () => {
  const workspaceRoot = createReferenceWorkspace();
  const result = await projectConsumerCapability(workspaceRoot, {
    repositoryRoot: REPO_ROOT,
    databaseArtifact: { relativePath: "database/custom/publish.sql" }
  });
  assert.ok(fs.existsSync(path.join(result.outDir, "database", "custom", "publish.sql")));
  assert.equal(result.databaseArtifact.artifactPath, "database/custom/publish.sql");
  await assert.rejects(
    projectConsumerCapability(workspaceRoot, {
      repositoryRoot: REPO_ROOT,
      databaseArtifact: { relativePath: "escaped/publish.sql" }
    }),
    /PROJECTED_BODIES_DATABASE_ARTIFACT/
  );
});
