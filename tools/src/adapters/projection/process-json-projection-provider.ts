import { spawnSync } from "node:child_process";
import type { RegisteredTargetProvider } from "../../projection/model/language-target-registration.js";
import type { ProjectionPlan } from "../../projection/model/projection-plan.js";
import type { ProjectionTarget, StructuralProjectionProfile } from "../../projection/model/projection-profile.js";
import type { ShapeEvidence } from "../../projection/model/shape-evidence.js";
import type { TargetExecutionGraph } from "../../projection/model/target-execution-graph.js";
import type { TargetProjectionGraph } from "../../projection/model/target-projection-graph.js";
import type { AdmittedProjectionFile, ProjectedShapeObserver } from "../../projection/proof/projected-shape-observer.js";
import type { ExecutionProjectionProvider } from "../../projection/providers/execution-projection-provider.js";
import type { StructuralProjectionProvider } from "../../projection/providers/structural-projection-provider.js";
import { NodeLanguageTargetRegistry } from "./node-language-target-registry.js";

function invoke<T>(
  repositoryRoot: string,
  target: ProjectionTarget,
  provider: RegisteredTargetProvider,
  fallbackOperation: string,
  payload: unknown
): T {
  if (provider.transport !== "process-json-v1") throw new Error(`Provider '${provider.providerId}' is not a process-json-v1 provider.`);
  const implementationPath = new NodeLanguageTargetRegistry(repositoryRoot).repositoryPath(provider.implementationRef);
  const operation = provider.operation ?? fallbackOperation;
  const child = spawnSync(process.execPath, [implementationPath, operation], {
    cwd: repositoryRoot,
    encoding: "utf8",
    input: JSON.stringify(payload),
    timeout: 30_000,
    maxBuffer: 16 * 1024 * 1024
  });
  if (child.error || child.status !== 0) {
    throw new Error(`Registered provider '${provider.providerId}' failed for '${target}/${operation}': ${child.error?.message ?? child.stderr.trim() ?? `exit ${child.status}`}`);
  }
  try {
    return JSON.parse(child.stdout) as T;
  } catch (error) {
    throw new Error(`Registered provider '${provider.providerId}' returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export class ProcessJsonStructuralProjectionProvider implements StructuralProjectionProvider {
  constructor(
    private readonly repositoryRoot: string,
    readonly target: ProjectionTarget,
    private readonly provider: RegisteredTargetProvider
  ) {}

  render(graph: TargetProjectionGraph, profile: StructuralProjectionProfile): ProjectionPlan {
    return invoke(this.repositoryRoot, this.target, this.provider, "render-structural", { graph, profile });
  }
}

export class ProcessJsonExecutionProjectionProvider implements ExecutionProjectionProvider {
  constructor(
    private readonly repositoryRoot: string,
    readonly target: ProjectionTarget,
    private readonly provider: RegisteredTargetProvider
  ) {}

  render(graph: TargetExecutionGraph, profile: StructuralProjectionProfile): ProjectionPlan {
    return invoke(this.repositoryRoot, this.target, this.provider, "render-execution", { graph, profile });
  }
}

export class ProcessJsonProjectedShapeObserver implements ProjectedShapeObserver {
  constructor(
    private readonly repositoryRoot: string,
    readonly target: ProjectionTarget,
    private readonly provider: RegisteredTargetProvider
  ) {}

  observe(admittedFiles: readonly AdmittedProjectionFile[], plan: ProjectionPlan): ShapeEvidence {
    return invoke(this.repositoryRoot, this.target, this.provider, "observe-shape", { admittedFiles, plan });
  }
}
