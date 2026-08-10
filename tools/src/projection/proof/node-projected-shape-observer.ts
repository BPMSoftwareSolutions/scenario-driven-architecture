import type { ProjectionPlan } from "../model/projection-plan.js";
import type { ShapeEvidence } from "../model/shape-evidence.js";
import type { AdmittedProjectionFile, ProjectedShapeObserver } from "./projected-shape-observer.js";
import { compareNamedShapes, type NamedShape } from "./shape-observer-mechanics.js";

function load(files: readonly AdmittedProjectionFile[]): Map<string, NamedShape> {
  const found = new Map<string, NamedShape>();
  for (const file of files) {
    const interfacePattern = /export interface (\w+) \{([\s\S]*?)\n\}/g;
    let match: RegExpExecArray | null;
    while ((match = interfacePattern.exec(file.content))) {
      const body = match[2] ?? "";
      const fields = body.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
        const field = /^(\w+)(\?)?:\s*(.+);$/.exec(line);
        return field ? `${field[1]}${field[2] ?? ""}: ${field[3]}` : "";
      }).filter(Boolean);
      found.set(match[1] as string, { description: fields.join(", ") });
    }
    const enumPattern = /export type (\w+) =\s*([\s\S]*?);/g;
    while ((match = enumPattern.exec(file.content))) {
      found.set(match[1] as string, {
        description: (match[2] ?? "").split("|").map((value) => value.trim()).filter(Boolean).join(" | ")
      });
    }
  }
  return found;
}

export class NodeProjectedShapeObserver implements ProjectedShapeObserver {
  readonly target = "node" as const;

  observe(admittedFiles: readonly AdmittedProjectionFile[], plan: ProjectionPlan): ShapeEvidence {
    return compareNamedShapes(admittedFiles.length ? load(admittedFiles) : new Map(), load(plan.files));
  }
}
