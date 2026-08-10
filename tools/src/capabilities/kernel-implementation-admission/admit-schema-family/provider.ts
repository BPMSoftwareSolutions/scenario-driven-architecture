import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type { SchemaFamilyAdmissionEvidence, SchemaFamilyAdmissionInput } from "./model.js";
export class SchemaFamilyAdmissionProvider implements ResponsibilityProvider<SchemaFamilyAdmissionInput, SchemaFamilyAdmissionEvidence> {
  readonly responsibilityId = "compile-and-resolve-canonical-schema-family";
  async execute(input: SchemaFamilyAdmissionInput): Promise<SchemaFamilyAdmissionEvidence> {
    const files = input.schemaFiles.map((fact) => fact.sourceRef.split(/[\\/]/).at(-1) ?? fact.sourceRef).sort();
    return { files, unresolved: input.unresolved.value, valid: input.unresolved.value.length === 0 };
  }
}
