"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { parseAnnotatedGherkin } = require("../consumer-projection/parses-annotated-gherkin");
const { projectScenariosFromGherkin } = require("../consumer-projection/projects-scenarios-from-gherkin");
const { projectTransitionsFromSemanticGraph } = require("../consumer-projection/projects-transitions-from-semantic-graph");
const {
  ConsumerWorkspace,
  CapabilityAuthority,
  FeatureIntent,
  FeatureScenarioIntent,
  ScenarioAuthority,
  TransitionAuthority,
  ExecutionAuthority,
  ProjectionAuthority,
  TelemetryAuthority
} = require("./semantic-objects");

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function resolveRequired(root, relativePath, label) {
  const resolved = path.resolve(root, relativePath);
  if (!fs.existsSync(resolved)) throw new Error(`Missing ${label}: ${resolved}`);
  return resolved;
}

function scenarioAuthority(projected) {
  return new ScenarioAuthority(projected);
}

function transitionAuthority(projected) {
  return new TransitionAuthority({
    transitionId: projected.transitionId,
    from: {
      scenarioId: projected.from.scenarioId,
      semanticStateId: projected.from.outcomeId,
      contract: { contractId: projected.from.contractId }
    },
    to: {
      scenarioId: projected.to.scenarioId,
      semanticStateId: projected.to.inputId,
      contract: { contractId: projected.to.contractId }
    },
    bindingAuthorityId: projected.bindingAuthorityId,
    semanticProgress: projected.semanticProgress
  });
}

/**
 * File I/O is deliberately isolated here. The returned object graph has no
 * knowledge of paths, JSON, or storage layout.
 */
class FileSystemAuthorityRepository {
  loadConsumerWorkspace(location, { observations = [] } = {}) {
    const workspaceRoot = path.resolve(location);
    const manifestPath = resolveRequired(
      workspaceRoot,
      "consumer-workspace.authority.json",
      "consumer workspace authority"
    );
    const manifest = readJson(manifestPath);
    const kernelPath = resolveRequired(workspaceRoot, manifest.kernel.executionVector, "kernel execution vector");
    const executionVector = readJson(kernelPath);

    const capabilities = manifest.capabilities.map((declaration) =>
      this.loadCapability(workspaceRoot, declaration, executionVector, observations)
    );

    return new ConsumerWorkspace({
      id: manifest.consumerId,
      kernel: {
        specificationId: manifest.kernel.specificationId,
        version: manifest.kernel.version,
        executionVectorId: executionVector.vectorType
      },
      governance: manifest.governance,
      capabilities
    });
  }

  loadCapability(workspaceRoot, declaration, executionVector, observations) {
    const featureSource = fs.readFileSync(
      resolveRequired(workspaceRoot, declaration.feature, "feature intent"),
      "utf8"
    );
    const capabilityDeclaration = readJson(
      resolveRequired(workspaceRoot, declaration.capability, "capability authority")
    );
    const semanticGraph = readJson(
      resolveRequired(workspaceRoot, declaration.semanticGraph, "semantic graph authority")
    );
    const executionAuthorityDocument = readJson(
      resolveRequired(workspaceRoot, declaration.executionAuthorities, "execution authorities")
    );
    const projectionAuthorityDocument = readJson(
      resolveRequired(workspaceRoot, declaration.projectionAuthorities, "projection authorities")
    );

    const projectedScenarios = projectScenariosFromGherkin(featureSource);
    const projectedById = Object.fromEntries(projectedScenarios.map((scenario) => [scenario.scenarioId, scenario]));
    const projectedTransitions = projectTransitionsFromSemanticGraph(semanticGraph, projectedById);
    const parsedFeature = parseAnnotatedGherkin(featureSource);
    const capabilityObservations = Array.isArray(observations)
      ? observations
      : (observations[capabilityDeclaration.capabilityId] || []);

    const featureScenarios = parsedFeature.map((scenario) => new FeatureScenarioIntent({
      scenarioId: scenario.tags.scenario,
      inputId: scenario.tags.input,
      eventId: scenario.tags.event,
      outcomeId: scenario.tags.outcome,
      gherkin: { given: scenario.given, when: scenario.when, then: scenario.then }
    }));

    return new CapabilityAuthority({
      id: capabilityDeclaration.capabilityId,
      feature: new FeatureIntent({
        featureId: declaration.featureId || `${capabilityDeclaration.capabilityId}.feature`,
        userStory: capabilityDeclaration.userStory,
        scenarios: featureScenarios
      }),
      rootScenarioId: capabilityDeclaration.rootScenarioId,
      scenarios: projectedScenarios.map(scenarioAuthority),
      transitions: projectedTransitions.map(transitionAuthority),
      executionAuthorities: executionAuthorityDocument.executionAuthorities.map(
        (authority) => new ExecutionAuthority(authority)
      ),
      projectionAuthorities: projectionAuthorityDocument.projectionAuthorities.map(
        (authority) => new ProjectionAuthority(authority)
      ),
      telemetry: new TelemetryAuthority({
        executionVector,
        observations: capabilityObservations.filter((observation) => projectedById[observation.scenarioId])
      })
    });
  }
}

module.exports = { FileSystemAuthorityRepository };
