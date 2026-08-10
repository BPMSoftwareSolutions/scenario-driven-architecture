import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import { TargetProjectionGraphBuilder } from "../../../projection/ir/target-projection-graph-builder.js";
import type { DeriveTargetProjectionGraphEvidence, DeriveTargetProjectionGraphInput } from "./model.js";

export class DeriveTargetProjectionGraphProvider implements ResponsibilityProvider<DeriveTargetProjectionGraphInput, DeriveTargetProjectionGraphEvidence> {
  readonly responsibilityId = "apply-target-structural-projection-policy";
  async execute(input: DeriveTargetProjectionGraphInput): Promise<DeriveTargetProjectionGraphEvidence> {
    return new TargetProjectionGraphBuilder(input.canonical, input.profile.value).build();
  }
}
