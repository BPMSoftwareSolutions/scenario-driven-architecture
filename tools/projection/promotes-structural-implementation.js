#!/usr/bin/env node
"use strict";

/**
 * Promotes a language's STRUCTURAL implementation (the contract model
 * only — not the execution vector) from HAND_AUTHORED to PROJECTED.
 *
 * Implements the transactional sequence agreed for this project:
 *   1. PRECONDITION — current implementation is ADMITTED and HAND_AUTHORED.
 *   2. CANDIDATE — structural projection conformance passes (sandboxed).
 *   3. SWITCH — regenerate directly into the REAL contracts directory
 *      (not the sandboxed one), rewrite the barrel/index, repoint the
 *      conformance manifest's semanticObjects[].embodiment.sourceRef.
 *   4. VERIFY — full admission, freshly observed, must be ADMITTED.
 *   5. VERIFY AGAIN — a second, independent fresh admission run, to
 *      catch anything the first pass's own side effects might have
 *      masked (matches the "final rerun after retirement matters"
 *      reasoning this contract was designed around).
 *   Any failure at any stage restores every file this function touched
 *   from an in-memory backup taken before SWITCH and reports failure —
 *   nothing is left half-promoted.
 *
 * Deliberately does NOT introduce a new admission state. Origin
 * (HAND_AUTHORED/PROJECTED/MIXED/UNKNOWN) is still computed the same way
 * it always was — determineImplementationOrigin reading real sourceRefs
 * — and admissionDisposition is still the existing nine-obligation
 * pipeline. Promotion is an operation on which source is authoritative,
 * not a second admission vocabulary.
 *
 * Scope: structural only. Execution-vector promotion (replacing the
 * kernel orchestration body) is a separate, higher-stakes operation not
 * handled here.
 */

const fs = require("node:fs");
const path = require("node:path");
const { REPO_ROOT } = require("../conformance/discovers-language-bindings");
const { evaluateObligations } = require("../conformance/evaluates-language-obligations");
const { evaluateAdmission } = require("../conformance/evaluates-admission");
const { conformanceManifestPath } = require("../conformance/evaluates-shape-conformance");
const { recordObservations: recordBehavioralObservations } = require("../conformance/observes-behavioral-conformance");
const { determineImplementationOrigin } = require("./determines-implementation-origin");
const { observeLanguage: observeStructuralProjection } = require("./observes-projection-conformance");
const { loadNodeStructuralModelModule } = require("./loads-node-structural-model-module");

const csharpProjector = require("./projects-csharp-structural-model");
const pythonProjector = require("./projects-python-structural-model");

function readProfile(profilePath) {
  return JSON.parse(fs.readFileSync(profilePath, "utf8"));
}

function listSourceFiles(dir, ext) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith(ext));
}

function backupDirectory(dir, ext) {
  const backup = new Map();
  for (const file of listSourceFiles(dir, ext)) {
    backup.set(file, fs.readFileSync(path.join(dir, file), "utf8"));
  }
  return backup;
}

function restoreDirectory(dir, ext, backup, filesWrittenDuringPromotion) {
  for (const file of filesWrittenDuringPromotion) {
    if (!backup.has(file)) {
      const p = path.join(dir, file);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }
  }
  for (const [file, content] of backup) {
    fs.writeFileSync(path.join(dir, file), content, "utf8");
  }
}

// ---- per-language adapters -------------------------------------------

function csharpAdapter() {
  const profilePath = path.join(
    REPO_ROOT,
    "languages",
    "csharp",
    "projection",
    "scenario-kernel-csharp.projection.json"
  );
  const profile = readProfile(profilePath);
  const realNamespace = profile.namespace.replace(/\.Generated$/, "");
  const realOutputDirectory = profile.outputDirectory.replace(/\/Generated$/, "");

  return {
    ext: ".cs",
    realDir: path.join(REPO_ROOT, "languages", "csharp", realOutputDirectory),
    realOutputDirectory,
    hasBarrel: false,
    generate: () => csharpProjector.main({ namespace: realNamespace, outputDirectory: realOutputDirectory }),
    filenameFor: (typeName) => `${typeName}.cs`
  };
}

function nodeAdapter() {
  const realOutputDirectory = "src/contracts";

  return {
    ext: ".ts",
    realDir: path.join(REPO_ROOT, "languages", "node", realOutputDirectory),
    realOutputDirectory,
    hasBarrel: true,
    barrelPath: path.join(REPO_ROOT, "languages", "node", realOutputDirectory, "index.ts"),
    generate: async () => {
      const mod = await loadNodeStructuralModelModule();
      const { graph, plan } = mod.generateNodeStructuralModel(REPO_ROOT, { outputDirectory: realOutputDirectory });
      mod.materializeNodeStructuralModel(REPO_ROOT, plan);
      return { emissionOrder: graph.emissionOrder, types: graph.types, kebabCase: mod.kebabCase };
    },
    filenameFor: (typeName, projector) => `${projector.kebabCase(typeName)}.ts`,
    generateBarrel: (projector) =>
      projector.emissionOrder.map((typeName) => `export * from "./${projector.kebabCase(typeName)}.js";`).join("\n") +
      "\n"
  };
}

function pythonAdapter() {
  const profilePath = path.join(
    REPO_ROOT,
    "languages",
    "python",
    "projection",
    "scenario-kernel-python.projection.json"
  );
  const realOutputDirectory = "src/scenario_kernel/contracts";

  return {
    ext: ".py",
    realDir: path.join(REPO_ROOT, "languages", "python", realOutputDirectory),
    realOutputDirectory,
    hasBarrel: true,
    barrelPath: path.join(REPO_ROOT, "languages", "python", realOutputDirectory, "__init__.py"),
    generate: () => pythonProjector.main({ outputDirectory: realOutputDirectory }),
    filenameFor: (typeName) => `${pythonProjector.snakeCase(typeName)}.py`,
    generateBarrel: (projector) => {
      const importLines = [];
      const allNames = [];
      for (const typeName of projector.emissionOrder) {
        const def = projector.types.get(typeName);
        const names = [typeName, ...(def.consts || []).map((c) => c.name)];
        importLines.push(`from .${pythonProjector.snakeCase(typeName)} import ${names.join(", ")}`);
        allNames.push(...names);
      }
      const allBlock = allNames.map((n) => `    "${n}",`).join("\n");
      return (
        `"""Scenario Kernel canonical contract types, projected from kernel/schemas/.\n\n` +
        `PROMOTED from tools/projection/projects-python-structural-model.js — see\n` +
        `tools/projection/promotes-structural-implementation.js.\n"""\n\n` +
        `${importLines.join("\n")}\n\n__all__ = [\n${allBlock}\n]\n`
      );
    }
  };
}

const ADAPTERS = { csharp: csharpAdapter, node: nodeAdapter, python: pythonAdapter };

// ---- promotion ----------------------------------------------------------

function findObligation(language) {
  return evaluateObligations().find((o) => o.language === language);
}

function freshAdmission(obligation) {
  recordBehavioralObservations();
  return evaluateAdmission(obligation);
}

async function promoteStructuralImplementation(language) {
  const adapter = ADAPTERS[language]();
  const obligation = findObligation(language);
  if (!obligation) {
    return { promoted: false, stage: "precondition", reason: `no binding found for language "${language}"` };
  }

  // 1. PRECONDITION
  const preAdmission = evaluateAdmission(obligation);
  if (preAdmission.admissionDisposition !== "ADMITTED") {
    return { promoted: false, stage: "precondition", reason: "current implementation is not ADMITTED", detail: preAdmission };
  }
  if (preAdmission.implementationOrigin.origin !== "HAND_AUTHORED") {
    return {
      promoted: false,
      stage: "precondition",
      reason: `expected implementationOrigin HAND_AUTHORED, found ${preAdmission.implementationOrigin.origin}`
    };
  }

  // 2. CANDIDATE — structural projection conformance, using the existing
  // sandboxed pipeline (does not touch the real directory at all).
  const candidate = await observeStructuralProjection(language);
  if (!candidate.conforming) {
    return { promoted: false, stage: "candidate", reason: "structural projection is not conforming", detail: candidate };
  }

  // ---- from here on, real files are touched; every branch below either
  // completes successfully or restores everything it touched. ----------
  const manifestPath = conformanceManifestPath(language, obligation.binding);
  const manifestBackup = fs.readFileSync(manifestPath, "utf8");
  const fileBackup = backupDirectory(adapter.realDir, adapter.ext);
  const barrelBackup = adapter.hasBarrel && fs.existsSync(adapter.barrelPath) ? fs.readFileSync(adapter.barrelPath, "utf8") : null;

  function rollback(stage, reason, detail) {
    const filesNow = listSourceFiles(adapter.realDir, adapter.ext);
    restoreDirectory(adapter.realDir, adapter.ext, fileBackup, filesNow);
    if (adapter.hasBarrel && barrelBackup !== null) {
      fs.writeFileSync(adapter.barrelPath, barrelBackup, "utf8");
    }
    fs.writeFileSync(manifestPath, manifestBackup, "utf8");
    return { promoted: false, stage, reason, detail };
  }

  // 3-5. SWITCH, VERIFY, VERIFY AGAIN — wrapped as one unit: ANY thrown
  // exception anywhere in this block (not just the explicit failure
  // branches below) must trigger the same rollback. A promotion that
  // half-completes because of an unanticipated error is exactly the
  // "left half-promoted" outcome this contract exists to prevent.
  try {
    const projector = await adapter.generate();

    if (adapter.hasBarrel) {
      fs.writeFileSync(adapter.barrelPath, adapter.generateBarrel(projector), "utf8");
    }

    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    for (const obj of manifest.semanticObjects) {
      const typeName = obj.embodiment.typeName.split(".").pop();
      obj.embodiment.sourceRef = `languages/${language}/${adapter.realOutputDirectory}/${adapter.filenameFor(typeName, projector)}`;
    }
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");

    // 4. VERIFY
    const postSwitch = freshAdmission(obligation);
    if (postSwitch.admissionDisposition !== "ADMITTED") {
      return rollback("verify", "admission failed after switching to projected source", postSwitch);
    }
    if (postSwitch.implementationOrigin.origin !== "PROJECTED") {
      return rollback(
        "verify",
        `expected implementationOrigin PROJECTED after switch, found ${postSwitch.implementationOrigin.origin}`,
        postSwitch
      );
    }

    // 5. VERIFY AGAIN — independent, fully fresh re-check.
    const postSwitchAgain = freshAdmission(obligation);
    if (postSwitchAgain.admissionDisposition !== "ADMITTED") {
      return rollback("verify-again", "admission failed on the independent re-verification pass", postSwitchAgain);
    }

    return {
      promoted: true,
      language,
      finalAdmission: postSwitchAgain,
      finalOrigin: determineImplementationOrigin(obligation)
    };
  } catch (error) {
    return rollback("switch", `promotion threw unexpectedly: ${error.stack || error.message}`);
  }
}

if (require.main === module) {
  const language = process.argv[2];
  if (!language || !ADAPTERS[language]) {
    console.error(`Usage: node promotes-structural-implementation.js <${Object.keys(ADAPTERS).join("|")}>`);
    process.exit(1);
  }
  promoteStructuralImplementation(language)
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
      process.exitCode = result.promoted ? 0 : 1;
    })
    .catch((error) => {
      console.error(error.stack || error.message);
      process.exitCode = 1;
    });
}

module.exports = { promoteStructuralImplementation };
