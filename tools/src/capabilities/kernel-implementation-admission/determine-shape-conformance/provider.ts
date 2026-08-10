import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type { ShapeConformanceEvidence, ShapeConformanceInput } from "./model.js";
function scopedErrors(input: ShapeConformanceInput): readonly { readonly instancePath: string; readonly message: string }[] { return (input.manifestValidation?.value.errors ?? []).filter((error) => error.instancePath === "/semanticObjects" || error.instancePath.startsWith("/semanticObjects/")); }
function declaredObjectIds(manifest: Record<string, unknown>): ReadonlySet<string> { const objects = Array.isArray(manifest["semanticObjects"]) ? manifest["semanticObjects"] as readonly unknown[] : []; return new Set(objects.flatMap((entry) => entry && typeof entry === "object" && typeof (entry as Record<string, unknown>)["objectId"] === "string" ? [(entry as Record<string, unknown>)["objectId"] as string] : [])); }
export class ShapeConformanceProvider implements ResponsibilityProvider<ShapeConformanceInput, ShapeConformanceEvidence> {
  readonly responsibilityId = "compare-declared-embodiments-with-required-semantic-objects";
  async execute(input: ShapeConformanceInput): Promise<ShapeConformanceEvidence> {
    const canonical = input.canonicalObjectIds.value;
    if (!input.manifest) return { language: input.language, manifestPath: input.manifestPath, manifestFound: false, manifestValid: false, errors: [`conformance manifest not found at ${input.manifestPath}`], objects: canonical.map((objectId) => ({ objectId, status: "MISSING" })), conforming: false };
    const errors = scopedErrors(input); const declared = declaredObjectIds(input.manifest.value); const objects = canonical.map((objectId) => ({ objectId, status: declared.has(objectId) ? "PASS" as const : "MISSING" as const })); const manifestValid = errors.length === 0;
    return { language: input.language, manifestPath: input.manifestPath, manifestFound: true, manifestValid, errors: manifestValid ? [] : errors.map((error) => `${error.instancePath} ${error.message}`), objects, conforming: manifestValid && objects.every((entry) => entry.status === "PASS") };
  }
}
