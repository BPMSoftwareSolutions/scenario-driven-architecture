#!/usr/bin/env node
"use strict";

/**
 * Orchestrates the first consumer-projection milestone end to end:
 *
 *   annotated Gherkin (.feature)
 *   + semantic graph authority (semantic-graph.authority.json)
 *   + capability authority (capability.authority.json)
 *         -> project-scenarios
 *         -> project-transitions
 *         -> compose-capability
 *         -> validate against the kernel's own schema family
 *         -> write projected/ artifacts
 *
 * Every projected artifact is validated against the EXACT SAME
 * kernel/schemas/*.schema.json files every language embodiment is
 * proven against — there is no separate "consumer" schema family. A
 * downstream consumer's projected Scenario is held to the identical
 * canonical authority as the kernel's own specification instance.
 *
 * A consumer workspace root is any directory containing capability.feature,
 * semantic-graph.authority.json, and capability.authority.json. This
 * first slice takes that root directly as a CLI argument rather than
 * requiring a formal consumer manifest — the manifest/obligation model
 * is explicitly future scope, not built here.
 */

const fs = require("node:fs");
const path = require("node:path");
const { validate } = require("../conformance/validates-schema-instance");
const { projectScenariosFromGherkin } = require("./projects-scenarios-from-gherkin");
const { projectTransitionsFromSemanticGraph } = require("./projects-transitions-from-semantic-graph");
const { composeCapability } = require("./composes-capability");

function validateOrThrow(instance, schemaFile, label) {
  const { valid, errors } = validate(instance, schemaFile);
  if (!valid) {
    throw new Error(`${label} failed validation against ${schemaFile}:\n${JSON.stringify(errors, null, 2)}`);
  }
}

function projectConsumerCapability(workspaceRoot) {
  const featurePath = path.join(workspaceRoot, "capability.feature");
  const semanticGraphPath = path.join(workspaceRoot, "semantic-graph.authority.json");
  const capabilityAuthorityPath = path.join(workspaceRoot, "capability.authority.json");

  for (const [label, p] of [
    ["capability.feature", featurePath],
    ["semantic-graph.authority.json", semanticGraphPath],
    ["capability.authority.json", capabilityAuthorityPath]
  ]) {
    if (!fs.existsSync(p)) throw new Error(`Missing required consumer authority file: ${label} (expected at ${p})`);
  }

  // project-scenarios
  const featureSource = fs.readFileSync(featurePath, "utf8");
  const scenarios = projectScenariosFromGherkin(featureSource);
  for (const scenario of scenarios) {
    validateOrThrow(scenario, "scenario.schema.json", `Scenario "${scenario.scenarioId}"`);
  }
  const scenariosById = Object.fromEntries(scenarios.map((s) => [s.scenarioId, s]));

  // project-transitions
  const semanticGraph = JSON.parse(fs.readFileSync(semanticGraphPath, "utf8"));
  const transitions = projectTransitionsFromSemanticGraph(semanticGraph, scenariosById);
  for (const transition of transitions) {
    validateOrThrow(transition, "scenario-transition.schema.json", `Transition "${transition.transitionId}"`);
  }

  // compose-capability
  const capabilityAuthority = JSON.parse(fs.readFileSync(capabilityAuthorityPath, "utf8"));
  const capability = composeCapability(capabilityAuthority, scenarios, transitions);
  validateOrThrow(capability, "capability.schema.json", `Capability "${capability.capabilityId}"`);

  // write projected/ artifacts
  const outDir = path.join(workspaceRoot, "projected");
  const scenariosDir = path.join(outDir, "scenarios");
  const transitionsDir = path.join(outDir, "transitions");
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(scenariosDir, { recursive: true });
  fs.mkdirSync(transitionsDir, { recursive: true });

  for (const scenario of scenarios) {
    fs.writeFileSync(
      path.join(scenariosDir, `${scenario.scenarioId}.json`),
      JSON.stringify(scenario, null, 2) + "\n",
      "utf8"
    );
  }
  for (const transition of transitions) {
    fs.writeFileSync(
      path.join(transitionsDir, `${transition.transitionId}.json`),
      JSON.stringify(transition, null, 2) + "\n",
      "utf8"
    );
  }
  fs.writeFileSync(path.join(outDir, "capability.json"), JSON.stringify(capability, null, 2) + "\n", "utf8");

  return { scenarios, transitions, capability, outDir };
}

if (require.main === module) {
  const workspaceRoot = process.argv[2];
  if (!workspaceRoot) {
    console.error("Usage: node projects-consumer-capability.js <workspace-root>");
    process.exit(1);
  }
  try {
    const result = projectConsumerCapability(path.resolve(workspaceRoot));
    console.log(
      `Projected ${result.scenarios.length} scenario(s), ${result.transitions.length} transition(s), ` +
        `1 capability into ${path.relative(process.cwd(), result.outDir)} — all validated against kernel schemas.`
    );
  } catch (error) {
    console.error(`Projection failed: ${error.message}`);
    process.exit(1);
  }
}

module.exports = { projectConsumerCapability };
