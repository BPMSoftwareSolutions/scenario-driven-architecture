import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { ProjectionTarget } from "../../projection/model/projection-profile.js";
import type { TargetToolchain, ToolchainResult } from "../../projection/toolchain/target-toolchain.js";

const commands: Readonly<Record<ProjectionTarget, { readonly availability: readonly [string, readonly string[]]; readonly structural: string; readonly execution: string; readonly behavior: string }>> = {
  csharp: {
    availability: ["dotnet", ["--version"]],
    structural: "dotnet build languages/csharp/src/ScenarioKernel.Contracts --nologo",
    execution: "dotnet build languages/csharp/src/ScenarioKernel --nologo",
    behavior: "dotnet test GeneratedExecutionVectorFixtureTests"
  },
  go: {
    availability: ["go", ["version"]],
    structural: "go test ./...",
    execution: "go test ./... -run ^$",
    behavior: "go test ./conformance -run TestGeneratedExecutionVector"
  },
  java: {
    availability: ["javac", ["-version"]],
    structural: "javac --release 17 (main sources)",
    execution: "javac --release 17 (main and conformance sources)",
    behavior: "java -ea scenario.kernel.conformance.ConformanceSuite generated"
  },
  node: {
    availability: ["npx", ["tsc", "--version"]],
    structural: "npx tsc --noEmit",
    execution: "npx tsc --noEmit",
    behavior: "npx tsc && node --test dist/test/projection/"
  },
  python: {
    availability: ["python-venv", ["-c", "pass"]],
    structural: ".venv/bin/python -m mypy",
    execution: ".venv/bin/python -m mypy",
    behavior: ".venv/bin/python -m pytest tests/conformance -m generated -q"
  }
};

function javaSources(root: string, includeTests: boolean): string[] {
  const files: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      // Projection transactions keep the previously admitted tree in a hidden
      // sibling while the candidate is proved. That backup is rollback state,
      // not a second Java source root.
      if (entry.name.startsWith(".")) continue;
      const resolved = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(resolved);
      else if (entry.isFile() && entry.name.endsWith(".java")) files.push(resolved);
    }
  };
  walk(path.join(root, "src", "main", "java"));
  if (includeTests) walk(path.join(root, "src", "test", "java"));
  return files.sort();
}

function result(command: string, processResult: SpawnSyncReturns<string>): ToolchainResult {
  const ran = !processResult.error;
  const conforming = ran && processResult.status === 0;
  const stderr = processResult.stderr?.trim();
  return Object.freeze({
    command,
    ran,
    exitCode: ran ? processResult.status : null,
    conforming,
    ...(!ran ? { reason: processResult.error?.message ?? "toolchain did not run" } : {}),
    ...(stderr ? { stderr: stderr.slice(0, 2000) } : {})
  });
}

export class NodeTargetToolchain implements TargetToolchain {
  private readonly languageRoot: string;
  private readonly pythonExecutable: string;

  constructor(
    private readonly repositoryRoot: string,
    readonly target: ProjectionTarget
  ) {
    this.languageRoot = path.join(repositoryRoot, "languages", target);
    const candidates = [
      path.join(this.languageRoot, ".venv", "bin", "python"),
      path.join(this.languageRoot, ".venv", "Scripts", "python.exe")
    ];
    this.pythonExecutable = candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0] ?? "python";
  }

  available(): boolean {
    if (this.target === "python" && !fs.existsSync(this.pythonExecutable)) return false;
    const [declaredCommand, args] = commands[this.target].availability;
    const command = declaredCommand === "python-venv" ? this.pythonExecutable : declaredCommand;
    const checked = spawnSync(command, [...args], {
      cwd: this.languageRoot,
      encoding: "utf8",
      timeout: 30_000,
      ...(this.target === "node" ? { shell: true } : {})
    });
    return !checked.error && checked.status === 0;
  }

  compileStructural(): ToolchainResult {
    return this.target === "java"
      ? this.compileJava(false, "projection-classes", commands.java.structural)
      : this.compileLanguage(commands[this.target].structural, false);
  }

  compileExecution(): ToolchainResult {
    return this.target === "java"
      ? this.compileJava(true, "projection-conformance-classes", commands.java.execution)
      : this.compileLanguage(commands[this.target].execution, true);
  }

  proveExecutionBehavior(): ToolchainResult {
    const command = commands[this.target].behavior;
    switch (this.target) {
      case "csharp":
        return result(command, spawnSync("dotnet", [
          "test", "languages/csharp/tests/ScenarioKernel.ConformanceTests", "--filter",
          "FullyQualifiedName~GeneratedExecutionVectorFixtureTests", "--nologo"
        ], { cwd: this.repositoryRoot, encoding: "utf8", timeout: 120_000 }));
      case "go":
        return result(command, spawnSync("go", ["test", "./conformance", "-run", "TestGeneratedExecutionVector"], {
          cwd: this.languageRoot, encoding: "utf8", timeout: 120_000
        }));
      case "java": {
        const output = path.join(this.languageRoot, "target", "projection-conformance-classes");
        return result(command, spawnSync("java", [
          "-ea", "-cp", output, "scenario.kernel.conformance.ConformanceSuite", "generated"
        ], { cwd: this.repositoryRoot, encoding: "utf8", timeout: 120_000 }));
      }
      case "node": {
        const build = spawnSync("npx", ["tsc"], { cwd: this.languageRoot, encoding: "utf8", timeout: 120_000, shell: true });
        if (build.error || build.status !== 0) return result(command, build);
        return result(command, spawnSync("node", ["--test", "dist/test/projection/"], {
          cwd: this.languageRoot, encoding: "utf8", timeout: 120_000
        }));
      }
      case "python":
        return result(command, spawnSync(this.pythonExecutable, ["-m", "pytest", "tests/conformance", "-m", "generated", "-q"], {
          cwd: this.languageRoot, encoding: "utf8", timeout: 120_000
        }));
    }
  }

  private compileLanguage(command: string, execution: boolean): ToolchainResult {
    switch (this.target) {
      case "csharp":
        return result(command, spawnSync("dotnet", [
          "build", execution ? "languages/csharp/src/ScenarioKernel" : "languages/csharp/src/ScenarioKernel.Contracts", "--nologo"
        ], { cwd: this.repositoryRoot, encoding: "utf8", timeout: 120_000 }));
      case "go":
        return result(command, spawnSync("go", execution ? ["test", "./...", "-run", "^$"] : ["test", "./..."], {
          cwd: this.languageRoot, encoding: "utf8", timeout: 120_000
        }));
      case "node":
        return result(command, spawnSync("npx", ["tsc", "--noEmit"], {
          cwd: this.languageRoot, encoding: "utf8", timeout: 120_000, shell: true
        }));
      case "python":
        return result(command, spawnSync(this.pythonExecutable, ["-m", "mypy"], {
          cwd: this.languageRoot, encoding: "utf8", timeout: 120_000
        }));
      case "java":
        throw new Error("Java compilation uses compileJava.");
    }
  }

  private compileJava(includeTests: boolean, outputName: string, command: string): ToolchainResult {
    const output = path.join(this.languageRoot, "target", outputName);
    fs.rmSync(output, { recursive: true, force: true });
    fs.mkdirSync(output, { recursive: true });
    return result(command, spawnSync("javac", ["--release", "17", "-d", output, ...javaSources(this.languageRoot, includeTests)], {
      cwd: this.repositoryRoot, encoding: "utf8", timeout: 120_000
    }));
  }
}
