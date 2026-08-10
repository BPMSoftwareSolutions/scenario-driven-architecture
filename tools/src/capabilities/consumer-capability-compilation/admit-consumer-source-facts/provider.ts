import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type { AdmitConsumerSourceFactsEvidence, AdmitConsumerSourceFactsInput } from "./model.js";

export class AdmitConsumerSourceFactsProvider implements ResponsibilityProvider<AdmitConsumerSourceFactsInput, AdmitConsumerSourceFactsEvidence> {
  readonly responsibilityId = "load-validate-digest-and-relate-consumer-authority";

  async execute(input: AdmitConsumerSourceFactsInput): Promise<AdmitConsumerSourceFactsEvidence> {
    const facts = input.facts;
    const sources = [
      facts.workspace, facts.feature, facts.semanticGraph, facts.capabilityAuthority, facts.executionAuthorities,
      facts.projectionAuthorities, facts.interfaceAuthority, facts.fixtures, facts.queryAuthority,
      facts.telemetryAuthority, facts.platformCapabilityCatalog, facts.mandatoryMechanicProfile, facts.executionVector,
      ...facts.uiAuthorities.map((authority) => authority.fact),
      ...(facts.inspectableQueryCatalog ? [facts.inspectableQueryCatalog] : [])
    ];
    return Object.freeze({
      evidenceType: "consumer-source-admission-evidence.v1",
      workspaceId: facts.workspace.value.consumerId,
      sourceFacts: Object.freeze(sources.map(({ sourceRef, digest }) => ({ sourceRef, digest }))),
      facts,
      disposition: "ADMITTED"
    });
  }
}
