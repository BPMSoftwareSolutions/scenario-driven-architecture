import { evaluateMechanicalSterility } from "../../../consumer-projection/proof/mechanical-sterility-evaluator.js";
import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type {
  ResolverBoundaryExecutableFile,
  ResolverBoundarySterilityEvidence,
  ResolverBoundarySterilityFinding,
  ResolverBoundarySterilityInput,
  ResolverBoundaryVocabularyTerm
} from "./model.js";

const WORD_CHARACTER = /[A-Za-z0-9_]/;

function isWordTerm(term: string): boolean {
  return WORD_CHARACTER.test(term[0] ?? "") && WORD_CHARACTER.test(term[term.length - 1] ?? "");
}

function lineOf(content: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset && index < content.length; index += 1) {
    if (content[index] === "\n") line += 1;
  }
  return line;
}

function matches(content: string, term: string): readonly number[] {
  const offsets: number[] = [];
  let from = 0;
  while (from <= content.length) {
    const found = content.indexOf(term, from);
    if (found === -1) break;
    const before = found === 0 ? "" : content[found - 1] ?? "";
    const after = content[found + term.length] ?? "";
    const bounded = !isWordTerm(term) ||
      (!WORD_CHARACTER.test(before) && !WORD_CHARACTER.test(after));
    if (bounded) offsets.push(found);
    from = found + term.length;
  }
  return offsets;
}

function insideBoundary(path: string, boundaries: readonly string[]): boolean {
  return boundaries.some((boundary) => path === boundary || path.startsWith(`${boundary}/`));
}

function projectProvenance(file: ResolverBoundaryExecutableFile): string {
  return file.provenanceRef ?? "PROJECTED";
}

export class ResolverBoundarySterilityProvider
implements ResponsibilityProvider<ResolverBoundarySterilityInput, ResolverBoundarySterilityEvidence> {
  readonly responsibilityId = "evaluate-declared-resolver-boundary-sterility";

  async execute(input: ResolverBoundarySterilityInput): Promise<ResolverBoundarySterilityEvidence> {
    const findings: ResolverBoundarySterilityFinding[] = [];
    const boundaryPaths = input.boundaries.map((boundary) => boundary.boundaryPath);
    const resolverBodies = input.executables.filter((file) => file.origin === "RESOLVER_BODY");
    const projectedExecutables = input.executables.filter((file) => file.origin === "PROJECTED");

    for (const file of resolverBodies) {
      if (!insideBoundary(file.path, boundaryPaths)) {
        findings.push({
          rule: "K029",
          file: file.path,
          line: 1,
          detail: "RESOLVER_BOUNDARY_DECLARATION_MISMATCH: a file declared as a resolver body does not reside inside any declared resolver boundary"
        });
        continue;
      }
      for (const vocabulary of input.vocabulary) {
        const offsets = matches(file.content, vocabulary.term);
        if (offsets.length === 0) continue;
        findings.push({
          rule: "K030",
          file: file.path,
          line: lineOf(file.content, offsets[0] ?? 0),
          term: vocabulary.term,
          categoryId: vocabulary.categoryId,
          count: offsets.length,
          detail: `RESOLVER_BOUNDARY_DOMAIN_VOCABULARY: resolver body names ${vocabulary.categoryId} term "${vocabulary.term}" ${offsets.length} time(s)`
        });
      }
    }

    for (const file of projectedExecutables) {
      const sterility = evaluateMechanicalSterility([{
        relativePath: file.path,
        content: file.content,
        digest: "resolver-boundary-sterility",
        sourcePointers: [projectProvenance(file)],
        target: "shared"
      }]);
      for (const violation of sterility.violations) {
        findings.push({
          rule: "K029",
          file: file.path,
          line: 1,
          mechanic: violation.mechanic,
          count: violation.count,
          detail: `NON_RESOLVER_HAND_AUTHORED_MECHANIC: non-resolver executable carries ${violation.count} ${violation.mechanic} mechanic(s) while claiming projection provenance ${projectProvenance(file)}`
        });
      }
    }

    return {
      evidenceType: "resolver-boundary-sterility-evidence.v1",
      scannedResolverBodies: resolverBodies.length,
      scannedProjectedExecutables: projectedExecutables.length,
      vocabularyTerms: input.vocabulary.length,
      findings,
      conforming: findings.length === 0
    };
  }
}
