#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { spawnSync } = require("node:child_process");
const { AjvSchemaAdmission } = require("../../artifacts/tools/dist/adapters/contracts/ajv-schema-admission.cjs");
const { projectConsumerCapability } = require("./projects-consumer-capability");

const REPO_ROOT = path.resolve(__dirname, "../..");
const schemaAdmission = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel", "schemas"));
const validate = (instance, schemaFilename) => schemaAdmission.validate(instance, schemaFilename);

function valueAt(source, dottedPath) {
  return dottedPath.split(".").filter(Boolean).reduce((value, segment) => value?.[segment], source);
}

function satisfies(actual, assertion) {
  if (assertion.operator === "equals") return JSON.stringify(actual) === JSON.stringify(assertion.value);
  if (assertion.operator === "contains") return actual?.includes?.(assertion.value) === true;
  if (assertion.operator === "not-contains") return actual?.includes?.(assertion.value) !== true;
  return false;
}

function executeNode(root, interfaceId, input) {
  const seam = path.join(root, "projected", "node", `${interfaceId}.generated.mjs`);
  const execution = spawnSync(process.execPath, [seam, JSON.stringify(input)], {
    encoding: "utf8",
    timeout: 120000
  });
  if (execution.error || execution.status !== 0) {
    throw new Error(execution.error?.message || execution.stderr || execution.stdout);
  }
  return JSON.parse(execution.stdout.trim().split(/\r?\n/).at(-1)).outcome;
}

function loadExistingProjection(root) {
  return {
    capability: JSON.parse(fs.readFileSync(path.join(root, "projected", "capability.json"), "utf8")),
    queries: {
      node: JSON.parse(fs.readFileSync(path.join(root, "projected", "query", "conformance-query.node.json"), "utf8"))
    }
  };
}

async function observeConsumerQueryCatalog(workspaceRoot, catalogReference, options = {}) {
  const root = path.resolve(workspaceRoot);
  const projection = options.project === false
    ? loadExistingProjection(root)
    : projectConsumerCapability(root, { projectionTargets: ["node"] });
  const conformanceQuery = projection.queries.node;
  if (conformanceQuery.mechanicResolution.disposition !== "RESOLVED" || conformanceQuery.executableOrigin.disposition !== "PROJECTED_ONLY") {
    throw new Error("Query observation requires resolved mechanics and projected-only origin.");
  }
  const interfaceId = conformanceQuery.authorityGraph.interfaceAuthority.interfaces.find((item) => item.kind === "cli")?.interfaceId;
  if (!interfaceId) throw new Error("Query observation requires a projected CLI interface.");
  const catalogPath = path.resolve(root, catalogReference);
  const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
  const catalogAdmission = validate(catalog, "inspectable-query-catalog.schema.json");
  if (!catalogAdmission.valid) throw new Error(`Query catalog schema rejection: ${JSON.stringify(catalogAdmission.errors)}`);
  const fixtures = JSON.parse(fs.readFileSync(path.join(root, "projected", "fixtures", "fixtures.json"), "utf8")).fixtures;
  const queryPlatformUrl = pathToFileURL(path.join(REPO_ROOT, "languages", "node", "platform", "query-cli.mjs"));
  const { runQuery } = await import(queryPlatformUrl.href);
  const observations = [];
  for (const fixture of fixtures) {
    const expectations = fixture.expected.queryAssertions ?? [];
    if (expectations.length === 0) continue;
    const profile = executeNode(root, interfaceId, fixture.input);
    for (const expectation of expectations) {
      const result = runQuery(catalog, profile, expectation.queryId, expectation.params);
      const assertions = expectation.resultAssertions.map((assertion) => {
        const actual = valueAt(result, assertion.path);
        return {
          path: assertion.path,
          operator: assertion.operator,
          expected: assertion.value,
          actual: actual === undefined ? null : actual,
          satisfied: satisfies(actual, assertion)
        };
      });
      observations.push({
        queryId: expectation.queryId,
        fixtureId: fixture.fixtureId,
        params: expectation.params,
        result,
        assertions,
        disposition: assertions.every((assertion) => assertion.satisfied) ? "OBSERVED" : "NOT_OBSERVED"
      });
    }
  }
  const implemented = catalog.queries.filter((query) => query.status === "IMPLEMENTED");
  const observedIds = new Set(observations.filter((item) => item.disposition === "OBSERVED").map((item) => item.queryId));
  const complete = observations.every((item) => item.disposition === "OBSERVED") &&
    implemented.every((query) => observedIds.has(query.queryId));
  const proof = {
    conformanceType: "consumer-query-catalog-conformance.v1",
    catalogId: catalog.catalogId,
    projectionTarget: "node",
    coverage: {
      declared: catalog.queries.length,
      implemented: implemented.length,
      observed: implemented.filter((query) => observedIds.has(query.queryId)).length
    },
    queries: observations,
    disposition: complete ? "ALL_IMPLEMENTED_QUERIES_OBSERVED" : "QUERY_CATALOG_GAP"
  };
  const admission = validate(proof, "consumer-query-catalog-conformance.schema.json");
  if (!admission.valid) throw new Error(`Query catalog proof schema rejection: ${JSON.stringify(admission.errors)}`);
  const destination = path.join(root, "projected", "query", "query-catalog-conformance.json");
  fs.writeFileSync(destination, JSON.stringify(proof, null, 2) + "\n", "utf8");
  return { proof, destination };
}

if (require.main === module) {
  const [workspaceRoot, catalogReference] = process.argv.slice(2).filter((argument) => argument !== "--no-project");
  if (!workspaceRoot || !catalogReference) {
    console.error("Usage: node observes-consumer-query-catalog.js <workspace-root> <catalog-reference> [--no-project]");
    process.exit(1);
  }
  observeConsumerQueryCatalog(workspaceRoot, catalogReference, { project: !process.argv.includes("--no-project") })
    .then(({ proof, destination }) => {
      console.log(JSON.stringify({ ...proof, proofPath: destination }));
      process.exitCode = proof.disposition === "ALL_IMPLEMENTED_QUERIES_OBSERVED" ? 0 : 1;
    })
    .catch((error) => {
      console.error(error.stack || error.message);
      process.exitCode = 1;
    });
}

module.exports = { observeConsumerQueryCatalog, satisfies, valueAt };
