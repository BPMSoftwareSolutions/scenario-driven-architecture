import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { SourceFact } from "../../model/semantic-model.js";
import type { ClockPort } from "../../ports/infrastructure-ports.js";
import type { JsonSchema } from "../../projection/ir/schema-mechanics.js";
import type { ProjectionTarget, StructuralProjectionProfile } from "../../projection/model/projection-profile.js";

export interface SourceFileFact {
  readonly path: string;
  readonly content: string;
}

function digest(content: string): string {
  return `sha256:${createHash("sha256").update(content).digest("hex")}`;
}

function fact<T>(sourceRef: string, value: T, observedAt: string, encoded = JSON.stringify(value)): SourceFact<T> {
  return Object.freeze({ sourceRef, digest: digest(encoded), observedAt, value });
}

const profileNames: Readonly<Record<ProjectionTarget, string>> = {
  csharp: "scenario-kernel-csharp.projection.json",
  go: "scenario-kernel-go.projection.json",
  java: "scenario-kernel-java.projection.json",
  node: "scenario-kernel-node.projection.json",
  python: "scenario-kernel-python.projection.json"
};

const admittedDirectories: Readonly<Record<ProjectionTarget, string>> = {
  csharp: "src/ScenarioKernel.Contracts",
  go: "generated",
  java: "src/main/java/scenario/kernel/generated",
  node: "src/contracts",
  python: "src/scenario_kernel/contracts"
};

const admittedExtensions: Readonly<Record<ProjectionTarget, string>> = {
  csharp: ".cs",
  go: ".generated.go",
  java: ".java",
  node: ".ts",
  python: ".py"
};

export class NodeProjectionRepository {
  constructor(
    private readonly repositoryRoot: string,
    private readonly clock: ClockPort
  ) {}

  loadSchemas(): SourceFact<Readonly<Record<string, JsonSchema>>> {
    const schemasDirectory = path.join(this.repositoryRoot, "kernel", "schemas");
    const schemas: Record<string, JsonSchema> = {};
    for (const file of fs.readdirSync(schemasDirectory).sort()) {
      if (file.endsWith(".schema.json")) {
        schemas[file] = JSON.parse(fs.readFileSync(path.join(schemasDirectory, file), "utf8")) as JsonSchema;
      }
    }
    return fact(path.relative(this.repositoryRoot, schemasDirectory), Object.freeze(schemas), this.clock.now());
  }

  loadProfile(target: ProjectionTarget): SourceFact<StructuralProjectionProfile> {
    const profilePath = path.join(this.repositoryRoot, "languages", target, "projection", profileNames[target]);
    const encoded = fs.readFileSync(profilePath, "utf8");
    const profile = JSON.parse(encoded) as StructuralProjectionProfile;
    if (profile.language !== target) throw new Error(`Projection profile '${profilePath}' declares '${profile.language}'.`);
    return fact(path.relative(this.repositoryRoot, profilePath), profile, this.clock.now(), encoded);
  }

  loadAdmittedSource(target: ProjectionTarget): SourceFact<readonly SourceFileFact[]> {
    const relativeDirectory = path.join("languages", target, admittedDirectories[target]);
    const directory = path.join(this.repositoryRoot, relativeDirectory);
    const extension = admittedExtensions[target];
    const files = fs.readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(extension) && entry.name !== "__init__.py")
      .map((entry) => ({ path: entry.name, content: fs.readFileSync(path.join(directory, entry.name), "utf8") }));
    return fact(relativeDirectory, files, this.clock.now());
  }

  loadExecutionVector(): SourceFact<unknown> {
    const relativePath = path.join("kernel", "contracts", "execution", "scenario-kernel-execution-vector.json");
    const encoded = fs.readFileSync(path.join(this.repositoryRoot, relativePath), "utf8");
    return fact(relativePath, JSON.parse(encoded) as unknown, this.clock.now(), encoded);
  }

  fixtureCount(): number {
    return fs.readdirSync(path.join(this.repositoryRoot, "conformance", "corpus", "execution"))
      .filter((file) => file.endsWith(".json")).length;
  }
}
