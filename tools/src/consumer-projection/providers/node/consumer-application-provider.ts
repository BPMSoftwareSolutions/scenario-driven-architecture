import path from "node:path";
import { pathToFileURL } from "node:url";
import { sha256 } from "../../../primitives/sha256.js";
import type { ConsumerProjectionPlanFile } from "../../model/consumer-projection-plan.js";
import type { ConsumerApplicationProvider, ConsumerApplicationProviderInput } from "../consumer-application-provider.js";

function entry(relativePath: string, content: string): ConsumerProjectionPlanFile {
  return Object.freeze({ relativePath, content, digest: sha256(content), sourcePointers: ["languages/typescript/runtimes/node/admitted-consumer-platform.mjs"], target: "node" });
}

export function resolvePlatformRuntimeRef(repositoryRoot: string, projectedNodeDir: string): string {
  const runtime = path.resolve(repositoryRoot, "languages", "typescript", "runtimes", "node", "admitted-consumer-platform.mjs");
  const relative = path.relative(projectedNodeDir, runtime);
  if (path.isAbsolute(relative)) return pathToFileURL(runtime).href;
  const normalized = relative.replaceAll("\\", "/");
  return normalized.startsWith(".") ? normalized : `./${normalized}`;
}

export function renderRuntime(platformRuntimeRef: string): string {
  return `// GENERATED PURE PROJECTION SEAM. Do not hand-edit.\nimport bind from "${platformRuntimeRef}";\nexport const executeCapability = bind(import.meta.url, "../application-binding.node.json");\n`;
}

export function renderQuery(platformRuntimeRef: string): string {
  return `// GENERATED PURE PROJECTION SEAM. Do not hand-edit.\nimport query from "${platformRuntimeRef}";\nexport const queryConformance = query.conformance(import.meta.url, "../application-binding.node.json");\n`;
}

export function renderCli(platformRuntimeRef: string): string {
  return `#!/usr/bin/env node\n// GENERATED PURE PROJECTION SEAM. Do not hand-edit.\nimport deliver from "${platformRuntimeRef}";\ndeliver.cli(import.meta.url, "../application-binding.node.json");\n`;
}

export function renderProjectedTest(platformRuntimeRef: string): string {
  return `// GENERATED PURE PROJECTION SEAM. Do not hand-edit.\nimport prove from "${platformRuntimeRef}";\nprove.tests(import.meta.url, "../application-binding.node.json");\n`;
}

export class NodeConsumerApplicationProvider implements ConsumerApplicationProvider {
  readonly target = "node" as const;

  render(input: ConsumerApplicationProviderInput): readonly ConsumerProjectionPlanFile[] {
    const reference = resolvePlatformRuntimeRef(input.repositoryRoot, path.join(input.workspaceRoot, "projected", "node"));
    return Object.freeze([
      entry("node/conformance-query.generated.mjs", renderQuery(reference)),
      entry("node/capability-runtime.generated.mjs", renderRuntime(reference)),
      ...input.interfaceAuthority.interfaces
        .filter((binding) => binding.kind === "cli")
        .map((binding) => entry(`node/${binding.interfaceId}.generated.mjs`, renderCli(reference))),
      entry("node/capability.projected.test.mjs", renderProjectedTest(reference))
    ]);
  }
}
