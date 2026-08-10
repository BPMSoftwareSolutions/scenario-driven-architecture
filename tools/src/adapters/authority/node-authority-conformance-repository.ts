import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import type { SourceFact } from "../../model/semantic-model.js";
import type { ClockPort } from "../../ports/infrastructure-ports.js";
import type {
  AuthorityAssertion,
  AuthorityConformanceInput,
  AuthoritySourceInspection
} from "../../capabilities/kernel-implementation-admission/determine-authority-conformance/model.js";

interface ValidationResult {
  readonly errors: readonly { readonly instancePath: string }[];
}

interface ValidationModule {
  validate(instance: unknown, schemaFile: string): ValidationResult;
  errorsWithinScope(errors: readonly { readonly instancePath: string }[], scope: readonly string[]): readonly unknown[];
}

interface SourceInspectionModule {
  inspectAuthoritySource(language: string, manifest: Record<string, unknown>): AuthoritySourceInspection;
}

function digest(content: string): string {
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
  const encoded = JSON.stringify(canonical(value));
  return Object.freeze({ sourceRef, digest: digest(encoded), observedAt, value });
}

function jsonFact<T>(filePath: string, observedAt: string): SourceFact<T> {
  const encoded = fs.readFileSync(filePath, "utf8");
  return Object.freeze({
    sourceRef: filePath,
    digest: digest(encoded),
    observedAt,
    value: JSON.parse(encoded) as T
  });
}

export class NodeAuthorityConformanceRepository {
  constructor(
    private readonly repositoryRoot: string,
    private readonly clock: ClockPort
  ) {}

  load(language: string): AuthorityConformanceInput {
    const observedAt = this.clock.now();
    const bindingDirectory = path.join(this.repositoryRoot, "languages", language, "binding");
    if (!fs.existsSync(bindingDirectory)) throw new Error(`No language binding directory for '${language}'.`);
    const bindingFiles = fs.readdirSync(bindingDirectory).filter((file) => file.endsWith(".binding.json"));
    if (bindingFiles.length !== 1 || !bindingFiles[0]) {
      throw new Error(`Expected exactly one language binding for '${language}', found ${bindingFiles.length}.`);
    }
    const binding = JSON.parse(fs.readFileSync(path.join(bindingDirectory, bindingFiles[0]), "utf8")) as {
      readonly implementationId?: unknown;
    };
    if (typeof binding.implementationId !== "string") {
      throw new Error(`Language binding for '${language}' has no implementationId.`);
    }

    const manifestPath = path.join(
      this.repositoryRoot,
      "languages",
      language,
      "conformance",
      `${binding.implementationId}.conformance.json`
    );
    const authorityPath = path.join(
      this.repositoryRoot,
      "kernel",
      "contracts",
      "execution",
      "scenario-kernel-data-authority.json"
    );
    const canonicalAuthority = jsonFact<{ readonly assertions: readonly AuthorityAssertion[] }>(authorityPath, observedAt);
    if (!fs.existsSync(manifestPath)) {
      return {
        language,
        manifestPath,
        manifest: null,
        manifestValidation: null,
        canonicalAuthority,
        sourceInspection: null
      };
    }

    const manifest = jsonFact<Record<string, unknown>>(manifestPath, observedAt);
    const require = createRequire(import.meta.url);
    const validation = require(path.join(
      this.repositoryRoot,
      "tools",
      "conformance",
      "validates-schema-instance.js"
    )) as ValidationModule;
    const validationResult = validation.validate(
      manifest.value,
      "scenario-kernel-implementation-conformance.schema.json"
    );
    const manifestValid = validation.errorsWithinScope(validationResult.errors, ["/dataAuthority"]).length === 0;
    const sourceInspector = require(path.join(
      this.repositoryRoot,
      "tools",
      "conformance",
      "inspects-authority-source.js"
    )) as SourceInspectionModule;
    const sourceInspection = sourceInspector.inspectAuthoritySource(language, manifest.value);

    return {
      language,
      manifestPath,
      manifest,
      manifestValidation: derivedFact(`${manifestPath}#/dataAuthority-validation`, { valid: manifestValid }, observedAt),
      canonicalAuthority,
      sourceInspection: derivedFact(`${manifestPath}#/source-inspection`, sourceInspection, observedAt)
    };
  }
}
