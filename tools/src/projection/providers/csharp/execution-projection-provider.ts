import type { ProjectionPlan } from "../../model/projection-plan.js";
import type { StructuralProjectionProfile } from "../../model/projection-profile.js";
import type { TargetExecutionGraph } from "../../model/target-execution-graph.js";
import type { ExecutionProjectionProvider } from "../execution-projection-provider.js";
import { renderExecutionProjection } from "../execution-rendering.js";

export class CsharpExecutionProjectionProvider implements ExecutionProjectionProvider {
  readonly target = "csharp" as const;
  render(graph: TargetExecutionGraph, profile: StructuralProjectionProfile): ProjectionPlan {
    return renderExecutionProjection(this.target, graph, profile);
  }
}
