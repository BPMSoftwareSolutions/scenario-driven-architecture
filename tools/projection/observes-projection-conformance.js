#!/usr/bin/env node
"use strict";

/**
 * The one place that actually runs a language's structural projector,
 * validates the result with that language's real toolchain, and diffs it
 * against the admitted hand-written shape — for every language with a
 * projection profile. Mirrors the observe/evaluate split already proven
 * for behavioral conformance (see observes-behavioral-conformance.js):
 * this script performs the (real, non-trivial) work and records ONE
 * observation per language; evaluates-projection-conformance.js only
 * ever reads what was recorded here, never re-runs anything.
 *
 * Deliberately NOT wired into evaluates-admission.js. Projection
 * conformance answers "could this shape have been generated from
 * canonical authority," not "is this language ADMITTED" — the three
 * embodiments here earned admission before projection existed, and nothing
 * about their admission should retroactively depend on a capability that
 * postdates them. Wiring the two together, and what a PROJECTED origin
 * should mean for admission, is a real design decision the project owner
 * should make deliberately, not something this pass decides by default.
 */

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { REPO_ROOT } = require("../conformance/discovers-language-bindings");
const { loadNodeStructuralModelModule } = require("./loads-node-structural-model-module");

const OBSERVATION_PATH = path.join(REPO_ROOT, "artifacts", "projection", "projection-observations.json");

const PYTHON_VENV_EXECUTABLE = [
  path.join(REPO_ROOT, "languages", "python", ".venv", "bin", "python"),
  path.join(REPO_ROOT, "languages", "python", ".venv", "Scripts", "python.exe")
].find((candidate) => fs.existsSync(candidate)) || path.join(REPO_ROOT, "languages", "python", ".venv", "bin", "python");
const NPM_SPAWN_OPTIONS = { shell: true, encoding: "utf8" };

function commandAvailable(command, args = [], options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd || REPO_ROOT,
    encoding: "utf8",
    timeout: 30000,
    ...(options.shell ? { shell: true } : {})
  });
  return !result.error && result.status === 0;
}

function javaMainSources() {
  const root = path.join(REPO_ROOT, "languages", "java", "src", "main", "java");
  const files = [];
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const resolved = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(resolved);
      else if (entry.isFile() && entry.name.endsWith(".java")) files.push(resolved);
    }
  };
  walk(root);
  return files.sort();
}

function compileJavaProjection() {
  const outputDirectory = path.join(REPO_ROOT, "languages", "java", "target", "projection-classes");
  fs.rmSync(outputDirectory, { recursive: true, force: true });
  fs.mkdirSync(outputDirectory, { recursive: true });
  return spawnSync("javac", ["--release", "17", "-d", outputDirectory, ...javaMainSources()], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 120000
  });
}

const LANGUAGES = {
  csharp: {
    profilePath: path.join(REPO_ROOT, "languages", "csharp", "projection", "scenario-kernel-csharp.projection.json"),
    project: () => require("./projects-csharp-structural-model"),
    comparator: () => require("./compares-projected-shape"),
    outputDirectory: path.join(REPO_ROOT, "languages", "csharp", "src", "ScenarioKernel.Contracts", "Generated"),
    toolchainCommand: "dotnet build languages/csharp/src/ScenarioKernel.Contracts --nologo",
    toolchainAvailable: () => commandAvailable("dotnet", ["--version"]),
    runToolchain: () =>
      spawnSync("dotnet", ["build", "languages/csharp/src/ScenarioKernel.Contracts", "--nologo"], {
        cwd: REPO_ROOT,
        encoding: "utf8",
        timeout: 120000
      })
  },
  java: {
    profilePath: path.join(REPO_ROOT, "languages", "java", "projection", "scenario-kernel-java.projection.json"),
    project: () => require("./projects-java-structural-model"),
    comparator: () => require("./compares-java-projected-shape"),
    outputDirectory: path.join(REPO_ROOT, "languages", "java", "src", "main", "java", "scenario", "kernel", "generated"),
    toolchainCommand: "javac --release 17",
    toolchainAvailable: () => commandAvailable("javac", ["-version"]),
    runToolchain: compileJavaProjection
  },
  go: {
    profilePath: path.join(REPO_ROOT, "languages", "go", "projection", "scenario-kernel-go.projection.json"),
    project: () => require("./projects-go-structural-model"),
    comparator: () => require("./compares-go-projected-shape"),
    outputDirectory: path.join(REPO_ROOT, "languages", "go", "generated"),
    toolchainCommand: "go test ./...",
    toolchainAvailable: () => commandAvailable("go", ["version"]),
    runToolchain: () =>
      spawnSync("go", ["test", "./..."], {
        cwd: path.join(REPO_ROOT, "languages", "go"),
        encoding: "utf8",
        timeout: 120000
      })
  },
  node: {
    profilePath: path.join(REPO_ROOT, "languages", "node", "projection", "scenario-kernel-node.projection.json"),
    outputDirectory: path.join(REPO_ROOT, "languages", "node", "src", "generated"),
    toolchainCommand: "npx tsc --noEmit",
    toolchainAvailable: () => commandAvailable("npx", ["tsc", "--version"], {
      cwd: path.join(REPO_ROOT, "languages", "node"),
      shell: true
    }),
    runToolchain: () =>
      spawnSync("npx", ["tsc", "--noEmit"], {
        ...NPM_SPAWN_OPTIONS,
        cwd: path.join(REPO_ROOT, "languages", "node"),
        timeout: 120000
      })
  },
  python: {
    profilePath: path.join(REPO_ROOT, "languages", "python", "projection", "scenario-kernel-python.projection.json"),
    project: () => require("./projects-python-structural-model"),
    comparator: () => require("./compares-python-projected-shape"),
    outputDirectory: path.join(REPO_ROOT, "languages", "python", "src", "scenario_kernel", "generated"),
    toolchainCommand: ".venv/Scripts/python -m mypy",
    toolchainAvailable: () => fs.existsSync(PYTHON_VENV_EXECUTABLE) &&
      commandAvailable(PYTHON_VENV_EXECUTABLE, ["-c", "pass"], {
        cwd: path.join(REPO_ROOT, "languages", "python")
      }),
    runToolchain: () =>
      spawnSync(PYTHON_VENV_EXECUTABLE, ["-m", "mypy"], {
        cwd: path.join(REPO_ROOT, "languages", "python"),
        encoding: "utf8",
        timeout: 120000
      })
  }
};

function readGeneratedTsFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith(".ts"))
    .map((f) => ({ relativePath: f, content: fs.readFileSync(path.join(dir, f), "utf8") }));
}

async function observeNodeLanguage(spec, toolchainAvailable) {
  const mod = await loadNodeStructuralModelModule();

  let typesGenerated = null;
  let toolchainResult = null;
  if (toolchainAvailable) {
    const { graph, plan } = mod.generateNodeStructuralModel(REPO_ROOT);
    mod.materializeNodeStructuralModel(REPO_ROOT, plan);
    typesGenerated = graph.emissionOrder.length;
    toolchainResult = spec.runToolchain();
  }

  const currentFiles = readGeneratedTsFiles(spec.outputDirectory);
  const shapeEvidence = mod.compareNodeStructuralShape(REPO_ROOT, { outputDirectory: "src/generated", files: currentFiles });
  const comparisonResults = shapeEvidence.results;
  if (typesGenerated === null) typesGenerated = comparisonResults.length;

  return { typesGenerated, toolchainResult, comparisonResults };
}

async function observeLanguage(language) {
  const spec = LANGUAGES[language];

  const toolchainAvailable = spec.toolchainAvailable();
  let typesGenerated;
  let toolchainResult;
  let comparisonResults;

  if (language === "node") {
    ({ typesGenerated, toolchainResult, comparisonResults } = await observeNodeLanguage(spec, toolchainAvailable));
  } else {
    const projector = toolchainAvailable ? spec.project().main() : null;
    toolchainResult = toolchainAvailable ? spec.runToolchain() : null;
    comparisonResults = spec.comparator().main();
    typesGenerated = projector ? projector.emissionOrder.length : comparisonResults.length;
  }

  const toolchainRan = toolchainAvailable && !toolchainResult.error;
  const toolchainConforming = toolchainRan && toolchainResult.status === 0;

  const matched = comparisonResults.filter((r) => r.status === "MATCH");
  const mismatched = comparisonResults
    .filter((r) => r.status === "MISMATCH")
    .map((r) => ({ typeName: r.typeName, detail: r.detail || "" }));
  const handWrittenOnly = comparisonResults.filter((r) => r.status === "HAND_WRITTEN_ONLY").map((r) => r.typeName);
  const generatedOnly = comparisonResults.filter((r) => r.status === "GENERATED_ONLY").map((r) => r.typeName);

  const conforming =
    toolchainConforming && mismatched.length === 0 && handWrittenOnly.length === 0 && generatedOnly.length === 0;
  const disposition = !toolchainAvailable
    ? "NOT_OBSERVABLE"
    : conforming
      ? "SATISFIED"
      : "NOT_SATISFIED";

  return {
    projectionConformanceType: "scenario-kernel-projection-conformance.v1",
    language,
    implementationId: `scenario-kernel-${language}`,
    observedAt: new Date().toISOString(),
    profilePath: path.relative(REPO_ROOT, spec.profilePath),
    disposition,
    generation: {
      typesGenerated,
      outputDirectory: path.relative(REPO_ROOT, spec.outputDirectory)
    },
    toolchainValidation: {
      command: spec.toolchainCommand,
      ran: toolchainRan,
      exitCode: toolchainRan ? toolchainResult.status : null,
      conforming: toolchainConforming,
      ...(toolchainRan
        ? {}
        : { reason: toolchainAvailable
          ? (toolchainResult.error ? toolchainResult.error.message : "toolchain did not run")
          : "required toolchain is not available" })
    },
    structuralComparison: {
      totalTypes: comparisonResults.length,
      matched: matched.length,
      mismatched,
      handWrittenOnly,
      generatedOnly
    },
    conforming
  };
}

async function recordObservations() {
  const results = {};
  for (const language of Object.keys(LANGUAGES)) {
    console.log(`\n--- observing projection conformance: ${language} ---`);
    results[language] = await observeLanguage(language);
    const r = results[language];
    console.log(
      `  [${language}] conforming=${r.conforming} ` +
        `structural=${r.structuralComparison.matched}/${r.structuralComparison.totalTypes} ` +
        `toolchain=${r.toolchainValidation.conforming}`
    );
  }

  fs.mkdirSync(path.dirname(OBSERVATION_PATH), { recursive: true });
  fs.writeFileSync(
    OBSERVATION_PATH,
    JSON.stringify({ observedAt: new Date().toISOString(), results }, null, 2) + "\n",
    "utf8"
  );
  console.log(`\n(written to ${path.relative(REPO_ROOT, OBSERVATION_PATH)})`);

  return results;
}

if (require.main === module) {
  recordObservations().catch((error) => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}

module.exports = { recordObservations, observeLanguage, OBSERVATION_PATH, LANGUAGES };
