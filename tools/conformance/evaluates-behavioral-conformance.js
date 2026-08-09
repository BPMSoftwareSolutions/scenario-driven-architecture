"use strict";

const fs = require("node:fs");
const { OBSERVATION_PATH } = require("./observes-behavioral-conformance");

/**
 * Reads the single behavioral observation recorded by
 * observes-behavioral-conformance.js's recordObservations() — the one
 * place that actually shells out to a language's toolchain. This function
 * deliberately has no live-run fallback: falling back to a fresh toolchain
 * invocation here would reintroduce the exact concurrent-race this split
 * exists to remove (two callers — admission evaluation and the standalone
 * behavioral test — running in separate `node --test` processes, each
 * invoking `dotnet test`/`npm test` for the same project at the same
 * time).
 *
 * A missing observation (file absent, or no entry for this language) is
 * reported as ran:false/NOT_READY, never silently treated as conforming
 * and never satisfied by re-running the toolchain here. That keeps the
 * failure mode honest: it means the recording step (wired into
 * package.json ahead of test:kernel, test:behavioral, test:admission, and
 * report:conformance) didn't run first — an orchestration gap, not
 * grounds to guess.
 */
function evaluateBehavioralConformance(obligation) {
  const { language } = obligation;

  if (!fs.existsSync(OBSERVATION_PATH)) {
    return {
      language,
      toolchainAvailable: false,
      ran: false,
      conforming: false,
      reason:
        "no behavioral observation has been recorded for this run yet " +
        "(expected observes-behavioral-conformance.js to run first)"
    };
  }

  const { results } = JSON.parse(fs.readFileSync(OBSERVATION_PATH, "utf8"));
  const observed = results && results[language];
  if (!observed) {
    return {
      language,
      toolchainAvailable: false,
      ran: false,
      conforming: false,
      reason: `no behavioral observation was recorded for language "${language}" in the current run`
    };
  }

  return observed;
}

module.exports = { evaluateBehavioralConformance };
