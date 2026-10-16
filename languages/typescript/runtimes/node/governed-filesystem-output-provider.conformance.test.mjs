import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { observeGovernedFilesystemOutput } from "./node-mechanic-registry-loader.mjs";
import { createPlatformEffectProvider } from "./semantic-execution-graph-effect-provider.mjs";

const ROOT_CONTEXT = Object.freeze({ rootExecutionId: "governed-filesystem-output.conformance" });

function sha256(bytes) {
  return `sha256:${crypto.createHash("sha256").update(bytes).digest("hex")}`;
}

function temporaryRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sda-filesystem-output-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return fs.realpathSync(root);
}

function payloadFor(bytes) {
  return {
    artifact: { contentDigest: sha256(bytes), byteLength: bytes.length },
    contentBase64: bytes.toString("base64")
  };
}

function requestFor(payload) {
  return { contractId: "governed-filesystem-output-input.v1", payload };
}

function configurationFor(root, relativePath, overrides = {}) {
  return { allowedRoots: [root], relativePath, mediaType: "text/markdown", ...overrides };
}

test("delivers a bounded artifact to a nested path under an allowed root with readback evidence", (t) => {
  const root = temporaryRoot(t);
  const bytes = Buffer.from("# retained artifact\ncafé ✓\n", "utf8");
  const outcome = observeGovernedFilesystemOutput(
    configurationFor(root, "nested/dir/artifact.md"),
    requestFor(payloadFor(bytes)),
    ROOT_CONTEXT
  );
  assert.equal(outcome.contractId, "governed-filesystem-output-evidence.v1");
  assert.equal(outcome.disposition, "DELIVERED");
  assert.equal(outcome.surface, "filesystem");
  assert.equal(outcome.path, path.join(root, "nested", "dir", "artifact.md"));
  assert.equal(outcome.mediaType, "text/markdown");
  assert.equal(outcome.byteLength, bytes.length);
  assert.equal(outcome.contentDigest, sha256(bytes));
  const readback = fs.readFileSync(outcome.path);
  assert.deepEqual(readback, bytes);
  assert.equal(sha256(readback), outcome.contentDigest);
});

test("traversal, absolute destinations, and unauthorized roots refuse FILESYSTEM_ROOT_UNAUTHORIZED", (t) => {
  const root = temporaryRoot(t);
  const bytes = Buffer.from("authority proof\n", "utf8");

  const traversal = observeGovernedFilesystemOutput(
    configurationFor(root, "nested/../escaped.md"),
    requestFor(payloadFor(bytes)),
    ROOT_CONTEXT
  );
  assert.equal(traversal.disposition, "refused");
  assert.equal(traversal.reasonCode, "FILESYSTEM_ROOT_UNAUTHORIZED");
  assert.equal(fs.existsSync(path.join(root, "escaped.md")), false);

  const absolute = observeGovernedFilesystemOutput(
    configurationFor(root, path.join(root, "absolute-escape.md")),
    requestFor(payloadFor(bytes)),
    ROOT_CONTEXT
  );
  assert.equal(absolute.reasonCode, "FILESYSTEM_ROOT_UNAUTHORIZED");

  const unauthorized = observeGovernedFilesystemOutput(
    configurationFor(path.join(root, "not-a-root"), "artifact.md"),
    requestFor(payloadFor(bytes)),
    ROOT_CONTEXT
  );
  assert.equal(unauthorized.reasonCode, "FILESYSTEM_ROOT_UNAUTHORIZED");
});

test("an intermediate symlink pointing outside the allowed root refuses FILESYSTEM_ROOT_UNAUTHORIZED", (t) => {
  const root = temporaryRoot(t);
  const outside = temporaryRoot(t);
  const link = path.join(root, "escape-link");
  try {
    fs.symlinkSync(outside, link, "junction");
  } catch {
    // symlink creation is not permitted on every host; the pinned design only applies where it is
    t.skip("symlink creation is not permitted on this host");
    return;
  }
  const bytes = Buffer.from("symlink escape proof\n", "utf8");
  const outcome = observeGovernedFilesystemOutput(
    configurationFor(root, "escape-link/escaped.md"),
    requestFor(payloadFor(bytes)),
    ROOT_CONTEXT
  );
  assert.equal(outcome.disposition, "refused");
  assert.equal(outcome.reasonCode, "FILESYSTEM_ROOT_UNAUTHORIZED");
  assert.equal(fs.existsSync(path.join(outside, "escaped.md")), false);
});

test("a destination symlink refuses FILESYSTEM_ROOT_UNAUTHORIZED and never follows the link", (t) => {
  const root = temporaryRoot(t);
  const outside = temporaryRoot(t);
  const outsideFile = path.join(outside, "outside.txt");
  fs.writeFileSync(outsideFile, "outside\n");
  const link = path.join(root, "escape-file-link");
  try {
    fs.symlinkSync(outsideFile, link, "file");
  } catch {
    // symlink creation is not permitted on every host; the pinned design only applies where it is
    t.skip("symlink creation is not permitted on this host");
    return;
  }
  const bytes = Buffer.from("destination symlink proof\n", "utf8");
  const outcome = observeGovernedFilesystemOutput(
    configurationFor(root, "escape-file-link"),
    requestFor(payloadFor(bytes)),
    ROOT_CONTEXT
  );
  assert.equal(outcome.reasonCode, "FILESYSTEM_ROOT_UNAUTHORIZED");
  assert.equal(fs.readFileSync(outsideFile, "utf8"), "outside\n");
});

test("overwrite refuses by default and replace rewrites with readback evidence", (t) => {
  const root = temporaryRoot(t);
  const first = Buffer.from("first generation\n", "utf8");
  const second = Buffer.from("second generation\n", "utf8");
  const configuration = configurationFor(root, "policy/artifact.txt");

  const delivered = observeGovernedFilesystemOutput(configuration, requestFor(payloadFor(first)), ROOT_CONTEXT);
  assert.equal(delivered.disposition, "DELIVERED");

  const defaultRefusal = observeGovernedFilesystemOutput(configuration, requestFor(payloadFor(second)), ROOT_CONTEXT);
  assert.equal(defaultRefusal.disposition, "refused");
  assert.equal(defaultRefusal.reasonCode, "FILESYSTEM_OVERWRITE_REFUSED");
  assert.deepEqual(fs.readFileSync(delivered.path), first);

  const replacement = observeGovernedFilesystemOutput(
    { ...configuration, overwrite: "replace" },
    requestFor(payloadFor(second)),
    ROOT_CONTEXT
  );
  assert.equal(replacement.disposition, "DELIVERED");
  assert.equal(replacement.byteLength, second.length);
  assert.equal(replacement.contentDigest, sha256(second));
  assert.deepEqual(fs.readFileSync(replacement.path), second);
});

test("artifact failures refuse with unresolved, mismatch, and oversize codes", (t) => {
  const root = temporaryRoot(t);
  const bytes = Buffer.from("artifact discipline\n", "utf8");
  const configuration = configurationFor(root, "artifact/evidence.txt");

  const unresolved = observeGovernedFilesystemOutput(
    configuration,
    requestFor({ artifact: { contentDigest: sha256(bytes), byteLength: bytes.length } }),
    ROOT_CONTEXT
  );
  assert.equal(unresolved.disposition, "refused");
  assert.equal(unresolved.reasonCode, "FILESYSTEM_ARTIFACT_UNRESOLVED");

  const undecodable = observeGovernedFilesystemOutput(
    configuration,
    requestFor({ artifact: { contentDigest: sha256(bytes), byteLength: bytes.length }, contentBase64: "not*base64" }),
    ROOT_CONTEXT
  );
  assert.equal(undecodable.reasonCode, "FILESYSTEM_ARTIFACT_UNRESOLVED");

  const malformedReference = observeGovernedFilesystemOutput(
    configuration,
    requestFor({ artifact: { contentDigest: "sha256:xyz", byteLength: bytes.length }, contentBase64: bytes.toString("base64") }),
    ROOT_CONTEXT
  );
  assert.equal(malformedReference.reasonCode, "FILESYSTEM_ARTIFACT_UNRESOLVED");

  const digestMismatch = observeGovernedFilesystemOutput(
    configuration,
    requestFor({ artifact: { contentDigest: sha256(Buffer.from("other bytes\n")), byteLength: bytes.length }, contentBase64: bytes.toString("base64") }),
    ROOT_CONTEXT
  );
  assert.equal(digestMismatch.reasonCode, "FILESYSTEM_ARTIFACT_DIGEST_MISMATCH");

  const lengthMismatch = observeGovernedFilesystemOutput(
    configuration,
    requestFor({ artifact: { contentDigest: sha256(bytes), byteLength: bytes.length + 1 }, contentBase64: bytes.toString("base64") }),
    ROOT_CONTEXT
  );
  assert.equal(lengthMismatch.reasonCode, "FILESYSTEM_ARTIFACT_DIGEST_MISMATCH");

  const oversized = observeGovernedFilesystemOutput(
    { ...configuration, maximumBytes: 8 },
    requestFor(payloadFor(bytes)),
    ROOT_CONTEXT
  );
  assert.equal(oversized.reasonCode, "FILESYSTEM_ARTIFACT_OVERSIZED");

  assert.equal(fs.existsSync(path.join(root, "artifact")), false);
});

test("a parent colliding with an existing file refuses FILESYSTEM_WRITE_FAILED with the OS cause", (t) => {
  const root = temporaryRoot(t);
  const collision = path.join(root, "collision.txt");
  fs.writeFileSync(collision, "existing file\n");
  const bytes = Buffer.from("write failure proof\n", "utf8");
  const outcome = observeGovernedFilesystemOutput(
    configurationFor(root, "collision.txt/nested/evidence.txt"),
    requestFor(payloadFor(bytes)),
    ROOT_CONTEXT
  );
  assert.equal(outcome.disposition, "refused");
  assert.equal(outcome.reasonCode, "FILESYSTEM_WRITE_FAILED");
  assert.equal(typeof outcome.detail, "string");
  assert.match(outcome.detail, /EEXIST|ENOTDIR|EPERM/u);
  assert.equal(fs.readFileSync(collision, "utf8"), "existing file\n");
});

test("multi-root authority accepts a destination under any allowed root and nested overlaps", (t) => {
  const first = temporaryRoot(t);
  const second = temporaryRoot(t);
  const bytes = Buffer.from("multi-root delivery\n", "utf8");

  const delivered = observeGovernedFilesystemOutput(
    { allowedRoots: [first, second], relativePath: "multi/report.md", mediaType: "text/markdown" },
    requestFor(payloadFor(bytes)),
    ROOT_CONTEXT
  );
  assert.equal(delivered.disposition, "DELIVERED");
  assert.equal(delivered.path, path.join(first, "multi", "report.md"));
  assert.deepEqual(fs.readFileSync(delivered.path), bytes);

  const nested = path.join(second, "nested");
  fs.mkdirSync(nested);
  const overlap = observeGovernedFilesystemOutput(
    { allowedRoots: [second, nested], relativePath: "nested/overlap.md", mediaType: "text/markdown" },
    requestFor(payloadFor(bytes)),
    ROOT_CONTEXT
  );
  assert.equal(overlap.disposition, "DELIVERED");
  assert.equal(overlap.path, path.join(nested, "overlap.md"));
  assert.deepEqual(fs.readFileSync(overlap.path), bytes);
});

test("multi-root symlink resolution delivers under a later allowed root and refuses when every root escapes", (t) => {
  const first = temporaryRoot(t);
  const second = temporaryRoot(t);
  const outside = temporaryRoot(t);
  const bytes = Buffer.from("multi-root symlink discipline\n", "utf8");
  try {
    fs.symlinkSync(outside, path.join(first, "link"), "junction");
  } catch {
    t.skip("symlink creation is not permitted on this host");
    return;
  }

  const delivered = observeGovernedFilesystemOutput(
    { allowedRoots: [first, second], relativePath: "link/known.md", mediaType: "text/markdown" },
    requestFor(payloadFor(bytes)),
    ROOT_CONTEXT
  );
  assert.equal(delivered.disposition, "DELIVERED");
  assert.equal(delivered.path, path.join(second, "link", "known.md"));
  assert.deepEqual(fs.readFileSync(delivered.path), bytes);
  assert.equal(fs.existsSync(path.join(outside, "known.md")), false);

  try {
    fs.symlinkSync(outside, path.join(first, "escape"), "junction");
    fs.symlinkSync(outside, path.join(second, "escape"), "junction");
  } catch {
    t.skip("symlink creation is not permitted on this host");
    return;
  }
  const refused = observeGovernedFilesystemOutput(
    { allowedRoots: [first, second], relativePath: "escape/denied.md", mediaType: "text/markdown" },
    requestFor(payloadFor(bytes)),
    ROOT_CONTEXT
  );
  assert.equal(refused.disposition, "refused");
  assert.equal(refused.reasonCode, "FILESYSTEM_ROOT_UNAUTHORIZED");
  assert.equal(fs.existsSync(path.join(outside, "denied.md")), false);
});

test("the platform effect ports map dispatches sda-governed-filesystem-output-port.v1", async (t) => {
  const root = temporaryRoot(t);
  const bytes = Buffer.from("dispatch evidence\n", "utf8");
  const invokePlatformEffect = createPlatformEffectProvider();
  const { outcomeValue } = await invokePlatformEffect(requestFor(payloadFor(bytes)), {
    rootExecutionId: "governed-filesystem-output.dispatch",
    configuration: {
      binding: {
        platformCapabilityId: "sda-governed-filesystem-output-port.v1",
        configuration: configurationFor(root, "dispatch/evidence.txt")
      }
    }
  });
  assert.equal(outcomeValue.disposition, "DELIVERED");
  assert.equal(outcomeValue.surface, "filesystem");
  assert.deepEqual(fs.readFileSync(outcomeValue.path), bytes);
});
