"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("../conformance/discovers-language-bindings");

const EXCLUDED = new Set([".git", ".venv", "bin", "dist", "node_modules", "obj", "target", "__pycache__"]);

function walk(resolvedPath, files) {
  if (!fs.existsSync(resolvedPath)) return;
  const stat = fs.statSync(resolvedPath);
  if (stat.isFile()) {
    files.add(path.resolve(resolvedPath));
    return;
  }
  if (!stat.isDirectory() || EXCLUDED.has(path.basename(resolvedPath))) return;
  for (const entry of fs.readdirSync(resolvedPath, { withFileTypes: true })) {
    if (entry.isDirectory() && EXCLUDED.has(entry.name)) continue;
    walk(path.join(resolvedPath, entry.name), files);
  }
}

function consumerPlatformInputDigest(language, catalog) {
  const files = new Set();
  for (const common of [
    "package.json",
    "kernel/semantic-authority/consumer",
    "kernel/schemas/sda-language-mechanic-profile-resolution.schema.json",
    "kernel/schemas/sda-platform-capability-catalog.schema.json",
    "kernel/schemas/sda-platform-mechanic-parity.schema.json",
    "tools/consumer-projection"
  ]) walk(path.join(REPO_ROOT, common), files);
  for (const capability of catalog.capabilities.filter((item) => item.projectionTarget === language)) {
    walk(path.join(REPO_ROOT, capability.implementationRef), files);
    walk(path.join(REPO_ROOT, capability.conformanceRef), files);
  }
  const hash = crypto.createHash("sha256");
  for (const file of [...files].sort()) {
    const relative = path.relative(REPO_ROOT, file).split(path.sep).join("/");
    const content = fs.readFileSync(file);
    hash.update(`file:${relative}:${content.length}\0`);
    hash.update(content);
    hash.update("\0");
  }
  hash.update(`language:${language}\0`);
  return `sha256:${hash.digest("hex")}`;
}

function consumerProofIsCurrent(language, observation, catalog) {
  return Boolean(
    observation && observation.conforming &&
    observation.proofInputDigest === consumerPlatformInputDigest(language, catalog)
  );
}

module.exports = { consumerPlatformInputDigest, consumerProofIsCurrent };
