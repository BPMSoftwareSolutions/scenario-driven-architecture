"use strict";

const fs = require("node:fs");
const { OBSERVATION_PATH } = require("./observes-execution-vector-projection");

/**
 * Reads the single execution-vector projection observation recorded by
 * observes-execution-vector-projection.js. Same no-live-run-fallback
 * discipline as every other evaluator in this project (see
 * evaluates-behavioral-conformance.js).
 */
function evaluateExecutionVectorProjection(language) {
  if (!fs.existsSync(OBSERVATION_PATH)) {
    return {
      language,
      observed: false,
      conforming: false,
      reason: "no execution-vector projection observation recorded for this run yet"
    };
  }

  const { results } = JSON.parse(fs.readFileSync(OBSERVATION_PATH, "utf8"));
  const observed = results && results[language];
  if (!observed) {
    return {
      language,
      observed: false,
      conforming: false,
      reason: `no execution-vector projection observation recorded for language "${language}" in the current run`
    };
  }

  return { language, observed: true, conforming: observed.conforming, result: observed };
}

module.exports = { evaluateExecutionVectorProjection };
