import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const suites = [
  "test:tools",
  "test:projection",
  "test:execution-projection",
  "test:execution-closure",
  // Admission runs after projection so its proof-input digests describe the
  // final generated language sources left by the aggregate gate.
  "test:kernel",
  "test:consumer-projection"
] as const;

export function runReferenceGate(repositoryRoot: string): void {
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  let failed: string | null = null;
  for (const suite of suites) {
    const result = spawnSync(npm, ["run", suite], {
      cwd: repositoryRoot,
      stdio: "inherit",
      timeout: 600000,
      shell: process.platform === "win32"
    });
    if (result.error || result.status !== 0) {
      failed = suite;
      break;
    }
  }
  const restore = spawnSync(process.execPath, [
    path.join(repositoryRoot, "artifacts", "tools", "dist", "interfaces", "consumer-projection", "project.js"),
    path.join(repositoryRoot, "examples", "generic-capability"),
    "--targets=node,csharp,python"
  ], {
    cwd: repositoryRoot,
    stdio: "inherit",
    timeout: 600000
  });
  if (failed) throw new Error(`Aggregate verification failed in ${failed}.`);
  if (restore.error || restore.status !== 0) {
    throw new Error("Aggregate verification passed but reference projection restoration failed.");
  }
}

function main(): void {
  try {
    runReferenceGate(path.resolve(process.argv[2] ?? process.cwd()));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
