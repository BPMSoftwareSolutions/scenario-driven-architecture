#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { discoverLanguageBindings, REPO_ROOT } = require("./discovers-language-bindings");

const requiredLanguages = [...new Set(discoverLanguageBindings().map(({ language }) => language))].sort();
const evidenceSets = [
  {
    name: "behavioral conformance",
    path: "artifacts/conformance/behavioral-observations.json",
    satisfied: (result) => result.toolchainAvailable === true && result.ran === true && result.conforming === true
  },
  {
    name: "structural projection",
    path: "artifacts/projection/projection-observations.json",
    satisfied: (result) => result.disposition === "SATISFIED" && result.conforming === true
  },
  {
    name: "execution-vector projection",
    path: "artifacts/projection/execution-vector-observations.json",
    satisfied: (result) => result.disposition === "SATISFIED" && result.conforming === true
  },
  {
    name: "execution closure",
    path: "artifacts/conformance/execution-closure-observations.json",
    satisfied: (result) => result.disposition === "SATISFIED" && result.conforming === true
  },
  {
    name: "consumer platform",
    path: "artifacts/conformance/consumer-platform-observations.json",
    satisfied: (result) => result.disposition === "SATISFIED" && result.conforming === true
  }
];

const failures = [];
for (const evidenceSet of evidenceSets) {
  const evidencePath = path.join(REPO_ROOT, evidenceSet.path);
  if (!fs.existsSync(evidencePath)) {
    failures.push(`${evidenceSet.name}: evidence was not produced`);
    continue;
  }
  const evidence = JSON.parse(fs.readFileSync(evidencePath, "utf8"));
  for (const language of requiredLanguages) {
    const result = evidence.results?.[language];
    if (!result) {
      failures.push(`${evidenceSet.name}/${language}: observation is absent`);
    } else if (!evidenceSet.satisfied(result)) {
      failures.push(
        `${evidenceSet.name}/${language}: ${result.disposition || result.reason || "not satisfied"}`
      );
    }
  }
}

if (failures.length > 0) {
  process.stderr.write(`Pinned reference environment is not fully observable:\n- ${failures.join("\n- ")}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(
    `Pinned reference environment satisfied ${evidenceSets.length} evidence sets for ` +
    `${requiredLanguages.length} languages (${requiredLanguages.join(", ")}).\n`
  );
}
