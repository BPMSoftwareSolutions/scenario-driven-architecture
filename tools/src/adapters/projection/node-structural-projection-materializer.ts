import fs from "node:fs";
import path from "node:path";
import type { ProjectionPlan } from "../../projection/model/projection-plan.js";

// Writes a ProjectionPlan to disk: clears existing *.ts files in the
// target directory, then writes every planned file. Matches the legacy
// projects-node-structural-model.js main()'s exact clear-then-write
// behavior for both the sandboxed src/generated output and, when given
// an override, the real src/contracts directory during promotion.
export class NodeStructuralProjectionMaterializer {
  constructor(private readonly repositoryRoot: string) {}

  materialize(plan: ProjectionPlan): void {
    const outDir = path.join(this.repositoryRoot, "languages", "node", plan.outputDirectory);
    fs.mkdirSync(outDir, { recursive: true });
    for (const existing of fs.readdirSync(outDir)) {
      if (existing.endsWith(".ts")) fs.unlinkSync(path.join(outDir, existing));
    }
    for (const file of plan.files) {
      fs.writeFileSync(path.join(outDir, file.relativePath), file.content, "utf8");
    }
  }
}
