import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { SourceFact } from "../../model/semantic-model.js";
import type { ClockPort } from "../../ports/infrastructure-ports.js";
import type { JsonSchema } from "../../projection/ir/schema-mechanics.js";
import type { ProjectionTarget, StructuralProjectionProfile } from "../../projection/model/projection-profile.js";
import { NodeLanguageTargetRegistry } from "./node-language-target-registry.js";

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
    const registry = new NodeLanguageTargetRegistry(this.repositoryRoot);
    const profilePath = registry.targetPath(target, registry.registration(target).projectionProfileRef);
    const encoded = fs.readFileSync(profilePath, "utf8");
    const profile = JSON.parse(encoded) as StructuralProjectionProfile;
    if (profile.language !== target) throw new Error(`Projection profile '${profilePath}' declares '${profile.language}'.`);
    return fact(path.relative(this.repositoryRoot, profilePath), profile, this.clock.now(), encoded);
  }

  loadAdmittedSource(target: ProjectionTarget): SourceFact<readonly SourceFileFact[]> {
    const registry = new NodeLanguageTargetRegistry(this.repositoryRoot);
    const registration = registry.registration(target);
    const directory = registry.targetPath(target, registration.admittedStructuralSource.directory);
    const relativeDirectory = path.relative(this.repositoryRoot, directory);
    const excluded = new Set(registration.admittedStructuralSource.excludedFiles ?? []);
    const files: SourceFileFact[] = [];
    const walk = (current: string): void => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
        const resolved = path.join(current, entry.name);
        if (entry.isDirectory()) walk(resolved);
        else if (entry.isFile()) {
          const relative = path.relative(directory, resolved).replaceAll("\\", "/");
          if (!excluded.has(relative) && registration.admittedStructuralSource.extensions.some((extension) => entry.name.endsWith(extension))) {
            files.push({ path: relative, content: fs.readFileSync(resolved, "utf8") });
          }
        }
      }
    };
    walk(directory);
    return fact(relativeDirectory, files, this.clock.now());
  }

  loadExecutionVector(): SourceFact<unknown> {
    const relativePath = "kernel/contracts/execution/scenario-kernel-execution-vector.json";
    const encoded = fs.readFileSync(path.join(this.repositoryRoot, ...relativePath.split("/")), "utf8");
    return fact(relativePath, JSON.parse(encoded) as unknown, this.clock.now(), encoded);
  }

  fixtureCount(): number {
    return fs.readdirSync(path.join(this.repositoryRoot, "conformance", "corpus", "execution"))
      .filter((file) => file.endsWith(".json")).length;
  }
}
