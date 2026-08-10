import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import { JsonSchemaTypeGraphBuilder } from "../../../projection/ir/json-schema-type-graph-builder.js";
import { createSchemaLoader } from "../../../projection/ir/schema-mechanics.js";
import type { DeriveCanonicalTypeGraphEvidence, DeriveCanonicalTypeGraphInput } from "./model.js";

export class DeriveCanonicalTypeGraphProvider implements ResponsibilityProvider<DeriveCanonicalTypeGraphInput, DeriveCanonicalTypeGraphEvidence> {
  readonly responsibilityId = "resolve-schemas-into-target-neutral-type-graph";
  async execute(input: DeriveCanonicalTypeGraphInput): Promise<DeriveCanonicalTypeGraphEvidence> {
    return new JsonSchemaTypeGraphBuilder(createSchemaLoader(input.schemas.value)).build(input.roots);
  }
}
