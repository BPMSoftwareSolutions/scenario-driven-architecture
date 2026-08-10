import type { SourceFact } from "../../../model/semantic-model.js";
import type { DomainIsolationSourceFile } from "../../../ports/consumer-projection/domain-isolation-repository.js";
import type { DomainIsolationEvidence } from "../../../consumer-projection/proof/domain-isolation-evaluator.js";
export interface ProveDomainIsolationInput { readonly sources: SourceFact<readonly DomainIsolationSourceFile[]> }
export type ProveDomainIsolationEvidence = DomainIsolationEvidence;
export function isProveDomainIsolationInput(value: unknown): value is ProveDomainIsolationInput {
  const sources = (value as Partial<ProveDomainIsolationInput> | null)?.sources;
  return !!sources && typeof sources.sourceRef === "string" && typeof sources.digest === "string" && Array.isArray(sources.value);
}
export function isProveDomainIsolationEvidence(value: unknown): value is ProveDomainIsolationEvidence {
  const evidence = value as Partial<ProveDomainIsolationEvidence> | null;
  return evidence?.evidenceType === "consumer-domain-isolation-evidence.v1" && typeof evidence.scannedFiles === "number" && Array.isArray(evidence.violations);
}
