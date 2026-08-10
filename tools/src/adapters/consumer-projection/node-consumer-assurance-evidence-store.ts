import fs from "node:fs";
import path from "node:path";
import type { ConsumerAssuranceEvidenceStore } from "../../ports/consumer-projection/consumer-assurance-evidence-store.js";

export class NodeConsumerAssuranceEvidenceStore implements ConsumerAssuranceEvidenceStore {
  constructor(private readonly repositoryRoot: string) {}
  write(workspaceRoot: string, relativePath: string, value: unknown): string {
    return this.writeAt(path.resolve(workspaceRoot), relativePath, value);
  }
  writeRepository(relativePath: string, value: unknown): string {
    return this.writeAt(this.repositoryRoot, relativePath, value);
  }
  private writeAt(root: string, relativePath: string, value: unknown): string {
    const destination = path.resolve(root, relativePath);
    if (destination !== root && !destination.startsWith(`${root}${path.sep}`)) throw new Error(`Assurance evidence path '${relativePath}' escapes its root.`);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    return destination;
  }
}
