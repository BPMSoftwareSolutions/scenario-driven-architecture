import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { ResolvePlatformResponsibilitiesEvidence } from "./model.js";

export class ResolvePlatformResponsibilitiesObligation implements ObligationEvaluator<ResolvePlatformResponsibilitiesEvidence> {
  readonly obligationId = "every-required-mechanic-has-one-resolution-or-a-precise-gap";
  evaluate(evidence: ResolvePlatformResponsibilitiesEvidence): ObligationDisposition {
    const resolutions = Object.values(evidence.resolutions).flatMap((resolution) => resolution.resolutions);
    const missing = resolutions.filter((resolution) => resolution.status === "MISSING");
    return missing.length === 0
      ? { kind: "SATISFIED", conditionEvidence: [{ conditionId: "all-requested-target-mechanics-resolve-to-admitted-providers", disposition: "SATISFIED" }] }
      : { kind: "NOT_SATISFIED", conditionEvidence: [{
        conditionId: "all-requested-target-mechanics-resolve-to-admitted-providers",
        disposition: "NOT_SATISFIED",
        detail: JSON.stringify(missing)
      }] };
  }
}
