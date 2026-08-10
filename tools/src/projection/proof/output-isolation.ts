import type { StructuralProjectionProfile } from "../model/projection-profile.js";

export interface OutputIsolationConflict {
  readonly a: string;
  readonly b: string;
  readonly reason: string;
}

function normalize(directory: string): string {
  return directory.replace(/[\\/]+$/, "").replaceAll("\\", "/");
}

export function outputsOverlap(a: string, b: string): boolean {
  const left = normalize(a);
  const right = normalize(b);
  return left === right || left.startsWith(`${right}/`) || right.startsWith(`${left}/`);
}

export function validateOutputIsolation(profile: StructuralProjectionProfile): readonly OutputIsolationConflict[] {
  const execution = profile.executionMechanics?.kernelOutputDirectory;
  if (typeof execution !== "string") return Object.freeze([]);
  if (!outputsOverlap(profile.outputDirectory, execution)) return Object.freeze([]);
  return Object.freeze([{
    a: profile.outputDirectory,
    b: execution,
    reason: "structural and execution outputs are identical or nested"
  }]);
}
