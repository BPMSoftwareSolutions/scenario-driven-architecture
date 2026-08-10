import type { SourceFact } from "../../../model/semantic-model.js";
import type { JsonSchema } from "../../../projection/ir/schema-mechanics.js";
import type { CanonicalTypeGraph } from "../../../projection/model/canonical-type-graph.js";

export interface DeriveCanonicalTypeGraphInput {
  readonly schemas: SourceFact<Readonly<Record<string, JsonSchema>>>;
  readonly roots: readonly string[];
}

export type DeriveCanonicalTypeGraphEvidence = CanonicalTypeGraph;

export function isDeriveCanonicalTypeGraphInput(value: unknown): value is DeriveCanonicalTypeGraphInput {
  if (!value || typeof value !== "object") return false;
  const input = value as Partial<DeriveCanonicalTypeGraphInput>;
  return typeof input.schemas === "object" && Array.isArray(input.roots) && input.roots.length > 0;
}

export function isCanonicalTypeGraphEvidence(value: unknown): value is DeriveCanonicalTypeGraphEvidence {
  return !!value && typeof value === "object" && Array.isArray((value as Partial<CanonicalTypeGraph>).definitions);
}
