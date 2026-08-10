import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { sha256 } from "../../primitives/sha256.js";
import type { ProjectionPlan } from "../../projection/model/projection-plan.js";

export interface ProjectionTransaction {
  readonly destination: string;
  readonly stagingDirectory: string;
  activate(): void;
  commit(): void;
  rollback(): void;
}

export interface ProjectionStageOptions {
  readonly preserveExistingFiles?: boolean;
  readonly managedFileExtensions?: readonly string[];
}

function assertRelativeFile(relativePath: string): void {
  if (!relativePath || path.isAbsolute(relativePath) || relativePath.split(/[\\/]/).includes("..")) {
    throw new Error(`Projection plan path '${relativePath}' escapes its target directory.`);
  }
}

export class TransactionalProjectionMaterializer {
  constructor(private readonly repositoryRoot: string) {}

  stage(plan: ProjectionPlan, options: ProjectionStageOptions = {}): ProjectionTransaction {
    const languageRoot = path.join(this.repositoryRoot, "languages", plan.target);
    const destination = path.resolve(languageRoot, plan.outputDirectory);
    if (destination !== languageRoot && !destination.startsWith(`${languageRoot}${path.sep}`)) {
      throw new Error(`Projection output '${plan.outputDirectory}' escapes languages/${plan.target}.`);
    }
    const parent = path.dirname(destination);
    fs.mkdirSync(parent, { recursive: true });
    const token = randomUUID();
    const stagingDirectory = path.join(parent, `.${path.basename(destination)}.sda-stage-${token}`);
    const backupDirectory = path.join(parent, `.${path.basename(destination)}.sda-backup-${token}`);
    fs.mkdirSync(stagingDirectory, { recursive: false });

    const seen = new Set<string>();
    try {
      if (options.preserveExistingFiles && fs.existsSync(destination)) {
        fs.cpSync(destination, stagingDirectory, { recursive: true, force: true });
        for (const entry of fs.readdirSync(stagingDirectory, { withFileTypes: true })) {
          if (entry.isFile() && options.managedFileExtensions?.some((extension) => entry.name.endsWith(extension))) {
            fs.unlinkSync(path.join(stagingDirectory, entry.name));
          }
        }
        const priorManifest = path.join(stagingDirectory, ".sda-projection-manifest.json");
        if (fs.existsSync(priorManifest)) fs.unlinkSync(priorManifest);
      }
      for (const file of plan.files) {
        assertRelativeFile(file.relativePath);
        if (seen.has(file.relativePath)) throw new Error(`Projection plan contains duplicate path '${file.relativePath}'.`);
        seen.add(file.relativePath);
        if (sha256(file.content) !== file.digest) throw new Error(`Projection plan digest mismatch for '${file.relativePath}'.`);
        const target = path.join(stagingDirectory, file.relativePath);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, file.content, "utf8");
      }
      const manifest = {
        manifestType: "sda-projection-manifest.v1",
        target: plan.target,
        outputDirectory: plan.outputDirectory,
        files: plan.files.map(({ relativePath, digest, sourcePointers }) => ({ relativePath, digest, sourcePointers }))
      };
      fs.writeFileSync(
        path.join(stagingDirectory, ".sda-projection-manifest.json"),
        `${JSON.stringify(manifest, null, 2)}\n`,
        "utf8"
      );
    } catch (error) {
      fs.rmSync(stagingDirectory, { recursive: true, force: true });
      throw error;
    }

    let activated = false;
    let completed = false;
    return {
      destination,
      stagingDirectory,
      activate(): void {
        if (completed || activated) throw new Error("Projection transaction cannot be activated twice.");
        if (fs.existsSync(destination)) fs.renameSync(destination, backupDirectory);
        try {
          fs.renameSync(stagingDirectory, destination);
          activated = true;
        } catch (error) {
          if (fs.existsSync(backupDirectory)) fs.renameSync(backupDirectory, destination);
          throw error;
        }
      },
      commit(): void {
        if (!activated || completed) throw new Error("Only an active projection transaction can commit.");
        if (fs.existsSync(backupDirectory)) fs.rmSync(backupDirectory, { recursive: true, force: true });
        completed = true;
      },
      rollback(): void {
        if (completed) return;
        if (activated && fs.existsSync(destination)) fs.rmSync(destination, { recursive: true, force: true });
        if (fs.existsSync(backupDirectory)) fs.renameSync(backupDirectory, destination);
        if (fs.existsSync(stagingDirectory)) fs.rmSync(stagingDirectory, { recursive: true, force: true });
        completed = true;
      }
    };
  }
}
