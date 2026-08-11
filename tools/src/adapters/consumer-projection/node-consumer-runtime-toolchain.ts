import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import type { ConsumerRuntimeToolchain, InspectableQueryExecutor } from "../../ports/consumer-projection/consumer-runtime-toolchain.js";
import type { ConsumerProjectionTarget, JsonRecord } from "../../consumer-projection/model/consumer-workspace-facts.js";

function lastJson(stdout: string): JsonRecord {
  const line = stdout.trim().split(/\r?\n/).at(-1);
  if (!line) throw new Error("Consumer runtime produced no JSON result.");
  return JSON.parse(line) as JsonRecord;
}

function resolveCsharpProject(workspaceRoot: string): string {
  const next = path.join(workspaceRoot, "projected", "csharp", "ProjectedConsumerCli.generated.csproj");
  if (fs.existsSync(next)) return next;
  return path.join(workspaceRoot, "projected", "csharp", "ProjectedConsumer.generated.csproj");
}

export class NodeConsumerRuntimeToolchain implements ConsumerRuntimeToolchain {
  private readonly python: string;
  constructor(private readonly repositoryRoot: string) {
    const pythonRoot = path.join(repositoryRoot, "languages", "python");
    const candidates = [
      path.join(pythonRoot, ".venv", "bin", "python"),
      path.join(pythonRoot, ".venv", "Scripts", "python.exe")
    ];
    this.python = candidates.find((candidate) => fs.existsSync(candidate)) ?? "python";
  }

  available(target: ConsumerProjectionTarget): boolean {
    const command = target === "csharp" ? "dotnet" : target === "python" ? this.python : process.execPath;
    const args = target === "csharp" ? ["--version"] : target === "python" ? ["-c", "pass"] : ["--version"];
    if (target === "python" && this.python === "python") return false;
    const result = spawnSync(command, args, { cwd: this.repositoryRoot, encoding: "utf8", timeout: 30_000 });
    return !result.error && result.status === 0;
  }

  prepare(target: ConsumerProjectionTarget, workspaceRoot: string): void {
    if (target !== "csharp") return;
    const project = resolveCsharpProject(workspaceRoot);
    const result = spawnSync("dotnet", ["build", project, "--nologo"], {
      cwd: this.repositoryRoot, encoding: "utf8", timeout: 120_000
    });
    if (result.error || result.status !== 0) {
      throw new Error(result.error?.message || result.stderr || result.stdout || "C# consumer build failed");
    }
  }

  execute(target: ConsumerProjectionTarget, workspaceRoot: string, interfaceId: string, input: unknown): JsonRecord {
    const argument = JSON.stringify(input);
    let result;
    if (target === "node") {
      result = spawnSync(process.execPath, [path.join(workspaceRoot, "projected", "node", `${interfaceId}.generated.mjs`), argument], {
        cwd: this.repositoryRoot, encoding: "utf8", timeout: 120_000
      });
    } else if (target === "csharp") {
      result = spawnSync("dotnet", [
        "run", "--project", resolveCsharpProject(workspaceRoot),
        "--no-build", "--", argument
      ], { cwd: this.repositoryRoot, encoding: "utf8", timeout: 120_000 });
    } else {
      const sourceRoot = path.join(this.repositoryRoot, "languages", "python", "src");
      result = spawnSync(this.python, [path.join(workspaceRoot, "projected", "python", "consumer.generated.py"), argument], {
        cwd: this.repositoryRoot,
        encoding: "utf8",
        timeout: 120_000,
        env: { ...process.env, PYTHONPATH: [sourceRoot, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter) }
      });
    }
    if (result.error || result.status !== 0) {
      throw new Error(result.error?.message ?? result.stderr ?? result.stdout ?? `${target} consumer execution failed`);
    }
    return lastJson(result.stdout);
  }
}

export class NodeInspectableQueryExecutor implements InspectableQueryExecutor {
  constructor(private readonly repositoryRoot: string) {}
  async execute(catalog: JsonRecord, profile: unknown, queryId: string, params: JsonRecord): Promise<unknown> {
    const moduleUrl = pathToFileURL(path.join(this.repositoryRoot, "languages", "typescript", "runtimes", "node", "query-cli.mjs")).href;
    const module = await import(moduleUrl) as { readonly runQuery: (catalog: JsonRecord, profile: unknown, queryId: string, params: JsonRecord) => unknown };
    return module.runQuery(catalog, profile, queryId, params);
  }
}
