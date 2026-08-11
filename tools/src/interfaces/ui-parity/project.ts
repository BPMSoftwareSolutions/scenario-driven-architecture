#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { UiParityProjector } from "../../ui-parity/application/ui-parity-projector.js";

function defaultRepositoryRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
}

export function projectUiParity(workspaceRoot: string): ReturnType<UiParityProjector["project"]> {
  return new UiParityProjector(defaultRepositoryRoot()).project(workspaceRoot);
}

async function main(): Promise<void> {
  const workspace = process.argv[2];
  if (!workspace) throw new Error("Usage: project-ui-parity <consumer-workspace>");
  const result = projectUiParity(path.resolve(workspace));
  process.stdout.write(`${JSON.stringify({
    applicationId: result.applicationId,
    authorityDigest: result.authorityDigest,
    vectorCorpusDigest: result.vectorCorpusDigest,
    targets: result.targets,
    declaredTargets: result.declaredTargets,
    projectedTargets: result.projectedTargets,
    executableOrigin: result.executableOrigin,
    disposition: result.disposition,
    repositoryRoot: defaultRepositoryRoot()
  })}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
