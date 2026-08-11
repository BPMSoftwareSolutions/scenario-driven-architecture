#!/usr/bin/env node
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const input = JSON.parse(fs.readFileSync(0, "utf8"));
const operation = process.argv[2];

function digest(content) {
  return `sha256:${createHash("sha256").update(content).digest("hex")}`;
}

function repositoryTextDigest(content) {
  return digest(content.replace(/\r\n?/g, "\n"));
}

function containedTargetPath(target, reference) {
  if (typeof reference !== "string" || path.isAbsolute(reference) || reference.split(/[\\/]/).includes("..")) {
    throw new Error("Projection authority reference must be a contained target-relative path.");
  }
  return path.join(process.cwd(), "languages", target, ...reference.split("/"));
}

function projectionAuthority(graph, profile) {
  if (graph.target !== profile.language) {
    throw new Error(`Projection graph target '${graph.target}' does not match profile language '${profile.language}'.`);
  }
  const reference = profile.executionMechanics?.providerAuthorityRef;
  const expectedDigest = profile.executionMechanics?.providerAuthorityDigest;
  const authorityPath = containedTargetPath(graph.target, reference);
  const encoded = fs.readFileSync(authorityPath, "utf8");
  const observedDigest = repositoryTextDigest(encoded);
  if (observedDigest !== expectedDigest) {
    throw new Error(`Projection authority digest mismatch: declared ${expectedDigest}, observed ${observedDigest}.`);
  }
  const authority = JSON.parse(encoded);
  if (authority.authorityType !== "target-projection-provider-authority.v1" || authority.target !== graph.target) {
    throw new Error(`Projection authority does not admit target '${graph.target}'.`);
  }
  return authority;
}

function identifier(value, profile) {
  const converted = String(value)
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
  const safe = converted || "value";
  const reserved = new Set(profile.reservedWords ?? []);
  return reserved.has(safe) || /^\d/.test(safe) ? `${safe}${profile.reservedWordSuffix ?? "_"}` : safe;
}

function constant(definition) {
  const value = definition.value;
  if (typeof value === "string") return `  static constexpr std::string_view ${definition.name} = ${JSON.stringify(value)};`;
  if (typeof value === "boolean") return `  static constexpr bool ${definition.name} = ${value ? "true" : "false"};`;
  if (Number.isInteger(value)) return `  static constexpr std::int64_t ${definition.name} = ${value};`;
  return `  static constexpr double ${definition.name} = ${value};`;
}

function renderDefinition(definition, profile) {
  const origin = definition.sourcePointer.replace(/#$/, "");
  if (definition.kind === "enum") {
    const values = definition.values.map((value) => identifier(value, profile)).join(", ");
    return `// Projected from kernel/schemas/${origin}.\nenum class ${definition.typeName} { ${values} };`;
  }
  const constants = definition.constants.map(constant);
  const fields = definition.fields.map((field) =>
    `  ${field.type} ${field.name}${field.defaultLiteral === undefined ? "" : ` = ${field.defaultLiteral}`};`
  );
  return `// Projected from kernel/schemas/${origin}.\nstruct ${definition.typeName} {\n${[...constants, ...fields].join("\n")}\n};`;
}

function structuralPlan({ graph, profile }) {
  const authority = projectionAuthority(graph, profile);
  const content = [
    authority.generatedFileNotice,
    "#pragma once",
    "",
    ...authority.structural.includeDirectives,
    "",
    `namespace ${profile.namespace} {`,
    "",
    graph.definitions.map((definition) => renderDefinition(definition, profile)).join("\n\n"),
    "",
    `}  // namespace ${profile.namespace}`,
    ""
  ].join("\n");
  const sourcePointers = [...new Set(graph.definitions.flatMap((definition) => [
    definition.sourcePointer,
    ...(definition.kind === "object" ? definition.fields.map((field) => field.sourcePointer) : []),
    ...(definition.kind === "object" ? definition.constants.map((item) => item.sourcePointer) : [])
  ]))];
  return {
    planType: "projection-plan.v1",
    target: graph.target,
    outputDirectory: profile.outputDirectory,
    files: [{
      relativePath: authority.structural.relativePath,
      content,
      digest: digest(content),
      sourcePointers
    }]
  };
}

function executionPlan({ graph, profile }) {
  const authority = projectionAuthority(graph, profile);
  const admitted = authority.execution.admittedSteps;
  if (graph.steps.length !== admitted.length || graph.steps.some((step, index) =>
    step.stepId !== admitted[index].stepId ||
    step.kind !== admitted[index].kind ||
    step.onFailureDisposition !== admitted[index].onFailureDisposition)) {
    throw new Error("Projection authority cannot embody an unadmitted execution semantic change.");
  }
  const sourcePointers = graph.steps.map((step) => step.sourcePointer);
  const files = authority.execution.files.map((file) => {
    const content = `${file.lines.join("\n")}\n`;
    return { relativePath: file.relativePath, content, digest: digest(content), sourcePointers };
  });
  return {
    planType: "projection-plan.v1",
    target: graph.target,
    outputDirectory: profile.executionMechanics.kernelOutputDirectory,
    files
  };
}

function namedShapes(files) {
  const found = new Map();
  for (const file of files) {
    const lines = file.content.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const match = lines[index].match(/^(?:enum class|struct)\s+(\w+)/);
      if (!match) continue;
      const block = [lines[index].trim()];
      while (!block.at(-1).includes("};") && index + 1 < lines.length) block.push(lines[++index].trim());
      found.set(match[1], block.join(" ").replace(/\s+/g, " "));
    }
  }
  return found;
}

function observeShape({ admittedFiles, plan }) {
  const admitted = namedShapes(admittedFiles);
  const projected = namedShapes(plan.files);
  const names = [...new Set([...admitted.keys(), ...projected.keys()])].sort();
  let matchCount = 0;
  const results = names.map((typeName) => {
    const expected = admitted.get(typeName);
    const actual = projected.get(typeName);
    if (!expected) return { typeName, status: "GENERATED_ONLY" };
    if (!actual) return { typeName, status: "HAND_WRITTEN_ONLY" };
    if (expected === actual) {
      matchCount += 1;
      return { typeName, status: "MATCH" };
    }
    return { typeName, status: "MISMATCH", detail: `admitted: ${expected} | projected: ${actual}` };
  });
  return { results, matchCount, totalCount: results.length };
}

let output;
if (operation === "render-structural") output = structuralPlan(input);
else if (operation === "render-execution") output = executionPlan(input);
else if (operation === "observe-shape") output = observeShape(input);
else throw new Error(`Unknown projection provider operation '${operation}'.`);

process.stdout.write(JSON.stringify(output));
