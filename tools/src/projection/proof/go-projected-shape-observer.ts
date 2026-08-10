import type { ProjectionPlan } from "../model/projection-plan.js";
import type { ShapeEvidence } from "../model/shape-evidence.js";
import type { AdmittedProjectionFile, ProjectedShapeObserver } from "./projected-shape-observer.js";
import { compareNamedShapes, type NamedShape } from "./shape-observer-mechanics.js";

function load(files: readonly AdmittedProjectionFile[]): Map<string, NamedShape> {
  const found = new Map<string, NamedShape>();
  for (const file of files) {
    const structure = /type\s+(\w+)\s+struct\s*\{([\s\S]*?)\}/.exec(file.content);
    if (structure) {
      found.set(structure[1] as string, {
        description: (structure[2] ?? "").split("\n")
          .map((line) => line.trim().replace(/\s+/g, " "))
          .filter(Boolean)
          .join(", ")
      });
      continue;
    }
    const enumeration = /type\s+(\w+)\s+string/.exec(file.content);
    if (enumeration) {
      const values = [...file.content.matchAll(/^\s*(\w+)\s+\w+\s+=\s+(.+)$/gm)].map((match) => `${match[1]}=${match[2]}`);
      found.set(enumeration[1] as string, { description: values.join(", ") });
    }
  }
  return found;
}

export class GoProjectedShapeObserver implements ProjectedShapeObserver {
  readonly target = "go" as const;
  observe(admittedFiles: readonly AdmittedProjectionFile[], plan: ProjectionPlan): ShapeEvidence {
    return compareNamedShapes(load(admittedFiles), load(plan.files));
  }
}
