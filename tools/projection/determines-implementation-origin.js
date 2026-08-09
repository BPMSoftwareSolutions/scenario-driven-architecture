"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("../conformance/discovers-language-bindings");
const { conformanceManifestPath } = require("../conformance/evaluates-shape-conformance");

const PROFILE_PATHS = {
  csharp: path.join(REPO_ROOT, "languages", "csharp", "projection", "scenario-kernel-csharp.projection.json"),
  node: path.join(REPO_ROOT, "languages", "node", "projection", "scenario-kernel-node.projection.json"),
  python: path.join(REPO_ROOT, "languages", "python", "projection", "scenario-kernel-python.projection.json")
};

/**
 * Computes, never asserts, whether a language's ADMITTED embodiment (the
 * conformance manifest's declared semanticObjects) is hand-authored or
 * projected — by checking each entry's real embodiment.sourceRef against
 * that language's projection profile's own declared outputDirectory.
 * sourceRef and outputDirectory are both forward-slash repo-relative
 * strings in every manifest/profile in this project (JSON data, not OS
 * paths) — compared directly as such, deliberately not run through
 * path.join/path.sep, so this behaves identically regardless of the host
 * OS's separator.
 *
 * This is informational only — see evaluates-admission.js's own comment
 * on why implementationOrigin never participates in
 * blockingObligations/notReadyObligations/admissionDisposition. A
 * language with no projection profile at all (or a manifest that hasn't
 * populated semanticObjects yet) reports UNKNOWN rather than guessing.
 */
function determineImplementationOrigin(obligation) {
  const { language, binding } = obligation;
  const profilePath = PROFILE_PATHS[language];
  if (!profilePath || !fs.existsSync(profilePath)) {
    return { origin: "UNKNOWN", reason: `no projection profile declared for language "${language}"` };
  }

  const manifestPath = conformanceManifestPath(language, binding);
  if (!fs.existsSync(manifestPath)) {
    return { origin: "UNKNOWN", reason: "no conformance manifest found" };
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const semanticObjects = manifest.semanticObjects || [];
  const profile = JSON.parse(fs.readFileSync(profilePath, "utf8"));
  const generatedPrefix = `languages/${language}/${profile.outputDirectory}/`;

  let projectedCount = 0;
  let handWrittenCount = 0;
  for (const obj of semanticObjects) {
    const sourceRef = obj.embodiment && obj.embodiment.sourceRef;
    if (!sourceRef) continue;
    if (sourceRef.startsWith(generatedPrefix)) {
      projectedCount++;
    } else {
      handWrittenCount++;
    }
  }

  if (projectedCount === 0 && handWrittenCount === 0) {
    return { origin: "UNKNOWN", reason: "no semanticObjects entry declares an embodiment.sourceRef" };
  }
  if (projectedCount > 0 && handWrittenCount > 0) {
    return { origin: "MIXED", projectedCount, handWrittenCount };
  }
  return { origin: projectedCount > 0 ? "PROJECTED" : "HAND_AUTHORED", projectedCount, handWrittenCount };
}

module.exports = { determineImplementationOrigin };
