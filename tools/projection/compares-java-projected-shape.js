#!/usr/bin/env node
"use strict";

/**
 * Confirms that each admitted Java semantic-object sourceRef resolves to the
 * projected record and record components claimed by the conformance manifest.
 */
const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("../conformance/discovers-language-bindings");

const MANIFEST_PATH = path.join(
  REPO_ROOT,
  "languages",
  "java",
  "conformance",
  "scenario-kernel-java.conformance.json"
);

function main() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  const results = manifest.semanticObjects.map((object) => {
    const typeName = object.embodiment.typeName.split(".").pop();
    const sourcePath = path.join(REPO_ROOT, object.embodiment.sourceRef);
    if (!fs.existsSync(sourcePath)) return { typeName, status: "HAND_WRITTEN_ONLY", detail: "sourceRef missing" };
    const source = fs.readFileSync(sourcePath, "utf8");
    const record = new RegExp(`public\\s+record\\s+${typeName}\\s*\\(([\\s\\S]*?)\\)\\s*\\{`).exec(source);
    if (!record) return { typeName, status: "MISMATCH", detail: "projected record declaration missing" };
    const missingMembers = (object.memberMappings || [])
      .map((mapping) => mapping.member)
      .filter((member) => !new RegExp(`\\b${member}\\b`).test(record[1]));
    return missingMembers.length === 0
      ? { typeName, status: "MATCH" }
      : { typeName, status: "MISMATCH", detail: `record components missing: ${missingMembers.join(", ")}` };
  });
  for (const result of results) {
    console.log(`${result.status.padEnd(18)} ${result.typeName}${result.detail ? ` — ${result.detail}` : ""}`);
  }
  return results;
}

if (require.main === module) main();

module.exports = { main };
