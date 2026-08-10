#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { AjvSchemaAdmission } = require("../../artifacts/tools/dist/adapters/contracts/ajv-schema-admission.cjs");
const { projectConsumerCapability } = require("./projects-consumer-capability");

const REPO_ROOT = path.resolve(__dirname, "../..");
const schemaAdmission = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel", "schemas"));
const validate = (instance, schemaFilename) => schemaAdmission.validate(instance, schemaFilename);

function valueAt(source, dottedPath) {
  return dottedPath.split(".").filter(Boolean).reduce((value, segment) => {
    if (Array.isArray(value) && /^\d+$/.test(segment)) return value[Number(segment)];
    return value && typeof value === "object" ? value[segment] : undefined;
  }, source);
}

function satisfies(actual, assertion) {
  if (assertion.operator === "equals") return JSON.stringify(actual) === JSON.stringify(assertion.value);
  if (assertion.operator === "contains") return actual?.includes?.(assertion.value) === true;
  if (assertion.operator === "not-contains") return actual?.includes?.(assertion.value) !== true;
  return false;
}

function executeNode(workspaceRoot, interfaceId, input) {
  const seam = path.join(workspaceRoot, "projected", "node", `${interfaceId}.generated.mjs`);
  const execution = spawnSync(process.execPath, [seam, JSON.stringify(input)], {
    encoding: "utf8",
    timeout: 120000
  });
  if (execution.error || execution.status !== 0) {
    throw new Error(execution.error?.message || execution.stderr || execution.stdout);
  }
  return JSON.parse(execution.stdout.trim().split(/\r?\n/).at(-1));
}

function loadExistingProjection(root) {
  return {
    capability: JSON.parse(fs.readFileSync(path.join(root, "projected", "capability.json"), "utf8")),
    queries: {
      node: JSON.parse(fs.readFileSync(path.join(root, "projected", "query", "conformance-query.node.json"), "utf8"))
    }
  };
}

function observeConsumerExperienceClosure(workspaceRoot, options = {}) {
  const root = path.resolve(workspaceRoot);
  const projection = options.project === false
    ? loadExistingProjection(root)
    : projectConsumerCapability(root, { projectionTargets: ["node"] });
  const experience = projection.capability.experience;
  if (!experience) throw new Error(`Capability '${projection.capability.capabilityId}' declares no promised experience.`);
  const query = projection.queries.node;
  const interfaceId = query.authorityGraph.interfaceAuthority.interfaces.find((item) => item.kind === "cli")?.interfaceId;
  if (!interfaceId) throw new Error("Experience observation requires a projected CLI interface.");
  if (query.mechanicResolution.disposition !== "RESOLVED" || query.executableOrigin.disposition !== "PROJECTED_ONLY") {
    throw new Error("Experience observation requires resolved mechanics and projected-only origin.");
  }
  const fixtures = JSON.parse(fs.readFileSync(path.join(root, "projected", "fixtures", "fixtures.json"), "utf8")).fixtures;
  const fixtureProofs = fixtures.map((fixture) => {
    const result = executeNode(root, interfaceId, fixture.input);
    const assertions = fixture.expected.outcomeAssertions ?? [];
    const conditions = experience.observableConditions.map((condition) => {
      const bindings = assertions.filter((assertion) => assertion.conditionId === condition.conditionId);
      const observations = bindings.map((assertion) => {
        const actual = valueAt(result.outcome, assertion.path);
        return {
          path: assertion.path,
          operator: assertion.operator,
          expected: assertion.value,
          actual: actual === undefined ? null : actual,
          satisfied: satisfies(actual, assertion)
        };
      });
      const observed = observations.length > 0 && observations.every((observation) => observation.satisfied);
      return {
        conditionId: condition.conditionId,
        statement: condition.statement,
        observations,
        disposition: observed ? "OBSERVED" : "NOT_OBSERVED"
      };
    });
    return {
      fixtureId: fixture.fixtureId,
      conditions,
      disposition: result.disposition === fixture.expected.disposition && conditions.every((condition) => condition.disposition === "OBSERVED")
        ? "EXPERIENCE_REALIZED"
        : "EXPERIENCE_NOT_REALIZED"
    };
  });
  const proof = {
    closureType: "consumer-experience-closure.v1",
    capabilityId: projection.capability.capabilityId,
    experienceId: experience.experienceId,
    promise: experience.promise,
    projectionTarget: "node",
    fixtures: fixtureProofs,
    disposition: fixtureProofs.every((fixture) => fixture.disposition === "EXPERIENCE_REALIZED")
      ? "OBSERVABLY_TRUE"
      : "NOT_ESTABLISHED"
  };
  const admission = validate(proof, "consumer-experience-closure.schema.json");
  if (!admission.valid) throw new Error(`Experience closure schema rejection: ${JSON.stringify(admission.errors)}`);
  const destination = path.join(root, "projected", "experience", "experience-closure.json");
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, JSON.stringify(proof, null, 2) + "\n", "utf8");
  return { proof, destination };
}

if (require.main === module) {
  const workspaceRoot = process.argv[2];
  if (!workspaceRoot) {
    console.error("Usage: node observes-consumer-experience-closure.js <workspace-root>");
    process.exit(1);
  }
  try {
    const { proof, destination } = observeConsumerExperienceClosure(workspaceRoot, {
      project: !process.argv.includes("--no-project")
    });
    console.log(JSON.stringify({ ...proof, proofPath: destination }));
    process.exitCode = proof.disposition === "OBSERVABLY_TRUE" ? 0 : 1;
  } catch (error) {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  }
}

module.exports = { observeConsumerExperienceClosure, satisfies, valueAt };
