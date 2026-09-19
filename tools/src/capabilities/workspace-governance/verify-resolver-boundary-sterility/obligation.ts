import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { ResolverBoundarySterilityEvidence } from "./model.js";

const CONDITION_ID = "every-executable-file-is-resolver-bound-or-sterile";

export class ResolverBoundarySterilityObligation
implements ObligationEvaluator<ResolverBoundarySterilityEvidence> {
  readonly obligationId = "every-executable-file-is-resolver-bound-or-sterile-and-every-resolver-body-is-domain-neutral";

  evaluate(evidence: ResolverBoundarySterilityEvidence): ObligationDisposition {
    const ruleK030 = evidence.findings.filter((finding) => finding.rule === "K030").length;
    const ruleK029 = evidence.findings.filter((finding) => finding.rule === "K029").length;
    return {
      kind: evidence.conforming ? "SATISFIED" : "NOT_SATISFIED",
      conditionEvidence: [{
        conditionId: CONDITION_ID,
        disposition: evidence.conforming ? "SATISFIED" : "NOT_SATISFIED",
        detail: evidence.conforming
          ? `${evidence.scannedResolverBodies} resolver body(ies) domain-neutral against ${evidence.vocabularyTerms} governed term(s); ${evidence.scannedProjectedExecutables} projected executable(s) mechanically sterile`
          : `${ruleK030} resolver vocabulary finding(s) and ${ruleK029} non-resolver mechanic finding(s)`
      }]
    };
  }
}
