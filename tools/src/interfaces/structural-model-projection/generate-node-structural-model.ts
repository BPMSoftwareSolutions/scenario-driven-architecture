import { NodeProjectionSourceRepository } from "../../adapters/projection/node-projection-source-repository.js";
import { NodeStructuralProjectionMaterializer } from "../../adapters/projection/node-structural-projection-materializer.js";
import { SystemClock } from "../../adapters/clock/system-clock.js";
import { createSchemaLoader } from "../../projection/ir/schema-mechanics.js";
import { NodeTargetProjectionGraphBuilder } from "../../projection/providers/node/target-projection-graph-builder.js";
import { NodeStructuralProjectionProvider } from "../../projection/providers/node/structural-projection-provider.js";
import { NodeProjectedShapeObserver } from "../../projection/proof/node-projected-shape-observer.js";
import { kebabCase } from "../../projection/providers/node/naming.js";
import type { TargetProjectionGraph } from "../../projection/model/canonical-type-graph.js";
import type { ProjectionPlan } from "../../projection/model/projection-plan.js";
import type { ShapeEvidence } from "../../projection/model/shape-evidence.js";
import type { StructuralProjectionProfile } from "../../projection/model/projection-profile.js";

export interface GenerateNodeStructuralModelResult {
  readonly graph: TargetProjectionGraph;
  readonly plan: ProjectionPlan;
}

// Real generation, callable directly by legacy CommonJS orchestration
// (observes-projection-conformance.js, promotes-structural-implementation.js)
// during migration, and by the scenario-driven provider. profileOverrides
// lets promotion redirect output at the real languages/node/src/contracts
// directory instead of the sandboxed src/generated used everywhere else.
export function generateNodeStructuralModel(
  repositoryRoot: string,
  profileOverrides: Partial<StructuralProjectionProfile> = {}
): GenerateNodeStructuralModelResult {
  const repository = new NodeProjectionSourceRepository(repositoryRoot, new SystemClock());
  const schemas = repository.loadSchemas();
  const profileFact = repository.loadProfile();
  const profile: StructuralProjectionProfile = { ...profileFact.value, ...profileOverrides };
  const loadSchema = createSchemaLoader(schemas.value);
  const graph = new NodeTargetProjectionGraphBuilder(profile, loadSchema).build();
  const plan = new NodeStructuralProjectionProvider().render(graph, profile.outputDirectory);
  return { graph, plan };
}

export function materializeNodeStructuralModel(repositoryRoot: string, plan: ProjectionPlan): void {
  new NodeStructuralProjectionMaterializer(repositoryRoot).materialize(plan);
}

export function compareNodeStructuralShape(repositoryRoot: string, plan: ProjectionPlan): ShapeEvidence {
  const repository = new NodeProjectionSourceRepository(repositoryRoot, new SystemClock());
  const admittedSource = repository.loadAdmittedSource();
  return new NodeProjectedShapeObserver().observe(admittedSource.value, plan);
}

export { kebabCase };
