import type { ProjectionPlan } from "../model/projection-plan.js";
import type { ShapeEvidence } from "../model/shape-evidence.js";
import type { AdmittedProjectionFile, ProjectedShapeObserver } from "./projected-shape-observer.js";
import { compareNamedShapes, type NamedShape } from "./shape-observer-mechanics.js";

function load(files: readonly AdmittedProjectionFile[]): Map<string, NamedShape> {
  const found = new Map<string, NamedShape>();
  for (const file of files) {
    const dataclassPattern = /@dataclass\(frozen=True\)\r?\nclass (\w+):\r?\n([\s\S]*?)(?=\r?\n@dataclass|$)/g;
    let match: RegExpExecArray | null;
    while ((match = dataclassPattern.exec(file.content))) {
      const fields = (match[2] ?? "").split("\n").map((line) => line.trim())
        .filter((line) => line && !line.startsWith("#") && !line.startsWith("\"\"\""))
        .filter((line) => /^(\w+):/.test(line));
      found.set(match[1] as string, { description: fields.join(", ") });
    }
    const literalPattern = /^(\w+) = Literal\[([\s\S]*?)\]$/gm;
    while ((match = literalPattern.exec(file.content))) {
      found.set(match[1] as string, {
        description: (match[2] ?? "").split(",").map((value) => value.trim()).filter(Boolean).join(", ")
      });
    }
  }
  return found;
}

export class PythonProjectedShapeObserver implements ProjectedShapeObserver {
  readonly target = "python" as const;
  observe(admittedFiles: readonly AdmittedProjectionFile[], plan: ProjectionPlan): ShapeEvidence {
    return compareNamedShapes(load(admittedFiles), load(plan.files));
  }
}
