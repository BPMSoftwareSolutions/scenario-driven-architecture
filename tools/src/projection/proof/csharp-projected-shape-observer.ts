import type { ProjectionPlan } from "../model/projection-plan.js";
import type { ShapeEvidence } from "../model/shape-evidence.js";
import type { AdmittedProjectionFile, ProjectedShapeObserver } from "./projected-shape-observer.js";
import { compareNamedShapes, type NamedShape } from "./shape-observer-mechanics.js";

function splitTopLevelCommas(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const character of value) {
    if (character === "<") depth += 1;
    if (character === ">") depth -= 1;
    if (character === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else current += character;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function load(files: readonly AdmittedProjectionFile[]): Map<string, NamedShape> {
  const found = new Map<string, NamedShape>();
  for (const file of files) {
    const pattern = /public sealed record (\w+)\(([\s\S]*?)\)(?=\s*[;{])/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(file.content))) {
      found.set(match[1] as string, { description: splitTopLevelCommas(match[2] ?? "").join(", ") });
    }
  }
  return found;
}

export class CSharpProjectedShapeObserver implements ProjectedShapeObserver {
  readonly target = "csharp" as const;
  observe(admittedFiles: readonly AdmittedProjectionFile[], plan: ProjectionPlan): ShapeEvidence {
    return compareNamedShapes(load(admittedFiles), load(plan.files));
  }
}
