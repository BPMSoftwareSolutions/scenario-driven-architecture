import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ClockPort } from "../../ports/infrastructure-ports.js";
import type { SourceFact } from "../../model/semantic-model.js";
import { AjvSchemaAdmission } from "../contracts/ajv-schema-admission.cjs";
import type { SchemaAdmissionResult } from "../../ports/conformance/schema-admission.js";
import type {
  GovernedDocumentFact,
  GovernedPlacementInput
} from "../../capabilities/workspace-governance/verify-governed-placement/model.js";
import type { LanguageDeclarationInput } from "../../capabilities/workspace-governance/admit-language-declaration/model.js";
import type {
  ResolverBoundaryDeclaration,
  ResolverBoundaryExecutableFile,
  ResolverBoundarySterilityInput,
  ResolverBoundaryVocabularyTerm,
  ResolverClassCBaseline,
  ResolverClassCBoundary
} from "../../capabilities/workspace-governance/verify-resolver-boundary-sterility/model.js";
import { languageEcosystemRoot } from "./language-ecosystem-root.js";

const EXECUTABLE_EXTENSIONS = /\.(?:js|mjs|cjs|ts|tsx|cs|py|java|swift|kt|cpp|go)$/;
const PROJECTED_EXECUTABLE_ROOTS = [
  "capabilities/sda-tooling/projected-tools",
  "examples/generic-capability/projected"
] as const;

function toPosix(value: string): string {
  return value.split(path.sep).join("/");
}

function globPattern(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`);
}

function isConformanceHarness(filePath: string, patterns: readonly string[]): boolean {
  const base = path.basename(filePath);
  return patterns.some((pattern) => globPattern(pattern).test(base));
}

function executableFiles(directory: string, patterns: readonly string[]): readonly string[] {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const resolved = path.join(directory, entry.name);
    if (entry.isDirectory()) return executableFiles(resolved, patterns);
    return EXECUTABLE_EXTENSIONS.test(entry.name) && !isConformanceHarness(resolved, patterns) ? [resolved] : [];
  }).sort();
}

function projectionProvenance(root: string, filePath: string): string {
  let directory = path.dirname(filePath);
  while (directory.startsWith(root)) {
    for (const name of ["projection-manifest.json", "projection-conformance.json"]) {
      const candidate = path.join(directory, name);
      if (fs.existsSync(candidate)) return candidate;
    }
    const parent = path.dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  return root;
}

function sha256(content: string): string {
  return `sha256:${createHash("sha256").update(content).digest("hex")}`;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map((key) => [key, canonical(record[key])]));
  }
  return value;
}

function derivedFact<T>(sourceRef: string, value: T, observedAt: string): SourceFact<T> {
  return Object.freeze({ sourceRef, digest: sha256(JSON.stringify(canonical(value))), observedAt, value });
}

function jsonFact(filePath: string, observedAt: string): SourceFact<Record<string, unknown>> {
  const encoded = fs.readFileSync(filePath, "utf8");
  return Object.freeze({
    sourceRef: filePath,
    digest: sha256(encoded),
    observedAt,
    value: JSON.parse(encoded) as Record<string, unknown>
  });
}

function jsonFiles(directory: string): readonly string[] {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const resolved = path.join(directory, entry.name);
    return entry.isDirectory() ? jsonFiles(resolved) : entry.name.endsWith(".json") ? [resolved] : [];
  }).sort();
}

function kernelImplementationConformanceFiles(directory: string): readonly string[] {
  return jsonFiles(directory).filter((file) => path.basename(file).endsWith(".conformance.json"));
}

export class NodeWorkspaceGovernanceRepository {
  private readonly schemas: AjvSchemaAdmission;

  constructor(
    private readonly repositoryRoot: string,
    private readonly clock: ClockPort
  ) {
    this.schemas = new AjvSchemaAdmission(path.join(repositoryRoot, "kernel", "schemas"));
  }

  loadGovernedPlacement(): GovernedPlacementInput {
    const observedAt = this.clock.now();
    const conformanceRoot = path.join(this.repositoryRoot, "conformance");
    const corpusExecutionDirectory = path.join(conformanceRoot, "corpus", "execution");
    const expectationsExecutionDirectory = path.join(conformanceRoot, "expectations", "execution");
    const validatedDocuments = (directory: string, schema: string): readonly GovernedDocumentFact[] =>
      jsonFiles(directory).map((file) => {
        const fact = jsonFact(file, observedAt);
        const validation = this.schemas.validate(fact.value, schema);
        return { fact, validation: derivedFact(`${file}#/validation`, validation, observedAt) };
      });
    const plainDocuments = (files: readonly string[]): readonly GovernedDocumentFact[] =>
      files.map((file) => ({ fact: jsonFact(file, observedAt) }));

    const languagesRoot = path.join(this.repositoryRoot, "languages");
    const languageClaims = fs.existsSync(languagesRoot)
      ? fs.readdirSync(languagesRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .flatMap((entry) => kernelImplementationConformanceFiles(
          path.join(languagesRoot, entry.name, "conformance")
        ))
        .sort()
      : [];

    return {
      corpusExecutionDirectory,
      expectationsExecutionDirectory,
      fixtures: validatedDocuments(corpusExecutionDirectory, "scenario-execution-vector-fixture.schema.json"),
      expectations: validatedDocuments(expectationsExecutionDirectory, "scenario-execution-vector-expectation.schema.json"),
      languageConformanceClaims: plainDocuments(languageClaims),
      sharedConformanceDocuments: plainDocuments(jsonFiles(conformanceRoot))
    };
  }

  loadResolverBoundarySterility(): ResolverBoundarySterilityInput {
    const policyPath = path.join(
      this.repositoryRoot, "governance", "resolver-boundary-vocabulary.policy.v1.json"
    );
    const policy = JSON.parse(fs.readFileSync(policyPath, "utf8")) as {
      readonly conformanceHarnessPatterns?: readonly string[];
      readonly categories?: readonly { readonly categoryId: string; readonly terms: readonly string[] }[];
    };
    const conformanceHarnessPatterns = policy.conformanceHarnessPatterns ?? [];
    const vocabulary: ResolverBoundaryVocabularyTerm[] = (policy.categories ?? []).flatMap((category) =>
      category.terms.map((term) => ({ categoryId: category.categoryId, term })));

    const statementPolicyPath = path.join(
      this.repositoryRoot, "governance", "statement-authority.policy.v1.json"
    );
    const statementPolicy = JSON.parse(fs.readFileSync(statementPolicyPath, "utf8")) as {
      readonly baseline?: { readonly groundStatements?: number };
      readonly statements?: readonly {
        readonly statementId: string;
        readonly site: string;
        readonly purpose: string;
        readonly realization: string;
        readonly match: readonly string[];
        readonly justification: string;
      }[];
    };
    const statements = (statementPolicy.statements ?? []).map((statement) => ({
      statementId: statement.statementId,
      site: statement.site,
      purpose: statement.purpose,
      realization: statement.realization,
      match: statement.match,
      justification: statement.justification
    }));
    const statementBaseline = statementPolicy.baseline?.groundStatements ?? statements.length;

    const classCPolicyPath = path.join(
      this.repositoryRoot, "governance", "resolver-class-c-baseline.policy.v1.json"
    );
    const classCPolicy = JSON.parse(fs.readFileSync(classCPolicyPath, "utf8")) as {
      readonly baseline?: { readonly files?: number; readonly lines?: number };
      readonly ceiling?: { readonly files?: number; readonly lines?: number };
      readonly amendments?: readonly {
        readonly recordedAt: string;
        readonly reason: string;
        readonly successor: string;
        readonly revisitTrigger: string;
      }[];
      readonly boundaries?: readonly {
        readonly language: string;
        readonly manifestRef: string;
        readonly boundaryPath: string;
        readonly role: "CLASS_C_HOME" | "INTERPRETER";
        readonly primitiveSurface?: readonly string[];
        readonly entries?: readonly {
          readonly file: string;
          readonly lines: number;
          readonly classification: string;
          readonly successor: string;
          readonly disposition: string;
          readonly revisitTrigger: string;
        }[];
      }[];
    };
    const classCBoundaries: ResolverClassCBoundary[] = (classCPolicy.boundaries ?? []).map((boundary) => ({
      language: boundary.language,
      manifestRef: boundary.manifestRef,
      boundaryPath: boundary.boundaryPath,
      role: boundary.role,
      primitiveSurface: boundary.primitiveSurface ?? [],
      entries: boundary.entries ?? []
    }));
    const classCBaseline: ResolverClassCBaseline = {
      recordedFiles: classCPolicy.baseline?.files ?? 0,
      recordedLines: classCPolicy.baseline?.lines ?? 0,
      ceilingFiles: classCPolicy.ceiling?.files ?? 0,
      ceilingLines: classCPolicy.ceiling?.lines ?? 0,
      amendments: (classCPolicy.amendments ?? []).map((amendment) => ({
        recordedAt: amendment.recordedAt,
        reason: amendment.reason,
        successor: amendment.successor,
        revisitTrigger: amendment.revisitTrigger
      }))
    };

    const languagesRoot = path.join(this.repositoryRoot, "languages");
    const boundaries: ResolverBoundaryDeclaration[] = [];
    const declaredBoundaries: { readonly declaration: ResolverBoundaryDeclaration; readonly absolute: string }[] = [];
    for (const entry of fs.existsSync(languagesRoot)
      ? fs.readdirSync(languagesRoot, { withFileTypes: true }).filter((candidate) => candidate.isDirectory()).sort(
        (left, right) => left.name.localeCompare(right.name)
      )
      : []) {
      const bindingDirectory = path.join(languagesRoot, entry.name, "binding");
      if (!fs.existsSync(bindingDirectory)) continue;
      for (const bindingFile of fs.readdirSync(bindingDirectory).filter((name) => name.endsWith(".binding.json")).sort()) {
        const bindingPath = path.join(bindingDirectory, bindingFile);
        const binding = JSON.parse(fs.readFileSync(bindingPath, "utf8")) as {
          readonly projectReferences?: { readonly kernel?: string };
        };
        const kernelRef = binding.projectReferences?.kernel;
        if (typeof kernelRef !== "string" || kernelRef.length === 0) continue;
        const boundaryDirectory = path.join(languagesRoot, entry.name, kernelRef);
        declaredBoundaries.push({
          declaration: {
            language: entry.name,
            manifestRef: toPosix(path.relative(this.repositoryRoot, bindingPath)),
            boundaryPath: toPosix(path.relative(this.repositoryRoot, boundaryDirectory))
          },
          absolute: boundaryDirectory
        });
      }
    }
    for (const native of this.nativeMechanicProviderBodies()) declaredBoundaries.push(native);

    const executables: ResolverBoundaryExecutableFile[] = [];
    const seen = new Set<string>();
    for (const { declaration, absolute } of declaredBoundaries) {
      boundaries.push(declaration);
      const isDirectory = fs.existsSync(absolute) && fs.statSync(absolute).isDirectory();
      const files = isDirectory
        ? executableFiles(absolute, conformanceHarnessPatterns)
        : executableFiles(path.dirname(absolute), conformanceHarnessPatterns).filter((file) => file === absolute);
      for (const file of files) {
        const relative = toPosix(path.relative(this.repositoryRoot, file));
        if (seen.has(relative)) continue;
        seen.add(relative);
        executables.push({ path: relative, content: fs.readFileSync(file, "utf8"), origin: "RESOLVER_BODY" });
      }
    }

    for (const projectedRoot of PROJECTED_EXECUTABLE_ROOTS) {
      const root = path.join(this.repositoryRoot, projectedRoot);
      for (const file of executableFiles(root, [])) {
        executables.push({
          path: toPosix(path.relative(this.repositoryRoot, file)),
          content: fs.readFileSync(file, "utf8"),
          origin: "PROJECTED",
          provenanceRef: toPosix(path.relative(this.repositoryRoot, projectionProvenance(root, file)))
        });
      }
    }

    return { boundaries, executables, vocabulary, statements, statementBaseline, classCBoundaries, classCBaseline, conformanceHarnessPatterns };
  }

  private nativeMechanicProviderBodies(): {
    readonly declaration: ResolverBoundaryDeclaration;
    readonly absolute: string;
  }[] {
    const authorityRoot = path.join(this.repositoryRoot, "kernel", "semantic-authority", "consumer");
    if (!fs.existsSync(authorityRoot)) return [];
    const boundaries: { declaration: ResolverBoundaryDeclaration; absolute: string }[] = [];
    for (const name of fs.readdirSync(authorityRoot).filter((file) => file.endsWith("-mechanic-registry.authority.v1.json")).sort()) {
      const authorityPath = path.join(authorityRoot, name);
      const authority = JSON.parse(fs.readFileSync(authorityPath, "utf8")) as Record<string, unknown>;
      const providerModuleRoot = authority["providerModuleRoot"];
      if (typeof providerModuleRoot !== "string") continue;
      const language = typeof authority["language"] === "string" ? authority["language"] : name.split("-")[0] ?? name;
      const manifestRef = toPosix(path.relative(this.repositoryRoot, authorityPath));
      const modules: string[] = [];
      const collect = (value: unknown): void => {
        if (Array.isArray(value)) {
          for (const item of value) collect(item);
          return;
        }
        if (!value || typeof value !== "object") return;
        for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
          if (key === "providerModule" && typeof item === "string") modules.push(item);
          else collect(item);
        }
      };
      collect(authority);
      for (const providerModule of [...new Set(modules)].sort()) {
        const absolute = path.join(this.repositoryRoot, providerModuleRoot, providerModule);
        if (!fs.existsSync(absolute) || !EXECUTABLE_EXTENSIONS.test(absolute)) continue;
        boundaries.push({
          declaration: {
            language,
            manifestRef,
            boundaryPath: toPosix(path.relative(this.repositoryRoot, absolute))
          },
          absolute
        });
      }
    }
    return boundaries;
  }

  loadLanguageDeclaration(language: string): LanguageDeclarationInput {
    const observedAt = this.clock.now();
    const ecosystemRoot = languageEcosystemRoot(this.repositoryRoot, language);
    const bindingDirectory = path.join(ecosystemRoot, "binding");
    if (!fs.existsSync(bindingDirectory)) throw new Error(`No language binding directory for '${language}'.`);
    const bindingFiles = fs.readdirSync(bindingDirectory).filter((file) => file.endsWith(".binding.json")).sort();
    if (bindingFiles.length !== 1 || !bindingFiles[0]) {
      throw new Error(`Expected exactly one language binding for '${language}', found ${bindingFiles.length}.`);
    }
    const binding = jsonFact(path.join(bindingDirectory, bindingFiles[0]), observedAt);
    const implementationId = binding.value["implementationId"];
    if (typeof implementationId !== "string") throw new Error(`Language binding for '${language}' has no implementationId.`);
    const manifestPath = path.join(
      ecosystemRoot, "conformance", `${implementationId}.conformance.json`
    );
    const bindingValidation = this.schemas.validate(binding.value, "language-binding.schema.json");
    if (!fs.existsSync(manifestPath)) {
      return {
        language,
        binding,
        bindingValidation: derivedFact(`${binding.sourceRef}#/validation`, bindingValidation, observedAt),
        manifestPath,
        manifest: null,
        manifestValidation: null
      };
    }
    const manifest = jsonFact(manifestPath, observedAt);
    const manifestValidation: SchemaAdmissionResult = this.schemas.validate(
      manifest.value,
      "scenario-kernel-implementation-conformance.schema.json"
    );
    return {
      language,
      binding,
      bindingValidation: derivedFact(`${binding.sourceRef}#/validation`, bindingValidation, observedAt),
      manifestPath,
      manifest,
      manifestValidation: derivedFact(`${manifestPath}#/validation`, manifestValidation, observedAt)
    };
  }
}
