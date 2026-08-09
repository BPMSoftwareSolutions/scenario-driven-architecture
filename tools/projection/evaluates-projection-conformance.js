"use strict";

const fs = require("node:fs");
const { OBSERVATION_PATH } = require("./observes-projection-conformance");

/**
 * Reads the single projection observation recorded by
 * observes-projection-conformance.js. Same discipline as
 * evaluates-behavioral-conformance.js: no live-run fallback. A missing
 * observation means the recording step didn't run first — reported
 * honestly as not-yet-observed, never guessed or silently re-run.
 */
function evaluateProjectionConformance(language) {
  if (!fs.existsSync(OBSERVATION_PATH)) {
    return {
      language,
      observed: false,
      conforming: false,
      reason: "no projection observation has been recorded for this run yet (expected observes-projection-conformance.js to run first)"
    };
  }

  const { results } = JSON.parse(fs.readFileSync(OBSERVATION_PATH, "utf8"));
  const observed = results && results[language];
  if (!observed) {
    return {
      language,
      observed: false,
      conforming: false,
      reason: `no projection observation was recorded for language "${language}" in the current run`
    };
  }

  return { language, observed: true, conforming: observed.conforming, result: observed };
}

module.exports = { evaluateProjectionConformance };
