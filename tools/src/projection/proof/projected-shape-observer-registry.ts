import type { ProjectionTarget } from "../model/projection-profile.js";
import { CSharpProjectedShapeObserver } from "./csharp-projected-shape-observer.js";
import { GoProjectedShapeObserver } from "./go-projected-shape-observer.js";
import { JavaProjectedShapeObserver } from "./java-projected-shape-observer.js";
import { NodeProjectedShapeObserver } from "./node-projected-shape-observer.js";
import { PythonProjectedShapeObserver } from "./python-projected-shape-observer.js";
import type { ProjectedShapeObserver } from "./projected-shape-observer.js";

const observers: ReadonlyMap<ProjectionTarget, ProjectedShapeObserver> = new Map<ProjectionTarget, ProjectedShapeObserver>([
  ["csharp", new CSharpProjectedShapeObserver()],
  ["go", new GoProjectedShapeObserver()],
  ["java", new JavaProjectedShapeObserver()],
  ["node", new NodeProjectedShapeObserver()],
  ["python", new PythonProjectedShapeObserver()]
]);

export function projectedShapeObserver(target: ProjectionTarget): ProjectedShapeObserver {
  const observer = observers.get(target);
  if (!observer) throw new Error(`No projected-shape observer is bound for '${target}'.`);
  return observer;
}
