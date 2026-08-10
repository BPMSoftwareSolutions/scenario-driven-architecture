import type { ProjectionTarget } from "../model/projection-profile.js";
import type { StructuralProjectionProvider } from "./structural-projection-provider.js";
import { CSharpStructuralProjectionProvider } from "./csharp/structural-projection-provider.js";
import { GoStructuralProjectionProvider } from "./go/structural-projection-provider.js";
import { JavaStructuralProjectionProvider } from "./java/structural-projection-provider.js";
import { NodeStructuralProjectionProvider } from "./node/structural-projection-provider.js";
import { PythonStructuralProjectionProvider } from "./python/structural-projection-provider.js";

const providers: ReadonlyMap<ProjectionTarget, StructuralProjectionProvider> = new Map<ProjectionTarget, StructuralProjectionProvider>([
  ["csharp", new CSharpStructuralProjectionProvider()],
  ["go", new GoStructuralProjectionProvider()],
  ["java", new JavaStructuralProjectionProvider()],
  ["node", new NodeStructuralProjectionProvider()],
  ["python", new PythonStructuralProjectionProvider()]
]);

export function structuralProjectionProvider(target: ProjectionTarget): StructuralProjectionProvider {
  const provider = providers.get(target);
  if (!provider) throw new Error(`No structural projection provider is bound for '${target}'.`);
  return provider;
}
