import { ConsumerCapabilityComposer } from "../../../consumer-projection/authority/consumer-capability-composer.js";
import { GherkinScenarioGraphBuilder } from "../../../consumer-projection/authority/gherkin-scenario-graph-builder.js";
import { SemanticTransitionGraphBuilder } from "../../../consumer-projection/authority/semantic-transition-graph-builder.js";
import type { ProjectedConsumerScenario } from "../../../consumer-projection/model/canonical-consumer-capability.js";
import type { GherkinParser } from "../../../ports/consumer-projection/gherkin-parser.js";
import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type { ComposeCanonicalScenarioGraphEvidence, ComposeCanonicalScenarioGraphInput } from "./model.js";

export class ComposeCanonicalScenarioGraphProvider implements ResponsibilityProvider<ComposeCanonicalScenarioGraphInput, ComposeCanonicalScenarioGraphEvidence> {
  readonly responsibilityId = "construct-canonical-consumer-capability-graph";
  constructor(private readonly parser: GherkinParser) {}

  async execute(input: ComposeCanonicalScenarioGraphInput): Promise<ComposeCanonicalScenarioGraphEvidence> {
    const facts = input.sourceAdmission.facts;
    const scenarios = new GherkinScenarioGraphBuilder(this.parser).build(facts.feature.value);
    const scenariosById = Object.fromEntries(scenarios.map((scenario) => [scenario.scenarioId, scenario])) as Readonly<Record<string, ProjectedConsumerScenario>>;
    const transitions = new SemanticTransitionGraphBuilder().build(facts.semanticGraph.value, scenariosById);
    const capability = new ConsumerCapabilityComposer().compose(
      facts.capabilityAuthority.value, scenarios, transitions, facts.semanticGraph.value);
    return Object.freeze({
      evidenceType: "canonical-consumer-scenario-graph-evidence.v1",
      capability,
      scenarios,
      transitions,
      sourceRefs: Object.freeze([facts.feature.sourceRef, facts.semanticGraph.sourceRef, facts.capabilityAuthority.sourceRef])
    });
  }
}
