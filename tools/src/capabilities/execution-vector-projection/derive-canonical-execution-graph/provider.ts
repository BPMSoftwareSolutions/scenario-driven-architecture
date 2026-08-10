import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import { CanonicalExecutionGraphBuilder } from "../../../projection/ir/execution-graph-builder.js";
import type { DeriveCanonicalExecutionGraphEvidence, DeriveCanonicalExecutionGraphInput } from "./model.js";

export class DeriveCanonicalExecutionGraphProvider implements ResponsibilityProvider<DeriveCanonicalExecutionGraphInput, DeriveCanonicalExecutionGraphEvidence> {
  readonly responsibilityId = "resolve-canonical-execution-vector-meaning";
  async execute(input: DeriveCanonicalExecutionGraphInput): Promise<DeriveCanonicalExecutionGraphEvidence> {
    return new CanonicalExecutionGraphBuilder().build(input.vector.value, input.vector.sourceRef);
  }
}
