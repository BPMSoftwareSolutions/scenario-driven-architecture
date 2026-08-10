import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import { createSchemaLoader } from "../../../projection/ir/schema-mechanics.js";
import { NodeTargetProjectionGraphBuilder } from "../../../projection/providers/node/target-projection-graph-builder.js";
import { NodeStructuralProjectionProvider } from "../../../projection/providers/node/structural-projection-provider.js";
import type { ReproduceStructuralModelEvidence, ReproduceStructuralModelInput } from "./model.js";

export class ReproduceTargetStructuralModelProvider implements ResponsibilityProvider<
  ReproduceStructuralModelInput,
  ReproduceStructuralModelEvidence
> {
  readonly responsibilityId = "render-target-structural-model-from-canonical-schema-and-profile";

  async execute(input: ReproduceStructuralModelInput): Promise<ReproduceStructuralModelEvidence> {
    const loadSchema = createSchemaLoader(input.schemas.value);
    const graphBuilder = new NodeTargetProjectionGraphBuilder(input.profile.value, loadSchema);
    const graph = graphBuilder.build();
    const renderer = new NodeStructuralProjectionProvider();
    return renderer.render(graph, input.profile.value.outputDirectory);
  }
}
