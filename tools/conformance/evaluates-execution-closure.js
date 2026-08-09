"use strict";

const { evaluateBehavioralConformance } = require("./evaluates-behavioral-conformance");

/**
 * Execution closure (governance rules K011-K013) is asserted INLINE inside
 * each language's own hand-written-kernel conformance test —
 * ExecutionVectorFixtureTests.cs / execution-vector.test.ts /
 * test_execution_vector.py all check that the real kernel's observed
 * trace is an exact, gap-free, canonical-order prefix of the execution
 * vector with consistent lineage, for every shared corpus fixture. Those
 * are exactly the tests evaluateBehavioralConformance's recorded
 * observation already ran (see conformanceTests in each language's
 * binding manifest) — so a behavioral-conformance PASS already proves
 * execution closure held, and reading that same evidence here rather than
 * re-invoking the toolchain avoids doubling the cost of every
 * test:kernel/test:admission run.
 *
 * tools/conformance/observes-execution-closure.js is the separate, richer
 * diagnostic this obligation's truth ultimately rests on: it runs the real
 * kernel against the shared corpus itself and evaluates the resulting
 * trace with validates-execution-closure.js, producing per-fixture
 * step-by-step evidence (which canonical step, which failure code) that a
 * bare pass/fail exit code can't. That richer proof isn't re-run here for
 * the same reason evaluateBehavioralConformance itself doesn't re-run the
 * toolchain live — see that function's own doc comment.
 */
function evaluateExecutionClosure(obligation) {
  const behavioral = evaluateBehavioralConformance(obligation);
  return {
    language: obligation.language,
    ran: behavioral.ran,
    conforming: behavioral.ran && behavioral.conforming,
    reason: behavioral.ran
      ? undefined
      : behavioral.reason || "execution closure is asserted inline within behavioral conformance, which has not run yet"
  };
}

module.exports = { evaluateExecutionClosure };
