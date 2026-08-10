// TypeScript port of tools/projection/compares-node-projected-shape.js —
// extracts `export interface X {...}` field lists and `export type X = ...`
// enum unions by name and diffs them, member-for-member. Regex-based,
// same "reporting evidence, not the proof itself" limits as the legacy
// comparator; tsc is what proves the generated code is valid TypeScript.

import type { ProjectionPlan } from "../model/projection-plan.js";
import type { ShapeEvidence, ShapeMatchResult } from "../model/shape-evidence.js";

interface InterfaceField {
  readonly name: string;
  readonly optional: boolean;
  readonly type: string;
}

type TypeShape =
  | { readonly kind: "interface"; readonly fields: readonly InterfaceField[] }
  | { readonly kind: "enum"; readonly values: readonly string[] };

function extractInterfaces(content: string): Map<string, TypeShape> {
  const found = new Map<string, TypeShape>();
  const pattern = /export interface (\w+) \{([\s\S]*?)\n\}/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(content))) {
    const typeName = match[1] as string;
    const body = match[2] as string;
    const fields: InterfaceField[] = [];
    for (const line of body.split("\n").map((l) => l.trim()).filter(Boolean)) {
      const fieldMatch = line.match(/^(\w+)(\?)?:\s*(.+);$/);
      if (!fieldMatch) continue;
      fields.push({ name: fieldMatch[1] as string, optional: Boolean(fieldMatch[2]), type: fieldMatch[3] as string });
    }
    found.set(typeName, { kind: "interface", fields });
  }
  return found;
}

function extractEnums(content: string): Map<string, TypeShape> {
  const found = new Map<string, TypeShape>();
  const pattern = /export type (\w+) =\s*([\s\S]*?);/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(content))) {
    const typeName = match[1] as string;
    const union = match[2] as string;
    const values = union.split("|").map((v) => v.trim()).filter(Boolean);
    found.set(typeName, { kind: "enum", values });
  }
  return found;
}

function loadAll(files: readonly { readonly path: string; readonly content: string }[]): Map<string, TypeShape> {
  const all = new Map<string, TypeShape>();
  for (const file of files) {
    if (!file.path.endsWith(".ts")) continue;
    for (const [name, def] of extractInterfaces(file.content)) all.set(name, def);
    for (const [name, def] of extractEnums(file.content)) all.set(name, def);
  }
  return all;
}

function describe(def: TypeShape): string {
  if (def.kind === "enum") return def.values.join(" | ");
  return def.fields.map((f) => `${f.name}${f.optional ? "?" : ""}: ${f.type}`).join(", ");
}

export class NodeProjectedShapeObserver {
  observe(
    admittedFiles: readonly { readonly path: string; readonly content: string }[],
    plan: ProjectionPlan
  ): ShapeEvidence {
    const handWritten = loadAll(admittedFiles);
    const generated = loadAll(plan.files.map((f) => ({ path: f.relativePath, content: f.content })));
    const allNames = new Set([...handWritten.keys(), ...generated.keys()]);

    let matchCount = 0;
    const results: ShapeMatchResult[] = [];
    for (const typeName of [...allNames].sort()) {
      const hw = handWritten.get(typeName);
      const gen = generated.get(typeName);

      if (!hw) {
        results.push({ typeName, status: "GENERATED_ONLY" });
        continue;
      }
      if (!gen) {
        results.push({ typeName, status: "HAND_WRITTEN_ONLY" });
        continue;
      }
      if (describe(hw) === describe(gen)) {
        matchCount++;
        results.push({ typeName, status: "MATCH" });
      } else {
        results.push({
          typeName,
          status: "MISMATCH",
          detail: `hand-written: ${describe(hw)} | generated: ${describe(gen)}`
        });
      }
    }

    return { results, matchCount, totalCount: results.length };
  }
}
