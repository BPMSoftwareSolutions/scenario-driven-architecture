import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type { PreservationEvidence, PreserveAdmittedProjectionInput } from "./model.js";
export class PreserveAdmittedProjectionProvider implements ResponsibilityProvider<PreserveAdmittedProjectionInput, PreservationEvidence> {
  readonly responsibilityId = "verify-admitted-bytes-survive-incomplete-regeneration";
  async execute(input: PreserveAdmittedProjectionInput): Promise<PreservationEvidence> {
    return Object.freeze({ ...input, preserved: JSON.stringify(input.beforeDigests) === JSON.stringify(input.afterDigests) });
  }
}
