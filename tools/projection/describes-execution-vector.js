"use strict";

/**
 * The one piece of execution-vector projection that is genuinely
 * canonical and language-neutral: step order, which steps are protected
 * by admission/execution-failure handling, and which disposition each
 * failure mode resolves to. Verified identical across all three
 * hand-written, admitted kernels (ScenarioKernel.cs, scenario-kernel.ts,
 * scenario_kernel.py) before being extracted here — this is a
 * description of established kernel law, not a new design.
 *
 * Deliberately does NOT include cancellation handling, exception type
 * names, construction style, or method-signature shape — those are
 * embodiment mechanics that differ by language (see each language's
 * projection profile's executionMechanics section) and stay in each
 * language's own execution-vector projector.
 */
const CANONICAL_FLOW = [
  { stepId: "admit-input", kind: "admission", onFailureDisposition: "rejected" },
  { stepId: "resolve-event-authority", kind: "unprotected" },
  { stepId: "execute-event-authority", kind: "execution", onFailureDisposition: "failed" },
  { stepId: "admit-outcome", kind: "admission", onFailureDisposition: "rejected" },
  { stepId: "resolve-disposition", kind: "unprotected" }
];

module.exports = { CANONICAL_FLOW };
