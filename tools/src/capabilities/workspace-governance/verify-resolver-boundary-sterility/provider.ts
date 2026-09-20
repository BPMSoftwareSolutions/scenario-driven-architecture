import { evaluateMechanicalSterility } from "../../../consumer-projection/proof/mechanical-sterility-evaluator.js";
import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type {
  ResolverBoundaryExecutableFile,
  ResolverBoundaryStatementGround,
  ResolverBoundarySterilityEvidence,
  ResolverBoundarySterilityFinding,
  ResolverBoundarySterilityInput,
  ResolverBoundaryVocabularyTerm
} from "./model.js";

const WORD_CHARACTER = /[A-Za-z0-9_]/;

// A literal is statement-shaped when, after whitespace canonicalization, it
// begins at a SQL statement head. The extraction is deliberately literal-only:
// comments and regular expressions are not statement text, and statement text
// always lives inside a quoted literal in every resolver home.
const STATEMENT_SHAPE =
  /^(?:SELECT\s+\S|INSERT\s+INTO\b|UPDATE\s+[A-Za-z_@[]|DELETE\s+FROM\b|MERGE\s+\S|EXEC(?:UTE)?\s+(?:@|\(|N?'|\[|[A-Za-z_]\w*\.|AS\b)|DECLARE\s+@|BEGIN\s+TRAN(?:SACTION)?\b|COMMIT\s+TRAN(?:SACTION)?\b|ROLLBACK\s+TRAN(?:SACTION)?\b|DISABLE\s+TRIGGER\b|ENABLE\s+TRIGGER\b|CREATE\s+(?:TABLE|TRIGGER|PROCEDURE|VIEW|FUNCTION|INDEX)\b|DROP\s+(?:TABLE|TRIGGER|PROCEDURE|VIEW|FUNCTION|INDEX)\b|ALTER\s+(?:TABLE|TRIGGER|PROCEDURE|VIEW)\b|SET\s+(?:NOCOUNT|XACT_ABORT|ARITHABORT|ANSI_NULLS|ANSI_WARNINGS|ANSI_PADDING|QUOTED_IDENTIFIER)\b)/i;

// A statement fragment concatenated or interpolated with a runtime value may be
// only a head (`'SELECT ' + table`), so construction is recognized at the head
// alone. A bare label like `"select"` is not constructed and stays out.
const STATEMENT_HEAD =
  /^(?:SELECT\b|INSERT\s+INTO\b|UPDATE\s+[A-Za-z_@[]|DELETE\s+FROM\b|MERGE\b|EXEC(?:UTE)?\s+(?:@|\(|N?'|\[|[A-Za-z_]\w*\.|AS\b)|DECLARE\s+@|BEGIN\s+TRAN(?:SACTION)?\b|COMMIT\s+TRAN(?:SACTION)?\b|ROLLBACK\s+TRAN(?:SACTION)?\b|DISABLE\s+TRIGGER\b|ENABLE\s+TRIGGER\b|CREATE\s+(?:TABLE|TRIGGER|PROCEDURE|VIEW|FUNCTION|INDEX)\b|DROP\s+(?:TABLE|TRIGGER|PROCEDURE|VIEW|FUNCTION|INDEX)\b|ALTER\s+(?:TABLE|TRIGGER|PROCEDURE|VIEW)\b|SET\s+(?:NOCOUNT|XACT_ABORT|ARITHABORT|ANSI_NULLS|ANSI_WARNINGS|ANSI_PADDING|QUOTED_IDENTIFIER)\b)/i;

interface StringLiteral {
  readonly text: string;
  readonly line: number;
  readonly start: number;
  readonly end: number;
  readonly interpolated: boolean;
}

interface StatementOccurrence {
  readonly line: number;
  readonly statement: string;
  readonly constructed: boolean;
  readonly claimed: boolean;
}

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

function canonical(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

// Minimal polyglot string-literal scanner. It recognizes single/double/backtick
// literals, C# verbatim (@"…") and interpolated ($"…") forms, C#/Python/Java
// triple-quoted strings, and Python f/r/b prefixes. Comments are skipped so a
// documented statement is not an executed one.
function stringLiterals(content: string, filePath: string): readonly StringLiteral[] {
  const literals: StringLiteral[] = [];
  const python = filePath.endsWith(".py");
  const length = content.length;
  let index = 0;
  let line = 1;
  while (index < length) {
    const character = content[index] ?? "";
    if (character === "\n") { line += 1; index += 1; continue; }
    if (character === "/" && content[index + 1] === "/") {
      while (index < length && content[index] !== "\n") index += 1;
      continue;
    }
    if (character === "/" && content[index + 1] === "*") {
      index += 2;
      while (index < length && !(content[index] === "*" && content[index + 1] === "/")) {
        if (content[index] === "\n") line += 1;
        index += 1;
      }
      index += 2;
      continue;
    }
    if (python && character === "#") {
      while (index < length && content[index] !== "\n") index += 1;
      continue;
    }
    let quoteIndex = -1;
    let verbatim = false;
    let interpolated = false;
    if (character === "@" && content[index + 1] === "\"") { verbatim = true; quoteIndex = index + 1; }
    else if (character === "$" && content[index + 1] === "\"") { interpolated = true; quoteIndex = index + 1; }
    else if (character === "$" && content[index + 1] === "@" && content[index + 2] === "\"") { interpolated = true; verbatim = true; quoteIndex = index + 2; }
    else if (character === "@" && content[index + 1] === "$" && content[index + 2] === "\"") { interpolated = true; verbatim = true; quoteIndex = index + 2; }
    else if (python && "fFrRbB".includes(character) && (content[index + 1] === "\"" || content[index + 1] === "'")) {
      interpolated = character === "f" || character === "F";
      quoteIndex = index + 1;
    } else if (character === "\"" || character === "'" || character === "`") {
      quoteIndex = index;
    }
    if (quoteIndex < 0) { index += 1; continue; }
    const quote = content[quoteIndex] ?? "";
    const startLine = line;
    const start = index;
    if (content.startsWith(quote.repeat(3), quoteIndex)) {
      const close = quote.repeat(3);
      let cursor = quoteIndex + 3;
      let text = "";
      while (cursor < length && !content.startsWith(close, cursor)) {
        if (!verbatim && content[cursor] === "\\") { text += content[cursor + 1] ?? ""; cursor += 2; continue; }
        if (content[cursor] === "\n") line += 1;
        text += content[cursor] ?? "";
        cursor += 1;
      }
      const end = Math.min(cursor + 3, length);
      literals.push({ text, line: startLine, start, end, interpolated });
      index = end;
      continue;
    }
    let cursor = quoteIndex + 1;
    let text = "";
    let closed = false;
    while (cursor < length) {
      const current = content[cursor] ?? "";
      if (!verbatim && quote !== "`" && current === "\\") { text += content[cursor + 1] ?? ""; cursor += 2; continue; }
      if (verbatim && current === quote && content[cursor + 1] === quote) { text += quote; cursor += 2; continue; }
      if (current === quote) { closed = true; break; }
      if (current === "\n" && quote !== "`" && !verbatim) break;
      if (current === "\n") line += 1;
      text += current;
      cursor += 1;
    }
    if (closed) literals.push({ text, line: startLine, start, end: cursor + 1, interpolated });
    index = closed ? cursor + 1 : cursor;
  }
  return literals;
}

function statementOccurrences(
  file: ResolverBoundaryExecutableFile,
  grounds: readonly ResolverBoundaryStatementGround[]
): readonly StatementOccurrence[] {
  const occurrences: StatementOccurrence[] = [];
  for (const literal of stringLiterals(file.content, file.path)) {
    const statement = canonical(literal.text);
    const before = file.content.slice(Math.max(0, literal.start - 2), literal.start);
    const after = file.content.slice(literal.end, literal.end + 2);
    const constructed = literal.interpolated || statement.includes("${") ||
      /\+\s*$/.test(before) || /^\s*\+/.test(after);
    if (!STATEMENT_SHAPE.test(statement) && !(constructed && STATEMENT_HEAD.test(statement))) continue;
    const claimed = grounds.some((ground) =>
      ground.site === file.path &&
      ground.match.some((fragment) => statement.includes(canonical(fragment))));
    occurrences.push({ line: literal.line, statement: statement.slice(0, 160), constructed, claimed });
  }
  return occurrences;
}

export class ResolverBoundarySterilityProvider
implements ResponsibilityProvider<ResolverBoundarySterilityInput, ResolverBoundarySterilityEvidence> {
  readonly responsibilityId = "evaluate-declared-resolver-boundary-sterility";

  async execute(input: ResolverBoundarySterilityInput): Promise<ResolverBoundarySterilityEvidence> {
    const findings: ResolverBoundarySterilityFinding[] = [];
    const boundaryPaths = input.boundaries.map((boundary) => boundary.boundaryPath);
    const resolverBodies = input.executables.filter((file) => file.origin === "RESOLVER_BODY");
    const projectedExecutables = input.executables.filter((file) => file.origin === "PROJECTED");

    if (input.statements.length > input.statementBaseline) {
      findings.push({
        rule: "K031",
        file: "governance/statement-authority.policy.v1.json",
        line: 1,
        disposition: "STATEMENT_AUTHORITY_BASELINE_EXPANDED",
        count: input.statements.length - input.statementBaseline,
        detail: `STATEMENT_AUTHORITY_BASELINE_EXPANDED: ${input.statements.length} enumerated ground statement(s) exceed the shrink-only baseline of ${input.statementBaseline}`
      });
    }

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
      for (const occurrence of statementOccurrences(file, input.statements)) {
        if (occurrence.claimed) continue;
        findings.push({
          rule: "K031",
          file: file.path,
          line: occurrence.line,
          disposition: "UNENUMERATED_RESOLVER_STATEMENT",
          statement: occurrence.statement,
          detail: `UNENUMERATED_RESOLVER_STATEMENT: resolver statement "${occurrence.statement}" is not enumerated in governance/statement-authority.policy.v1.json for ${file.path}${occurrence.constructed ? " (statement text is constructed, not a fixed literal)" : ""}`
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
      groundStatements: input.statements.length,
      statementBaseline: input.statementBaseline,
      findings,
      conforming: findings.length === 0
    };
  }
}
