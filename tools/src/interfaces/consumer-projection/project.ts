import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  ConsumerCapabilityCompiler,
  type ConsumerCompilationOptions,
  type ConsumerCompilationResult
} from "../../consumer-projection/application/consumer-capability-compiler.js";
export { parseAnnotatedGherkin } from "../../adapters/consumer-projection/annotated-gherkin-parser.js";
export { composeCapability } from "../../consumer-projection/authority/consumer-capability-composer.js";
export { projectTransitionsFromSemanticGraph } from "../../consumer-projection/authority/semantic-transition-graph-builder.js";
export { deriveMechanicRequirements, resolvePlatformMechanics } from "../../consumer-projection/authority/platform-responsibility-resolver.js";
export { projectExpectedTelemetry } from "../../consumer-projection/providers/common/expected-telemetry-projector.js";
export { projectConsumerQuery } from "../../consumer-projection/providers/common/consumer-query-projector.js";

function inferredRepositoryRoot(): string {
  const cwd = process.cwd();
  if (fs.existsSync(path.join(cwd, "kernel", "schemas"))) return cwd;
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
}

export async function projectConsumerCapability(
  workspaceRoot: string,
  options: ConsumerCompilationOptions & { readonly repositoryRoot?: string } = {}
): Promise<ConsumerCompilationResult> {
  const repositoryRoot = options.repositoryRoot ?? inferredRepositoryRoot();
  const compilerOptions: ConsumerCompilationOptions = {
    ...(options.projectionTargets ? { projectionTargets: options.projectionTargets } : {}),
    ...(options.failureInjection ? { failureInjection: options.failureInjection } : {}),
    ...(options.executionId ? { executionId: options.executionId } : {}),
    ...(options.proofProfile ? { proofProfile: options.proofProfile } : {}),
    ...(options.fullMechanics ? { fullMechanics: true } : {}),
    ...(options.codegenPatterns ? { codegenPatterns: options.codegenPatterns } : {})
  };
  return new ConsumerCapabilityCompiler(repositoryRoot).compile(workspaceRoot, compilerOptions);
}

async function main(): Promise<void> {
  const workspaceRoot = process.argv[2];
  if (!workspaceRoot) throw new Error("Usage: project-consumer-capability <workspace-root> [--targets=node,csharp,python] [--codegen-pattern=<patternType>]");
  const targetOption = process.argv.find((argument) => argument.startsWith("--targets="));
  const projectionTargets = targetOption
    ? targetOption.slice("--targets=".length).split(",").filter(Boolean) as ConsumerCompilationOptions["projectionTargets"]
    : undefined;
  const proofProfileOption = process.argv.find((argument) => argument.startsWith("--proof-profile="));
  const proofProfile = proofProfileOption
    ? JSON.parse(fs.readFileSync(path.resolve(proofProfileOption.slice("--proof-profile=".length)), "utf8")) as ConsumerCompilationOptions["proofProfile"]
    : undefined;
  const fullMechanics = process.argv.includes("--full-mechanics");
  const codegenPatterns = process.argv
    .filter((argument) => argument.startsWith("--codegen-pattern="))
    .map((argument) => argument.slice("--codegen-pattern=".length))
    .filter((patternType) => patternType.length > 0);
  const result = await projectConsumerCapability(workspaceRoot, {
    ...(projectionTargets ? { projectionTargets } : {}),
    ...(proofProfile ? { proofProfile } : {}),
    ...(fullMechanics ? { fullMechanics: true } : {}),
    ...(codegenPatterns.length > 0 ? { codegenPatterns } : {})
  });
  process.stdout.write(
    `Projected executable consumer capability '${String(result.capability.capabilityId)}' with ` +
    `${result.scenarios.length} scenario(s), ${result.transitions.length} transition(s), ${Object.keys(result.queries).join("+")} runtime(s), and tests into ` +
    `${path.relative(process.cwd(), result.outDir)}.\n`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write(`Consumer compilation failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
