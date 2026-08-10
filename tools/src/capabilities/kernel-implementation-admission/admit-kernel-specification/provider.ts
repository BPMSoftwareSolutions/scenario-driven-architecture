import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type { KernelSpecificationAdmissionEvidence, KernelSpecificationAdmissionInput } from "./model.js";
export class KernelSpecificationAdmissionProvider implements ResponsibilityProvider<KernelSpecificationAdmissionInput, KernelSpecificationAdmissionEvidence> {
  readonly responsibilityId = "validate-canonical-kernel-specification";
  async execute(input: KernelSpecificationAdmissionInput): Promise<KernelSpecificationAdmissionEvidence> {
    if (!input.specification || !input.validation) return { specificationPath: input.specificationPath, found: false, valid: false, errors: ["kernel specification instance not found"] };
    return { specificationPath: input.specificationPath, found: true, valid: input.validation.value.valid, errors: input.validation.value.valid ? [] : input.validation.value.errors.map((error) => `${error.instancePath} ${error.message}`) };
  }
}
