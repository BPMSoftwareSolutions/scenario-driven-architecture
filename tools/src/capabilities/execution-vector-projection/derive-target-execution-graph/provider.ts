import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import { TargetExecutionGraphBuilder } from "../../../projection/ir/execution-graph-builder.js";
import type { DeriveTargetExecutionGraphEvidence, DeriveTargetExecutionGraphInput } from "./model.js";

export class DeriveTargetExecutionGraphProvider implements ResponsibilityProvider<DeriveTargetExecutionGraphInput, DeriveTargetExecutionGraphEvidence> {
  readonly responsibilityId = "apply-target-execution-mechanics";
  async execute(input: DeriveTargetExecutionGraphInput): Promise<DeriveTargetExecutionGraphEvidence> {
    return new TargetExecutionGraphBuilder().build(input.canonical, input.profile.value);
  }
}
