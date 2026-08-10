import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { SchemaFamilyAdmissionEvidence } from "./model.js";
export class SchemaFamilyAdmissionObligation implements ObligationEvaluator<SchemaFamilyAdmissionEvidence> {
  readonly obligationId = "every-canonical-schema-and-reference-resolves-under-the-declared-dialect";
  evaluate(evidence: SchemaFamilyAdmissionEvidence): ObligationDisposition {
    const satisfied = evidence.valid && evidence.files.length > 0;
    return { kind: satisfied ? "SATISFIED" : "NOT_SATISFIED", conditionEvidence: [{ conditionId: "schema-family-compiles-with-no-unresolved-reference", disposition: satisfied ? "SATISFIED" : "NOT_SATISFIED", detail: `${evidence.files.length} schema(s), ${evidence.unresolved.length} unresolved` }] };
  }
}
