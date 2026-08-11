import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { SourceFact } from "../../model/semantic-model.js";
import type { ClockPort } from "../../ports/infrastructure-ports.js";
import type { BindingFileFact, LanguageBindingDiscoveryInput } from "../../capabilities/workspace-governance/discover-language-bindings/model.js";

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

export class NodeLanguageBindingRepository {
  constructor(
    private readonly repositoryRoot: string,
    private readonly clock: ClockPort
  ) {}

  load(): LanguageBindingDiscoveryInput {
    const observedAt = this.clock.now();
    const languagesDirectory = path.join(this.repositoryRoot, "languages");
    if (!fs.existsSync(languagesDirectory)) {
      return {
        languagesDirectory,
        languageDirectories: derivedFact(`${languagesDirectory}#/directories`, [], observedAt),
        bindingFiles: []
      };
    }

    const languageNames = fs
      .readdirSync(languagesDirectory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();

    const bindingFiles: BindingFileFact[] = [];
    for (const language of languageNames) {
      const bindingDirectory = path.join(languagesDirectory, language, "binding");
      if (!fs.existsSync(bindingDirectory)) continue;
      const files = fs
        .readdirSync(bindingDirectory)
        .filter((file) => file.endsWith(".binding.json"))
        .sort();
      for (const file of files) {
        const bindingPath = path.join(bindingDirectory, file);
        const fact = jsonFact<Record<string, unknown>>(bindingPath, observedAt);
        const declaredLanguage = fact.value["language"];
        bindingFiles.push({
          language: typeof declaredLanguage === "string" && declaredLanguage.length > 0 ? declaredLanguage : language,
          fact
        });
      }
    }

    return {
      languagesDirectory,
      languageDirectories: derivedFact(`${languagesDirectory}#/directories`, languageNames, observedAt),
      bindingFiles
    };
  }
}
