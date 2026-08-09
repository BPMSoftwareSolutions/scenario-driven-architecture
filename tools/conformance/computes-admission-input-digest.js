"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("./discovers-language-bindings");
const { conformanceManifestPath } = require("./evaluates-shape-conformance");

const EXCLUDED_DIRECTORIES = new Set([
  ".git", ".mypy_cache", ".pytest_cache", ".venv", "__pycache__", "bin", "dist", "node_modules", "obj", "target"
]);

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

function walk(resolvedPath, files) {
  if (!fs.existsSync(resolvedPath)) return;
  const stat = fs.statSync(resolvedPath);
  if (stat.isFile()) {
    files.add(path.resolve(resolvedPath));
    return;
  }
  if (!stat.isDirectory() || EXCLUDED_DIRECTORIES.has(path.basename(resolvedPath))) return;
  for (const entry of fs.readdirSync(resolvedPath, { withFileTypes: true })) {
    if (entry.isDirectory() && EXCLUDED_DIRECTORIES.has(entry.name)) continue;
    walk(path.join(resolvedPath, entry.name), files);
  }
}

function observedBehavior(language) {
  const observationPath = path.join(REPO_ROOT, "artifacts", "conformance", "behavioral-observations.json");
  if (!fs.existsSync(observationPath)) return { missing: true };
  const document = JSON.parse(fs.readFileSync(observationPath, "utf8"));
  return document.results && document.results[language] ? document.results[language] : { missing: true };
}

function computeAdmissionInputDigest(obligation) {
  const { language, binding } = obligation;
  const languageRoot = path.join(REPO_ROOT, "languages", language);
  const bindingPath = obligation.bindingPath || path.join(
    languageRoot,
    "binding",
    `scenario-kernel-${language}.binding.json`
  );
  const files = new Set();

  for (const commonPath of [
    "package.json",
    "kernel/contracts",
    "kernel/schemas",
    "kernel/specification",
    "conformance",
    "tools/conformance"
  ]) walk(path.join(REPO_ROOT, commonPath), files);
  walk(bindingPath, files);
  walk(conformanceManifestPath(language, binding), files);
  for (const relativePath of Object.values(binding.projectReferences || {})) {
    walk(path.join(languageRoot, relativePath), files);
  }

  const hash = crypto.createHash("sha256");
  for (const file of [...files].sort()) {
    const relativePath = path.relative(REPO_ROOT, file).split(path.sep).join("/");
    const content = fs.readFileSync(file);
    hash.update(`file:${relativePath}:${content.length}\0`);
    hash.update(content);
    hash.update("\0");
  }
  hash.update(`binding:${JSON.stringify(stable(binding))}\0`);
  hash.update(`behavioral:${JSON.stringify(stable(observedBehavior(language)))}\0`);
  return `sha256:${hash.digest("hex")}`;
}

function admissionArtifactIsCurrent(obligation, artifact) {
  return Boolean(
    artifact &&
    typeof artifact.proofInputDigest === "string" &&
    artifact.proofInputDigest === computeAdmissionInputDigest(obligation)
  );
}

module.exports = { computeAdmissionInputDigest, admissionArtifactIsCurrent, stable };
