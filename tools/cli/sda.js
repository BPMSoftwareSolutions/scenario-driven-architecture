#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const REPO_ROOT = path.resolve(__dirname, "../..");

const RUNNER_PATH = path.join(
  REPO_ROOT,
  "artifacts",
  "tools",
  "dist",
  "interfaces",
  "authority-conformance",
  "run.js"
);

const LANGUAGE_BINDING_DISCOVERY_RUNNER_PATH = path.join(
  REPO_ROOT,
  "artifacts",
  "tools",
  "dist",
  "interfaces",
  "language-binding-discovery",
  "run.js"
);

const LANGUAGE_OBLIGATION_DETERMINATION_RUNNER_PATH = path.join(
  REPO_ROOT,
  "artifacts",
  "tools",
  "dist",
  "interfaces",
  "language-obligation-determination",
  "run.js"
);

const WORKSPACE_PLACEMENT_VERIFICATION_RUNNER_PATH = path.join(
  REPO_ROOT,
  "artifacts",
  "tools",
  "dist",
  "interfaces",
  "workspace-placement-verification",
  "run.js"
);

const LANGUAGE_DECLARATION_ADMISSION_RUNNER_PATH = path.join(
  REPO_ROOT,
  "artifacts",
  "tools",
  "dist",
  "interfaces",
  "language-declaration-admission",
  "run.js"
);

const STRUCTURAL_MODEL_PROJECTION_RUNNER_PATH = path.join(
  REPO_ROOT,
  "artifacts",
  "tools",
  "dist",
  "interfaces",
  "structural-model-projection",
  "run.js"
);
const EXECUTION_VECTOR_PROJECTION_RUNNER_PATH = path.join(
  REPO_ROOT, "artifacts", "tools", "dist", "interfaces", "execution-vector-projection", "run.js"
);
const STRUCTURAL_PROJECTION_OBSERVER_PATH = path.join(
  REPO_ROOT, "artifacts", "tools", "dist", "interfaces", "projection", "observe-structural.js"
);
const EXECUTION_PROJECTION_OBSERVER_PATH = path.join(
  REPO_ROOT, "artifacts", "tools", "dist", "interfaces", "projection", "observe-execution.js"
);
const PROJECTION_PROMOTION_PATH = path.join(
  REPO_ROOT, "artifacts", "tools", "dist", "interfaces", "projected-implementation-promotion", "promote-proven-projection.js"
);
const CONFORMANCE_OBSERVER_PATH = path.join(
  REPO_ROOT, "artifacts", "tools", "dist", "interfaces", "conformance", "observe.js"
);
const IMPLEMENTATION_ADMISSION_PATH = path.join(
  REPO_ROOT, "artifacts", "tools", "dist", "interfaces", "conformance", "admit.js"
);
const CONFORMANCE_REPORT_PATH = path.join(
  REPO_ROOT, "artifacts", "tools", "dist", "interfaces", "conformance", "report.js"
);
const CONSUMER_PROJECTION_PATH = path.join(
  REPO_ROOT, "artifacts", "tools", "dist", "interfaces", "consumer-projection", "project.js"
);
const CONSUMER_PLATFORM_OBSERVER_PATH = path.join(
  REPO_ROOT, "artifacts", "tools", "dist", "interfaces", "consumer-projection", "observe-platform.js"
);

function registeredTargetIds() {
  const languagesRoot = path.join(REPO_ROOT, "languages");
  return fs.readdirSync(languagesRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(languagesRoot, entry.name, "projection", "language-target-registration.json"))
    .filter((registrationPath) => fs.existsSync(registrationPath))
    .map((registrationPath) => JSON.parse(fs.readFileSync(registrationPath, "utf8")).targetId)
    .filter((targetId) => typeof targetId === "string")
    .sort();
}

function usage() {
  const targets = registeredTargetIds().join("|");
  return [
    "Usage:",
    `  sda authority-conformance --language <${targets}>`,
    "  sda language-binding-discovery",
    "  sda language-obligation-determination",
    "  sda workspace-placement-verification",
    `  sda language-declaration-admission --language <${targets}>`,
    "  sda observe-conformance [--mode <behavior|closure|all>]",
    `  sda implementation-admission --language <${targets}>`,
    `  sda conformance-report [--language <${targets}>]`,
    `  sda structural-model-projection --language <${targets}>`,
    `  sda execution-vector-projection --language <${targets}>`,
    "  sda observe-structural-projection",
    "  sda observe-execution-projection",
    "  sda promote-proven-projection --language <target> --plane <structural|execution>",
    "  sda consumer-capability-projection --workspace <path> [--targets <node,csharp,python>] [--full-mechanics] [--codegen-pattern=<patternType>]...",
    "  sda observe-consumer-platform",
    "  sda capability-catalog"
  ].join("\n");
}

function argument(name) {
  const prefix = `--${name}=`;
  const inline = process.argv.find((value) => value.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function repeatedArgument(name) {
  const prefix = `--${name}=`;
  const values = process.argv
    .filter((value) => value.startsWith(prefix))
    .map((value) => value.slice(prefix.length))
    .filter(Boolean);
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && process.argv[index + 1]) values.push(process.argv[index + 1]);
  return values;
}

function ensureBuild(runnerPath) {
  if (fs.existsSync(runnerPath)) return;
  const result = spawnSync("npm", ["run", "build:tools"], {
    cwd: REPO_ROOT,
    stdio: "inherit",
    shell: process.platform === "win32"
  });
  if (result.error || result.status !== 0) {
    throw new Error(`Unable to build the SDA tooling host (exit ${result.status ?? "unknown"}).`);
  }
}

async function main() {
  const command = process.argv[2];
  if (command === "authority-conformance") {
    const language = argument("language");
    if (!language) throw new Error(`--language is required.\n\n${usage()}`);
    ensureBuild(RUNNER_PATH);
    const { runAuthorityConformance } = await import(pathToFileURL(RUNNER_PATH).href);
    const result = await runAuthorityConformance({ repositoryRoot: REPO_ROOT, language });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "language-binding-discovery") {
    ensureBuild(LANGUAGE_BINDING_DISCOVERY_RUNNER_PATH);
    const { runLanguageBindingDiscovery } = await import(pathToFileURL(LANGUAGE_BINDING_DISCOVERY_RUNNER_PATH).href);
    const result = await runLanguageBindingDiscovery({ repositoryRoot: REPO_ROOT });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "language-obligation-determination") {
    ensureBuild(LANGUAGE_OBLIGATION_DETERMINATION_RUNNER_PATH);
    const { runLanguageObligationDetermination } = await import(
      pathToFileURL(LANGUAGE_OBLIGATION_DETERMINATION_RUNNER_PATH).href
    );
    const result = await runLanguageObligationDetermination({ repositoryRoot: REPO_ROOT });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "workspace-placement-verification") {
    ensureBuild(WORKSPACE_PLACEMENT_VERIFICATION_RUNNER_PATH);
    const { runWorkspacePlacementVerification } = await import(
      pathToFileURL(WORKSPACE_PLACEMENT_VERIFICATION_RUNNER_PATH).href
    );
    const result = await runWorkspacePlacementVerification({ repositoryRoot: REPO_ROOT });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "language-declaration-admission") {
    const language = argument("language");
    if (!language) throw new Error(`--language is required.\n\n${usage()}`);
    ensureBuild(LANGUAGE_DECLARATION_ADMISSION_RUNNER_PATH);
    const { runLanguageDeclarationAdmission } = await import(
      pathToFileURL(LANGUAGE_DECLARATION_ADMISSION_RUNNER_PATH).href
    );
    const result = await runLanguageDeclarationAdmission({ repositoryRoot: REPO_ROOT, language });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "observe-conformance") {
    ensureBuild(CONFORMANCE_OBSERVER_PATH);
    const mode = argument("mode") || "all";
    if (!["behavior", "closure", "all"].includes(mode)) {
      throw new Error(`--mode must be behavior, closure, or all.\n\n${usage()}`);
    }
    const observer = await import(pathToFileURL(CONFORMANCE_OBSERVER_PATH).href);
    const result = {};
    if (mode === "behavior" || mode === "all") {
      result.behavior = await observer.observeBehavioralConformance(REPO_ROOT);
    }
    if (mode === "closure" || mode === "all") {
      result.executionClosure = await observer.observeExecutionClosure(REPO_ROOT);
    }
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "implementation-admission") {
    const language = argument("language");
    if (!language) throw new Error(`--language is required.\n\n${usage()}`);
    ensureBuild(IMPLEMENTATION_ADMISSION_PATH);
    const { admitKernelImplementation } = await import(pathToFileURL(IMPLEMENTATION_ADMISSION_PATH).href);
    const result = await admitKernelImplementation(REPO_ROOT, language);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "conformance-report") {
    ensureBuild(CONFORMANCE_REPORT_PATH);
    const { publishConformanceReport } = await import(pathToFileURL(CONFORMANCE_REPORT_PATH).href);
    const language = argument("language");
    const result = await publishConformanceReport(REPO_ROOT, language ? [language] : []);
    process.stdout.write(result.report);
    return;
  }
  if (command === "structural-model-projection") {
    ensureBuild(STRUCTURAL_MODEL_PROJECTION_RUNNER_PATH);
    const { runStructuralModelProjection } = await import(pathToFileURL(STRUCTURAL_MODEL_PROJECTION_RUNNER_PATH).href);
    const result = await runStructuralModelProjection({ repositoryRoot: REPO_ROOT, target: argument("language") || "node" });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "execution-vector-projection") {
    ensureBuild(EXECUTION_VECTOR_PROJECTION_RUNNER_PATH);
    const { runExecutionVectorProjection } = await import(pathToFileURL(EXECUTION_VECTOR_PROJECTION_RUNNER_PATH).href);
    const result = await runExecutionVectorProjection({ repositoryRoot: REPO_ROOT, target: argument("language") || "node" });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "observe-structural-projection") {
    ensureBuild(STRUCTURAL_PROJECTION_OBSERVER_PATH);
    const { recordStructuralProjectionObservations } = await import(pathToFileURL(STRUCTURAL_PROJECTION_OBSERVER_PATH).href);
    const result = recordStructuralProjectionObservations(REPO_ROOT);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "observe-execution-projection") {
    ensureBuild(EXECUTION_PROJECTION_OBSERVER_PATH);
    const { recordExecutionProjectionObservations } = await import(pathToFileURL(EXECUTION_PROJECTION_OBSERVER_PATH).href);
    const result = recordExecutionProjectionObservations(REPO_ROOT);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "promote-proven-projection") {
    const language = argument("language");
    const plane = argument("plane");
    if (!language || !["structural", "execution"].includes(plane)) throw new Error(`--language and --plane <structural|execution> are required.\n\n${usage()}`);
    ensureBuild(PROJECTION_PROMOTION_PATH);
    const { promoteProvenProjection } = await import(pathToFileURL(PROJECTION_PROMOTION_PATH).href);
    const result = await promoteProvenProjection({ repositoryRoot: REPO_ROOT, target: language, plane });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "consumer-capability-projection") {
    const workspace = argument("workspace");
    if (!workspace) throw new Error(`--workspace is required.\n\n${usage()}`);
    ensureBuild(CONSUMER_PROJECTION_PATH);
    const { projectConsumerCapability } = await import(pathToFileURL(CONSUMER_PROJECTION_PATH).href);
    const targets = argument("targets");
    const codegenPatterns = repeatedArgument("codegen-pattern");
    const fullMechanics = process.argv.includes("--full-mechanics");
    const result = await projectConsumerCapability(path.resolve(workspace), {
      repositoryRoot: REPO_ROOT,
      ...(targets ? { projectionTargets: targets.split(",").filter(Boolean) } : {}),
      ...(fullMechanics ? { fullMechanics: true } : {}),
      ...(codegenPatterns.length > 0 ? { codegenPatterns } : {})
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "observe-consumer-platform") {
    ensureBuild(CONSUMER_PLATFORM_OBSERVER_PATH);
    const { observeLanguageMechanicProfiles } = await import(pathToFileURL(CONSUMER_PLATFORM_OBSERVER_PATH).href);
    const result = await observeLanguageMechanicProfiles(REPO_ROOT);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "capability-catalog") {
    const catalogPath = path.join(REPO_ROOT, "capabilities", "sda-tooling", "catalog.json");
    process.stdout.write(fs.readFileSync(catalogPath, "utf8"));
    return;
  }
  throw new Error(usage());
}

main().catch((error) => {
  process.stderr.write(`SDA tooling failed: ${error.stack || error.message}\n`);
  process.exitCode = 1;
});
