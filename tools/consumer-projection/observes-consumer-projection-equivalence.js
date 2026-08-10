#!/usr/bin/env node
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { AjvSchemaAdmission } = require("../../artifacts/tools/dist/adapters/contracts/ajv-schema-admission.cjs");
const { projectConsumerCapability } = require("./projects-consumer-capability");

const REPO_ROOT = path.resolve(__dirname, "../..");
const schemaAdmission = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel", "schemas"));
const validate = (instance, schemaFilename) => schemaAdmission.validate(instance, schemaFilename);

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
  }
  return value;
}

function encoded(value) {
  return JSON.stringify(canonicalize(value));
}

function digest(value) {
  return crypto.createHash("sha256").update(encoded(value)).digest("hex");
}

function pythonExecutable() {
  const pythonRoot = path.join(REPO_ROOT, "languages", "python");
  const local = path.join(pythonRoot, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  return fs.existsSync(local) ? local : "python";
}

function execute(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 120000,
    ...options
  });
  if (result.error || result.status !== 0) {
    throw new Error(result.error?.message || result.stderr || result.stdout || `${command} exited ${result.status}`);
  }
  return JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1));
}

function prepareCsharp(workspaceRoot) {
  const project = path.join(workspaceRoot, "projected", "csharp", "ProjectedConsumer.generated.csproj");
  const result = spawnSync("dotnet", ["build", project, "--nologo"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 120000
  });
  if (result.error || result.status !== 0) throw new Error(result.error?.message || result.stderr || result.stdout);
  return project;
}

function runtimeInvocation(workspaceRoot, target, interfaceId, input, csharpProject) {
  const argument = JSON.stringify(input);
  if (target === "node") {
    return execute(process.execPath, [path.join(workspaceRoot, "projected", "node", `${interfaceId}.generated.mjs`), argument]);
  }
  if (target === "csharp") {
    return execute("dotnet", ["run", "--project", csharpProject, "--no-build", "--", argument]);
  }
  if (target === "python") {
    const sourceRoot = path.join(REPO_ROOT, "languages", "python", "src");
    return execute(pythonExecutable(), [path.join(workspaceRoot, "projected", "python", "consumer.generated.py"), argument], {
      env: { ...process.env, PYTHONPATH: [sourceRoot, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter) }
    });
  }
  throw new Error(`No equivalence runner for '${target}'.`);
}

function observeConsumerProjectionEquivalence(workspaceRoot, targets = ["node", "csharp", "python"]) {
  if (targets.length < 2) throw new Error("Equivalence observation requires at least two projection targets.");
  const root = path.resolve(workspaceRoot);
  const projection = projectConsumerCapability(root, { projectionTargets: targets });
  const query = projection.queries[targets[0]];
  const interfaceAuthority = query.authorityGraph.interfaceAuthority;
  const interfaceId = interfaceAuthority.interfaces.find((item) => item.kind === "cli")?.interfaceId;
  if (!interfaceId) throw new Error("A projected CLI interface is required for equivalence observation.");
  const fixtures = JSON.parse(fs.readFileSync(path.join(root, "projected", "fixtures", "fixtures.json"), "utf8")).fixtures;
  const csharpProject = targets.includes("csharp") ? prepareCsharp(root) : null;
  const fixtureProofs = fixtures.map((fixture) => {
    const results = Object.fromEntries(targets.map((target) => [
      target,
      runtimeInvocation(root, target, interfaceId, fixture.input, csharpProject)
    ]));
    const canonicalTarget = targets[0];
    const canonicalResult = results[canonicalTarget];
    const canonicalOutcome = encoded(canonicalResult.outcome);
    const canonicalSequence = canonicalResult.executions.map((execution) => execution.scenarioId);
    const targetProofs = targets.map((target) => {
      const result = results[target];
      const sequence = result.executions.map((execution) => execution.scenarioId);
      return {
        projectionTarget: target,
        outcomeSha256: digest(result.outcome),
        scenarioSequence: sequence,
        runtimeDisposition: result.disposition,
        mechanicResolution: projection.queries[target].mechanicResolution.disposition,
        executableOrigin: projection.queries[target].executableOrigin.disposition,
        outcomeEquivalent: encoded(result.outcome) === canonicalOutcome,
        lineageEquivalent: encoded(sequence) === encoded(canonicalSequence)
      };
    });
    const equivalent = targetProofs.every((item) =>
      item.outcomeEquivalent &&
      item.lineageEquivalent &&
      item.mechanicResolution === "RESOLVED" &&
      item.executableOrigin === "PROJECTED_ONLY"
    );
    return {
      fixtureId: fixture.fixtureId,
      canonicalOutcomeSha256: digest(canonicalResult.outcome),
      targets: targetProofs,
      disposition: equivalent ? "EQUIVALENT" : "DIVERGENT"
    };
  });
  const proof = {
    equivalenceType: "consumer-projection-equivalence.v1",
    workspaceId: path.basename(root),
    capabilityId: projection.capability.capabilityId,
    canonicalTarget: targets[0],
    targets,
    fixtures: fixtureProofs,
    disposition: fixtureProofs.every((fixture) => fixture.disposition === "EQUIVALENT")
      ? "BEHAVIORALLY_EQUIVALENT"
      : "DIVERGENT"
  };
  const validation = validate(proof, "consumer-projection-equivalence.schema.json");
  if (!validation.valid) throw new Error(`Equivalence proof schema rejection: ${JSON.stringify(validation.errors)}`);
  const destination = path.join(root, "projected", "equivalence", "projection-equivalence.json");
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, JSON.stringify(proof, null, 2) + "\n", "utf8");
  return { proof, destination };
}

if (require.main === module) {
  const workspaceRoot = process.argv[2];
  if (!workspaceRoot) {
    console.error("Usage: node observes-consumer-projection-equivalence.js <workspace-root> [--targets=node,csharp,python]");
    process.exit(1);
  }
  try {
    const option = process.argv.find((argument) => argument.startsWith("--targets="));
    const targets = option ? option.slice("--targets=".length).split(",").filter(Boolean) : undefined;
    const { proof, destination } = observeConsumerProjectionEquivalence(workspaceRoot, targets);
    console.log(JSON.stringify({ ...proof, proofPath: destination }));
    process.exitCode = proof.disposition === "BEHAVIORALLY_EQUIVALENT" ? 0 : 1;
  } catch (error) {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  }
}

module.exports = { canonicalize, observeConsumerProjectionEquivalence };
