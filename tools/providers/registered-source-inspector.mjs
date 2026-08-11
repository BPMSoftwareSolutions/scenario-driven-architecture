#!/usr/bin/env node
import fs from "node:fs";

const operation = process.argv[2];
if (operation !== "inspect-authority-source") throw new Error(`Unknown source-inspection operation '${operation}'.`);
const input = JSON.parse(fs.readFileSync(0, "utf8"));
if (input.authority?.authorityType !== "authority-source-inspection-profile.v1" || input.authority.target !== input.language) {
  throw new Error(`Source-inspection authority does not admit '${input.language}'.`);
}
const source = input.sources.map((item) => item.content).join("\n");
const checks = input.authority.checks.map((check) => ({
  value: check.value,
  observed: new RegExp(check.pattern, check.flags ?? "").test(source)
}));
process.stdout.write(JSON.stringify({
  conforming: input.sources.length > 0 && input.missingSourceRefs.length === 0 && checks.every((check) => check.observed),
  sourceRefs: input.sourceRefs,
  missingSourceRefs: input.missingSourceRefs,
  checks
}));
