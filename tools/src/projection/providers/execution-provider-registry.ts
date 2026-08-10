import type { ProjectionTarget } from "../model/projection-profile.js";
import { CsharpExecutionProjectionProvider } from "./csharp/execution-projection-provider.js";
import type { ExecutionProjectionProvider } from "./execution-projection-provider.js";
import { GoExecutionProjectionProvider } from "./go/execution-projection-provider.js";
import { JavaExecutionProjectionProvider } from "./java/execution-projection-provider.js";
import { NodeExecutionProjectionProvider } from "./node/execution-projection-provider.js";
import { PythonExecutionProjectionProvider } from "./python/execution-projection-provider.js";

const providers: ReadonlyMap<ProjectionTarget, ExecutionProjectionProvider> = new Map<ProjectionTarget, ExecutionProjectionProvider>([
  ["csharp", new CsharpExecutionProjectionProvider()],
  ["go", new GoExecutionProjectionProvider()],
  ["java", new JavaExecutionProjectionProvider()],
  ["node", new NodeExecutionProjectionProvider()],
  ["python", new PythonExecutionProjectionProvider()]
]);

export function executionProjectionProvider(target: ProjectionTarget): ExecutionProjectionProvider {
  const provider = providers.get(target);
  if (!provider) throw new Error(`No execution projection provider is registered for '${target}'.`);
  return provider;
}
