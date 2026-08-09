"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("./discovers-language-bindings");

const CHECKS = {
  csharp: [
    ["input.contract", /AdmitAsync\s*\(\s*scenario\.Input\.Contract\b/],
    ["event.executionAuthorityId", /ResolveAsync\s*\(\s*scenario\.Event\b/],
    ["outcome.contract", /AdmitAsync\s*\(\s*scenario\.Outcome\.Contract\b/],
    ["outcome.terminal", /scenario\.Outcome\.Terminal\s*\?\s*"terminated"\s*:\s*"completed"/],
    ["disposition.completed", /scenario\.Outcome\.Terminal\s*\?\s*"terminated"\s*:\s*"completed"/],
    ["disposition.terminated", /scenario\.Outcome\.Terminal\s*\?\s*"terminated"\s*:\s*"completed"/],
    ["disposition.rejected", /Disposition:\s*"rejected"/],
    ["disposition.failed", /Disposition:\s*"failed"/]
  ],
  node: [
    ["input.contract", /contracts\.admit\s*\(\s*scenario\.input\.contract\b/],
    ["event.executionAuthorityId", /authorityResolver\.resolve\s*\(\s*scenario\.event\b/],
    ["outcome.contract", /contracts\.admit\s*\(\s*scenario\.outcome\.contract\b/],
    ["outcome.terminal", /scenario\.outcome\.terminal\s*\?\s*"terminated"\s*:\s*"completed"/],
    ["disposition.completed", /scenario\.outcome\.terminal\s*\?\s*"terminated"\s*:\s*"completed"/],
    ["disposition.terminated", /scenario\.outcome\.terminal\s*\?\s*"terminated"\s*:\s*"completed"/],
    ["disposition.rejected", /disposition:\s*"rejected"/],
    ["disposition.failed", /disposition:\s*"failed"/]
  ],
  python: [
    ["input.contract", /_contracts\.admit\s*\(\s*scenario\.input\.contract\b/],
    ["event.executionAuthorityId", /_authority_resolver\.resolve\s*\(\s*scenario\.event\b/],
    ["outcome.contract", /_contracts\.admit\s*\(\s*scenario\.outcome\.contract\b/],
    ["outcome.terminal", /"terminated"\s+if\s+scenario\.outcome\.terminal\s+else\s+"completed"/],
    ["disposition.completed", /"terminated"\s+if\s+scenario\.outcome\.terminal\s+else\s+"completed"/],
    ["disposition.terminated", /"terminated"\s+if\s+scenario\.outcome\.terminal\s+else\s+"completed"/],
    ["disposition.rejected", /disposition\s*=\s*"rejected"/],
    ["disposition.failed", /disposition\s*=\s*"failed"/]
  ],
  java: [
    ["input.contract", /contracts\.admit\s*\(\s*scenario\.input\(\)\.contract\(\)/],
    ["event.executionAuthorityId", /authorityResolver\.resolve\s*\(\s*scenario\.event\(\)/],
    ["outcome.contract", /contracts\.admit\s*\(\s*scenario\.outcome\(\)\.contract\(\)/],
    ["outcome.terminal", /scenario\.outcome\(\)\.terminal\(\)[\s\S]*?Disposition\.TERMINATED[\s\S]*?Disposition\.COMPLETED/],
    ["disposition.completed", /Disposition\.COMPLETED/],
    ["disposition.terminated", /Disposition\.TERMINATED/],
    ["disposition.rejected", /Disposition\.REJECTED/],
    ["disposition.failed", /Disposition\.FAILED/]
  ],
  go: [
    ["input.contract", /contracts\.Admit\s*\(\s*ctx\s*,\s*scenario\.Input\.Contract\b/],
    ["event.executionAuthorityId", /authorityResolver\.Resolve\s*\(\s*ctx\s*,\s*scenario\.Event\b/],
    ["outcome.contract", /contracts\.Admit\s*\(\s*ctx\s*,\s*scenario\.Outcome\.Contract\b/],
    ["outcome.terminal", /scenario\.Outcome\.Terminal[\s\S]*?DispositionTerminated[\s\S]*?DispositionCompleted/],
    ["disposition.completed", /DispositionCompleted/],
    ["disposition.terminated", /DispositionTerminated/],
    ["disposition.rejected", /DispositionRejected/],
    ["disposition.failed", /DispositionFailed/]
  ]
};

function inspectAuthoritySource(language, manifest) {
  const definitions = CHECKS[language];
  if (!definitions) {
    return { conforming: false, sourceRefs: [], checks: [], reason: `no authority source inspector for ${language}` };
  }
  const sourceRefs = [...new Set((manifest.executionStepEmbodiments || [])
    .map((step) => step.embodiment && step.embodiment.sourceRef)
    .filter(Boolean))].sort();
  const missingSourceRefs = sourceRefs.filter((sourceRef) => !fs.existsSync(path.join(REPO_ROOT, sourceRef)));
  const source = sourceRefs
    .filter((sourceRef) => !missingSourceRefs.includes(sourceRef))
    .map((sourceRef) => fs.readFileSync(path.join(REPO_ROOT, sourceRef), "utf8"))
    .join("\n");
  const checks = definitions.map(([value, pattern]) => ({ value, observed: pattern.test(source) }));
  return {
    conforming: sourceRefs.length > 0 && missingSourceRefs.length === 0 && checks.every((check) => check.observed),
    sourceRefs,
    missingSourceRefs,
    checks
  };
}

module.exports = { inspectAuthoritySource, CHECKS };
