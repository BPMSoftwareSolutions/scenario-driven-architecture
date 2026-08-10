import { sha256 } from "../../primitives/sha256.js";
import type { ProjectionPlanFile } from "../model/projection-plan.js";
import type { TargetTypeDefinition } from "../model/target-projection-graph.js";

export function projectionFile(
  relativePath: string,
  content: string,
  definition: TargetTypeDefinition
): ProjectionPlanFile {
  const sourcePointers = [
    definition.sourcePointer,
    ...(definition.kind === "object"
      ? [
          ...definition.fields.map((field) => field.sourcePointer),
          ...definition.constants.map((constant) => constant.sourcePointer)
        ]
      : [])
  ];
  return {
    relativePath,
    content,
    digest: sha256(content),
    sourcePointers: [...new Set(sourcePointers)]
  };
}

export function encodedLiteral(target: "csharp" | "go" | "java" | "node" | "python", value: string | number | boolean): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean" && target === "python") return value ? "True" : "False";
  return String(value);
}
