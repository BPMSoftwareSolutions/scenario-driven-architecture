import { SystemClock } from "../../adapters/clock/system-clock.js";
import { NodeProjectionRepository } from "../../adapters/projection/node-projection-repository.js";
import { CanonicalExecutionGraphBuilder, TargetExecutionGraphBuilder } from "../../projection/ir/execution-graph-builder.js";
import type { CanonicalExecutionGraph } from "../../projection/model/canonical-execution-graph.js";
import type { ProjectionPlan } from "../../projection/model/projection-plan.js";
import type { ProjectionTarget, StructuralProjectionProfile } from "../../projection/model/projection-profile.js";
import type { TargetExecutionGraph } from "../../projection/model/target-execution-graph.js";
import { executionProjectionProvider } from "../../projection/providers/execution-provider-registry.js";

export interface ExecutionProjectionBuild {
  readonly canonical: CanonicalExecutionGraph;
  readonly targetGraph: TargetExecutionGraph;
  readonly profile: StructuralProjectionProfile;
  readonly plan: ProjectionPlan;
}

export function generateExecutionVector(repositoryRoot: string, target: ProjectionTarget): ExecutionProjectionBuild {
  const repository = new NodeProjectionRepository(repositoryRoot, new SystemClock());
  const profile = repository.loadProfile(target).value;
  const vector = repository.loadExecutionVector();
  const canonical = new CanonicalExecutionGraphBuilder().build(vector.value, vector.sourceRef);
  const targetGraph = new TargetExecutionGraphBuilder().build(canonical, profile);
  const plan = executionProjectionProvider(target, repositoryRoot).render(targetGraph, profile);
  return { canonical, targetGraph, profile, plan };
}
