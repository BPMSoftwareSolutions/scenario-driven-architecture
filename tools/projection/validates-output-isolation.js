"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("../conformance/discovers-language-bindings");

const STRUCTURAL_PROFILE_PATHS = {
  csharp: path.join(REPO_ROOT, "languages", "csharp", "projection", "scenario-kernel-csharp.projection.json"),
  java: path.join(REPO_ROOT, "languages", "java", "projection", "scenario-kernel-java.projection.json"),
  node: path.join(REPO_ROOT, "languages", "node", "projection", "scenario-kernel-node.projection.json"),
  python: path.join(REPO_ROOT, "languages", "python", "projection", "scenario-kernel-python.projection.json")
};

function normalize(p) {
  return p.replace(/\/+$/, "");
}

function overlaps(a, b) {
  const na = normalize(a);
  const nb = normalize(b);
  return na === nb || na.startsWith(`${nb}/`) || nb.startsWith(`${na}/`);
}

/**
 * Formalizes, as a permanent guardrail, a bug this project caught by hand
 * while building execution-vector projection: a language's execution-
 * vector output directory landed inside its own structural output
 * directory, so the next structural regeneration would have silently
 * deleted the execution-vector files (each projector's cleanup step
 * deletes every matching file directly inside its own outDir before
 * writing). Collects every declared output directory (structural
 * outputDirectory + executionMechanics.kernelOutputDirectory, where
 * present) PER LANGUAGE and checks every pair for overlap — same or
 * nested, in either direction. Cross-language collisions aren't checked;
 * different languages' output trees can never collide by construction
 * (languages/csharp/... vs languages/node/... share no path prefix).
 */
function validateOutputIsolation() {
  const conflicts = [];

  for (const [language, profilePath] of Object.entries(STRUCTURAL_PROFILE_PATHS)) {
    if (!fs.existsSync(profilePath)) continue;
    const profile = JSON.parse(fs.readFileSync(profilePath, "utf8"));

    const declared = [];
    if (profile.outputDirectory) {
      declared.push({ label: "structural outputDirectory", dir: profile.outputDirectory });
    }
    if (profile.executionMechanics && profile.executionMechanics.kernelOutputDirectory) {
      declared.push({
        label: "executionMechanics.kernelOutputDirectory",
        dir: profile.executionMechanics.kernelOutputDirectory
      });
    }

    for (let i = 0; i < declared.length; i++) {
      for (let j = i + 1; j < declared.length; j++) {
        if (overlaps(declared[i].dir, declared[j].dir)) {
          conflicts.push({
            language,
            a: declared[i],
            b: declared[j],
            reason: `'${declared[i].dir}' and '${declared[j].dir}' are the same directory or one nests inside the other`
          });
        }
      }
    }
  }

  return { valid: conflicts.length === 0, conflicts };
}

module.exports = { validateOutputIsolation };
