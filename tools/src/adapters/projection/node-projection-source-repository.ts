import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { SourceFact } from "../../model/semantic-model.js";
import type { ClockPort } from "../../ports/infrastructure-ports.js";
import type { JsonSchema } from "../../projection/ir/schema-mechanics.js";
import type { StructuralProjectionProfile } from "../../projection/model/projection-profile.js";
import type { AdmittedSourceFile } from "../../capabilities/structural-model-projection/determine-projected-shape-equivalence/model.js";

function digest(content: string): string {
  return `sha256:${createHash("sha256").update(content).digest("hex")}`;
}

function derivedFact<T>(sourceRef: string, value: T, observedAt: string): SourceFact<T> {
  const encoded = JSON.stringify(value);
  return Object.freeze({ sourceRef, digest: digest(encoded), observedAt, value });
}

export class NodeProjectionSourceRepository {
  constructor(
    private readonly repositoryRoot: string,
    private readonly clock: ClockPort
  ) {}

  loadSchemas(): SourceFact<Readonly<Record<string, JsonSchema>>> {
    const observedAt = this.clock.now();
    const schemasDir = path.join(this.repositoryRoot, "kernel", "schemas");
    const schemas: Record<string, JsonSchema> = {};
    for (const file of fs.readdirSync(schemasDir)) {
      if (!file.endsWith(".schema.json")) continue;
      schemas[file] = JSON.parse(fs.readFileSync(path.join(schemasDir, file), "utf8")) as JsonSchema;
    }
    return derivedFact(schemasDir, schemas, observedAt);
  }

  loadProfile(): SourceFact<StructuralProjectionProfile> {
    const observedAt = this.clock.now();
    const profilePath = path.join(
      this.repositoryRoot, "languages", "node", "projection", "scenario-kernel-node.projection.json"
    );
    const encoded = fs.readFileSync(profilePath, "utf8");
    return Object.freeze({
      sourceRef: profilePath,
      digest: digest(encoded),
      observedAt,
      value: JSON.parse(encoded) as StructuralProjectionProfile
    });
  }

  loadAdmittedSource(): SourceFact<readonly AdmittedSourceFile[]> {
    const observedAt = this.clock.now();
    const contractsDir = path.join(this.repositoryRoot, "languages", "node", "src", "contracts");
    const files: AdmittedSourceFile[] = [];
    for (const file of fs.readdirSync(contractsDir)) {
      if (!file.endsWith(".ts")) continue;
      files.push({ path: file, content: fs.readFileSync(path.join(contractsDir, file), "utf8") });
    }
    return derivedFact(contractsDir, files, observedAt);
  }
}
