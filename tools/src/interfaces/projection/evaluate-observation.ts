import fs from "node:fs";
import path from "node:path";
import type { ProjectionTarget } from "../../projection/model/projection-profile.js";
import type {
  ExecutionProjectionObservation,
  StructuralProjectionObservation
} from "../../projection/proof/projection-observation.js";
import { EXECUTION_OBSERVATION_PATH } from "./observe-execution.js";
import { STRUCTURAL_OBSERVATION_PATH } from "./observe-structural.js";

export type ProjectionEvaluation<T> =
  | { readonly language: ProjectionTarget; readonly observed: true; readonly conforming: boolean; readonly result: T }
  | { readonly language: ProjectionTarget; readonly observed: false; readonly conforming: false; readonly reason: string };

function evaluate<T>(repositoryRoot: string, relativePath: string, language: ProjectionTarget): ProjectionEvaluation<T> {
  const observationPath = path.join(repositoryRoot, relativePath);
  if (!fs.existsSync(observationPath)) {
    return { language, observed: false, conforming: false, reason: `no projection observation exists at ${relativePath}` };
  }
  const parsed = JSON.parse(fs.readFileSync(observationPath, "utf8")) as { readonly results?: Partial<Record<ProjectionTarget, T & { readonly conforming: boolean }>> };
  const observed = parsed.results?.[language];
  if (!observed) return { language, observed: false, conforming: false, reason: `no projection observation exists for '${language}'` };
  return { language, observed: true, conforming: observed.conforming, result: observed };
}

export function evaluateStructuralProjection(
  repositoryRoot: string,
  language: ProjectionTarget
): ProjectionEvaluation<StructuralProjectionObservation> {
  return evaluate(repositoryRoot, STRUCTURAL_OBSERVATION_PATH, language);
}

export function evaluateExecutionProjection(
  repositoryRoot: string,
  language: ProjectionTarget
): ProjectionEvaluation<ExecutionProjectionObservation> {
  return evaluate(repositoryRoot, EXECUTION_OBSERVATION_PATH, language);
}
