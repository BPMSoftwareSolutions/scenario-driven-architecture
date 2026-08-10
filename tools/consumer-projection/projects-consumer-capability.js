#!/usr/bin/env node
"use strict";

/**
 * Consumer capability compiler.
 *
 * The consumer authors only Gherkin and semantic authority. This compiler
 * projects structural contracts, a conformance query, expected telemetry,
 * executable target runtime mechanics, and acceptance tests. Everything under
 * the consumer's projected/ directory is disposable and reproducible.
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { AjvSchemaAdmission } = require("../../artifacts/tools/dist/adapters/contracts/ajv-schema-admission.cjs");
const { projectScenariosFromGherkin } = require("./projects-scenarios-from-gherkin");
const { projectTransitionsFromSemanticGraph } = require("./projects-transitions-from-semantic-graph");
const { composeCapability } = require("./composes-capability");
const { projectExpectedTelemetry } = require("./projects-expected-telemetry");
const { projectConsumerQuery } = require("./projects-consumer-query");
const { deriveMechanicRequirements, resolvePlatformMechanics } = require("./resolves-platform-mechanics");
const {
  renderQuery,
  renderRuntime,
  renderCli,
  renderProjectedTest,
  resolvePlatformRuntimeRef
} = require("./projects-node-consumer-application");
const {
  renderProgram,
  renderProject,
  renderDirectoryBuildProps,
  resolveAdapterProjectRef
} = require("./projects-csharp-consumer-application");
const { renderPythonProgram } = require("./projects-python-consumer-application");
const { validateProjectedMechanicalSterility } = require("./validates-projected-mechanical-sterility");

const REPO_ROOT = path.resolve(__dirname, "../..");
const schemaAdmission = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel", "schemas"));
const validate = (instance, schemaFilename) => schemaAdmission.validate(instance, schemaFilename);

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function validateOrThrow(instance, schemaFile, label) {
  const { valid, errors } = validate(instance, schemaFile);
  if (!valid) throw new Error(`${label} failed validation against ${schemaFile}:\n${JSON.stringify(errors, null, 2)}`);
}

function resolveAuthority(workspaceRoot, relativePath, label) {
  const resolved = path.resolve(workspaceRoot, relativePath);
  if (!fs.existsSync(resolved)) throw new Error(`Missing ${label}: ${resolved}`);
  return resolved;
}

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2) + "\n", "utf8");
}

function loadContractAuthorities(workspaceRoot, interfaceAuthority) {
  if (!interfaceAuthority.contractCatalog) return null;
  const catalogPath = resolveAuthority(workspaceRoot, interfaceAuthority.contractCatalog, "contract catalog authority");
  const catalog = readJson(catalogPath);
  const catalogDirectory = path.dirname(catalogPath);
  return {
    authorityType: "consumer-contract-authorities.v1",
    contracts: Object.fromEntries(Object.entries(catalog).map(([contractId, schemaRef]) => {
      const schemaPath = path.resolve(catalogDirectory, schemaRef);
      if (!fs.existsSync(schemaPath)) throw new Error(`Missing schema authority '${contractId}': ${schemaPath}`);
      const schema = readJson(schemaPath);
      return [contractId, {
        schemaRef,
        schemaId: schema.$id,
        schemaDigest: crypto.createHash("sha256").update(JSON.stringify(schema)).digest("hex"),
        schema
      }];
    }))
  };
}

function materializeTransformationAuthorities(workspaceRoot, interfaceAuthority) {
  const materialize = (binding) => {
    const reference = binding.configuration?.transformationAuthorityRef;
    if (!reference) return binding;
    const authority = readJson(resolveAuthority(workspaceRoot, reference, "semantic transformation authority"));
    validateOrThrow(authority, "semantic-transformation-authority.schema.json", "Semantic transformation authority");
    const transformation = authority.transformations.find((item) =>
      item.id === binding.configuration.transformationId);
    if (!transformation) throw new Error(`Missing transformation '${binding.configuration.transformationId}' in '${reference}'.`);
    return { ...binding, configuration: { expression: transformation.expression } };
  };
  return {
    ...interfaceAuthority,
    portBindings: interfaceAuthority.portBindings.map(materialize),
    projectionBindings: interfaceAuthority.projectionBindings.map(materialize)
  };
}

function writeProjectionManifest(outDir, authorityRefs, admittedPlatformCapabilities) {
  const files = [];
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory() && (entry.name === "bin" || entry.name === "obj")) continue;
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const content = fs.readFileSync(full);
        files.push({
          path: path.relative(outDir, full).replaceAll("\\", "/"),
          executableOrigin: "PROJECTED",
          sha256: crypto.createHash("sha256").update(content).digest("hex")
        });
      }
    }
  };
  walk(outDir);
  files.sort((left, right) => left.path.localeCompare(right.path));
  writeJson(path.join(outDir, "projection-manifest.json"), {
    projectionManifestType: "consumer-capability-projection-manifest.v1",
    generator: "scenario-driven-architecture/tools/consumer-projection",
    authorityRefs,
    admittedPlatformCapabilities: admittedPlatformCapabilities.map((capability) => capability.capabilityId),
    files
  });
}

function cleanProjectionDirectory(directory) {
  if (!fs.existsSync(directory)) return;
  try {
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    return;
  } catch (error) {
    if (error.code !== "EBUSY" && error.code !== "EPERM") throw error;
  }
  const preserveBuildOutput = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory() && (entry.name === "bin" || entry.name === "obj")) continue;
      if (entry.isDirectory()) {
        preserveBuildOutput(full);
        try { fs.rmdirSync(full); } catch (error) {
          if (error.code !== "ENOTEMPTY" && error.code !== "EBUSY" && error.code !== "EPERM") throw error;
        }
      } else {
        fs.rmSync(full, { force: true, maxRetries: 10, retryDelay: 100 });
      }
    }
  };
  preserveBuildOutput(directory);
}

function stagingDirectoryFor(finalDirectory, label) {
  return path.join(
    path.dirname(finalDirectory),
    `.${path.basename(finalDirectory)}.${label}-${process.pid}-${crypto.randomUUID()}`
  );
}

function prepareProjectionStage(finalDirectory, projectionTargets, preserveUntargeted = false) {
  const stageDirectory = stagingDirectoryFor(finalDirectory, "stage");
  if (preserveUntargeted && fs.existsSync(finalDirectory)) {
    fs.cpSync(finalDirectory, stageDirectory, {
      recursive: true,
      filter: (source) => !["bin", "obj"].includes(path.basename(source))
    });
  } else {
    fs.mkdirSync(stageDirectory, { recursive: true });
  }

  for (const sharedDirectory of ["scenarios", "transitions", "telemetry", "fixtures"]) {
    cleanProjectionDirectory(path.join(stageDirectory, sharedDirectory));
  }
  for (const projectionTarget of projectionTargets) {
    cleanProjectionDirectory(path.join(stageDirectory, projectionTarget));
  }
  const queryDirectory = path.join(stageDirectory, "query");
  for (const file of [
    "conformance-query.json",
    "platform-mechanic-resolution.json",
    ...projectionTargets.flatMap((target) => [
      `conformance-query.${target}.json`,
      `platform-mechanic-resolution.${target}.json`
    ])
  ]) {
    fs.rmSync(path.join(queryDirectory, file), { force: true });
  }
  return stageDirectory;
}

function publishProjectionStage(stageDirectory, finalDirectory) {
  const backupDirectory = stagingDirectoryFor(finalDirectory, "backup");
  const hadPreviousProjection = fs.existsSync(finalDirectory);
  if (hadPreviousProjection) fs.renameSync(finalDirectory, backupDirectory);
  try {
    fs.renameSync(stageDirectory, finalDirectory);
  } catch (error) {
    if (hadPreviousProjection && fs.existsSync(backupDirectory)) {
      fs.renameSync(backupDirectory, finalDirectory);
    }
    throw error;
  }
  cleanProjectionDirectory(backupDirectory);
}

function observeConsumerExecutableOrigin(workspaceRoot) {
  const unauthorizedFiles = [];
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === "projected") continue;
      if (entry.isDirectory() && (entry.name === "bin" || entry.name === "obj" || entry.name === "csharp-projection-build")) continue;
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(?:js|mjs|cjs|ts|tsx|cs|py|java|sh|ps1)$/.test(entry.name)) {
        unauthorizedFiles.push(path.relative(workspaceRoot, full).replaceAll("\\", "/"));
      }
    }
  };
  walk(workspaceRoot);
  return {
    originType: "consumer-executable-origin.v1",
    disposition: unauthorizedFiles.length === 0 ? "PROJECTED_ONLY" : "REJECTED",
    unauthorizedFiles
  };
}

function projectConsumerCapability(workspaceRoot, options = {}) {
  const root = path.resolve(workspaceRoot);
  const workspaceAuthority = readJson(resolveAuthority(root, "consumer-workspace.authority.json", "consumer workspace authority"));
  if (workspaceAuthority.capabilities.length !== 1) {
    throw new Error("This compiler invocation requires exactly one capability declaration per consumer workspace root.");
  }
  const declaration = workspaceAuthority.capabilities[0];
  const featureSource = fs.readFileSync(resolveAuthority(root, declaration.feature, "feature authority"), "utf8");
  const semanticGraph = readJson(resolveAuthority(root, declaration.semanticGraph, "semantic graph authority"));
  const capabilityAuthority = readJson(resolveAuthority(root, declaration.capability, "capability authority"));
  const executionAuthorities = readJson(resolveAuthority(root, declaration.executionAuthorities, "execution authority"));
  const projectionAuthorities = readJson(resolveAuthority(root, declaration.projectionAuthorities, "projection authority"));
  const interfaceAuthority = readJson(resolveAuthority(root, declaration.interfaces, "interface authority"));
  const fixtures = readJson(resolveAuthority(root, declaration.fixtures, "fixture authority"));
  const queryAuthority = readJson(resolveAuthority(root, workspaceAuthority.conformanceQuery, "conformance query authority"));
  const telemetryAuthority = readJson(resolveAuthority(root, workspaceAuthority.telemetryAuthority, "telemetry authority"));
  const platformCapabilityCatalog = readJson(
    resolveAuthority(root, workspaceAuthority.platformCapabilityCatalog, "SDA platform capability catalog")
  );
  const mandatoryMechanicProfile = readJson(path.join(
    REPO_ROOT,
    "kernel",
    "semantic-authority",
    "consumer",
    "sda-platform-mechanic-parity.semantic-authority.json"
  ));
  const executionVector = readJson(path.join(REPO_ROOT, "kernel", "contracts", "execution", "scenario-kernel-execution-vector.json"));

  validateOrThrow(workspaceAuthority, "consumer-workspace-authority.schema.json", "Consumer workspace authority");
  validateOrThrow(executionAuthorities, "consumer-execution-authorities.schema.json", "Execution authorities");
  validateOrThrow(projectionAuthorities, "consumer-projection-authorities.schema.json", "Projection authorities");
  validateOrThrow(interfaceAuthority, "consumer-interface-authority.schema.json", "Interface authority");
  const contractAuthorities = loadContractAuthorities(root, interfaceAuthority);
  const resolvedInterfaceAuthority = materializeTransformationAuthorities(root, interfaceAuthority);
  validateOrThrow(platformCapabilityCatalog, "sda-platform-capability-catalog.schema.json", "SDA platform capability catalog");
  validateOrThrow(mandatoryMechanicProfile, "sda-platform-mechanic-parity.schema.json", "Mandatory consumer mechanic profile");
  validateOrThrow(fixtures, "consumer-capability-fixtures.schema.json", "Consumer fixture authority");
  validateOrThrow(queryAuthority, "consumer-conformance-query-authority.schema.json", "Conformance query authority");
  validateOrThrow(telemetryAuthority, "consumer-telemetry-authority.schema.json", "Telemetry authority");
  const projectionTargets = options.projectionTargets ?? workspaceAuthority.projectionTargets;
  const supportedProjectionTargets = new Set(["node", "csharp", "python"]);
  for (const projectionTarget of projectionTargets) {
    if (!supportedProjectionTargets.has(projectionTarget)) {
      throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: consumer compiler has no '${projectionTarget}' target projector.`);
    }
  }
  const activePlatformCapabilityCatalog = {
    ...platformCapabilityCatalog,
    capabilities: platformCapabilityCatalog.capabilities.filter((capability) =>
      projectionTargets.includes(capability.projectionTarget))
  };
  const mechanicRequirements = deriveMechanicRequirements(resolvedInterfaceAuthority, mandatoryMechanicProfile);
  const mechanicResolutions = Object.fromEntries(projectionTargets.map((projectionTarget) => {
    const resolution = resolvePlatformMechanics({
      requirements: mechanicRequirements,
      projectionTarget,
      platformCapabilityCatalog,
      repositoryRoot: REPO_ROOT
    });
    validateOrThrow(
      resolution,
      "consumer-platform-mechanic-resolution.schema.json",
      `${projectionTarget} consumer platform mechanic resolution`
    );
    if (resolution.disposition !== "RESOLVED") {
      throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: '${projectionTarget}' ${JSON.stringify(resolution.resolutions.filter((item) => item.status === "MISSING"))}`);
    }
    return [projectionTarget, resolution];
  }));

  const scenarios = projectScenariosFromGherkin(featureSource);
  for (const scenario of scenarios) validateOrThrow(scenario, "scenario.schema.json", `Scenario '${scenario.scenarioId}'`);
  const scenariosById = Object.fromEntries(scenarios.map((scenario) => [scenario.scenarioId, scenario]));
  const transitions = projectTransitionsFromSemanticGraph(semanticGraph, scenariosById);
  for (const transition of transitions) validateOrThrow(transition, "scenario-transition.schema.json", `Transition '${transition.transitionId}'`);
  const capability = composeCapability(capabilityAuthority, scenarios, transitions);
  validateOrThrow(capability, "capability.schema.json", `Capability '${capability.capabilityId}'`);

  const expectedTelemetry = projectExpectedTelemetry(telemetryAuthority, executionVector, capability);
  const executableOrigin = observeConsumerExecutableOrigin(root);
  const queries = Object.fromEntries(projectionTargets.map((projectionTarget) => [projectionTarget, projectConsumerQuery(
    queryAuthority,
    capability,
    executionAuthorities,
    projectionAuthorities,
    resolvedInterfaceAuthority,
    contractAuthorities,
    activePlatformCapabilityCatalog,
    mechanicResolutions[projectionTarget],
    expectedTelemetry,
    executableOrigin
  )]));
  const primaryProjectionTarget = projectionTargets[0];
  const query = queries[primaryProjectionTarget];
  const mechanicResolution = mechanicResolutions[primaryProjectionTarget];

  const finalOutDir = path.join(root, "projected");
  const preserveUntargeted = options.projectionTargets !== undefined;
  const outDir = prepareProjectionStage(finalOutDir, projectionTargets, preserveUntargeted);
  let priorPlatformCapabilities = [];
  const priorManifestPath = path.join(outDir, "projection-manifest.json");
  if (preserveUntargeted && fs.existsSync(priorManifestPath)) {
    priorPlatformCapabilities = readJson(priorManifestPath).admittedPlatformCapabilities || [];
  }
  fs.rmSync(priorManifestPath, { force: true });
  try {
  const scenariosDir = path.join(outDir, "scenarios");
  const transitionsDir = path.join(outDir, "transitions");
  const queryDir = path.join(outDir, "query");
  const telemetryDir = path.join(outDir, "telemetry");
  const fixturesDir = path.join(outDir, "fixtures");
  const nodeDir = path.join(outDir, "node");
  const csharpDir = path.join(outDir, "csharp");
  const pythonDir = path.join(outDir, "python");
  const targetDirectories = [
    ...(projectionTargets.includes("node") ? [nodeDir] : []),
    ...(projectionTargets.includes("csharp") ? [csharpDir] : []),
    ...(projectionTargets.includes("python") ? [pythonDir] : [])
  ];
  for (const directory of [scenariosDir, transitionsDir, queryDir, telemetryDir, fixturesDir, ...targetDirectories]) {
    fs.mkdirSync(directory, { recursive: true });
  }

  for (const scenario of scenarios) writeJson(path.join(scenariosDir, `${scenario.scenarioId}.json`), scenario);
  for (const transition of transitions) writeJson(path.join(transitionsDir, `${transition.transitionId}.json`), transition);
  writeJson(path.join(outDir, "capability.json"), capability);
  writeJson(path.join(queryDir, "conformance-query.json"), query);
  writeJson(path.join(queryDir, "platform-mechanic-resolution.json"), mechanicResolution);
  for (const projectionTarget of projectionTargets) {
    writeJson(path.join(queryDir, `conformance-query.${projectionTarget}.json`), queries[projectionTarget]);
    writeJson(path.join(queryDir, `platform-mechanic-resolution.${projectionTarget}.json`), mechanicResolutions[projectionTarget]);
  }
  writeJson(path.join(telemetryDir, "expected-trace.json"), expectedTelemetry);
  writeJson(path.join(fixturesDir, "fixtures.json"), fixtures);
  writeJson(path.join(outDir, "application-binding.json"), {
    bindingType: "projected-consumer-application-binding.v1",
    capability: "capability.json",
    query: "query/conformance-query.json",
    fixtures: "fixtures/fixtures.json",
    mechanicalSterility: "projection-conformance.json"
  });
  for (const projectionTarget of projectionTargets) {
    writeJson(path.join(outDir, `application-binding.${projectionTarget}.json`), {
      bindingType: "projected-consumer-application-binding.v1",
      capability: "capability.json",
      query: `query/conformance-query.${projectionTarget}.json`,
      fixtures: "fixtures/fixtures.json",
      mechanicalSterility: "projection-conformance.json"
    });
  }

  if (projectionTargets.includes("node")) {
    const platformRuntimeRef = resolvePlatformRuntimeRef(nodeDir);
    fs.writeFileSync(path.join(nodeDir, "conformance-query.generated.mjs"), renderQuery(platformRuntimeRef), "utf8");
    fs.writeFileSync(path.join(nodeDir, "capability-runtime.generated.mjs"), renderRuntime(platformRuntimeRef), "utf8");
    for (const interfaceBinding of interfaceAuthority.interfaces) {
      if (interfaceBinding.kind === "cli") {
        fs.writeFileSync(
          path.join(nodeDir, `${interfaceBinding.interfaceId}.generated.mjs`),
          renderCli(platformRuntimeRef),
          "utf8"
        );
      }
    }
    fs.writeFileSync(
      path.join(nodeDir, "capability.projected.test.mjs"),
      renderProjectedTest(platformRuntimeRef),
      "utf8"
    );
  }
  if (projectionTargets.includes("csharp")) {
    const buildOutputRoot = path.relative(
      csharpDir,
      path.join(REPO_ROOT, "artifacts", "consumer-projection", "csharp-build", capability.capabilityId)
    ).replaceAll("/", "\\");
    fs.writeFileSync(path.join(csharpDir, "Program.generated.cs"), renderProgram(), "utf8");
    fs.writeFileSync(
      path.join(csharpDir, "ProjectedConsumer.generated.csproj"),
      renderProject(resolveAdapterProjectRef(csharpDir)),
      "utf8"
    );
    fs.writeFileSync(
      path.join(csharpDir, "Directory.Build.props"),
      renderDirectoryBuildProps(buildOutputRoot),
      "utf8"
    );
  }
  if (projectionTargets.includes("python")) {
    fs.writeFileSync(
      path.join(pythonDir, "consumer.generated.py"),
      renderPythonProgram(),
      "utf8"
    );
  }

  const mechanicalSterility = validateProjectedMechanicalSterility(outDir);
  validateOrThrow(
    mechanicalSterility,
    "projected-artifact-mechanical-sterility.schema.json",
    "Projected artifact mechanical sterility"
  );
  writeJson(path.join(outDir, "projection-conformance.json"), mechanicalSterility);
  if (mechanicalSterility.disposition !== "PURE_PROJECTION_CONFORMS") {
    throw new Error(
      `PROJECTED_EXECUTION_MECHANIC_VIOLATION: ${JSON.stringify(mechanicalSterility.violations)}`
    );
  }

  writeProjectionManifest(
    outDir,
    [
      declaration.feature,
      declaration.capability,
      declaration.semanticGraph,
      declaration.executionAuthorities,
      declaration.projectionAuthorities,
      declaration.interfaces,
      declaration.fixtures,
      workspaceAuthority.conformanceQuery,
      workspaceAuthority.telemetryAuthority
    ],
    [
      ...activePlatformCapabilityCatalog.capabilities,
      ...priorPlatformCapabilities
        .filter((capabilityId) => !activePlatformCapabilityCatalog.capabilities.some((item) => item.capabilityId === capabilityId))
        .map((capabilityId) => ({ capabilityId }))
    ]
  );

  if (options.failureInjection === "before-publish") {
    throw new Error("INJECTED_PROJECTION_FAILURE: before-publish");
  }
  publishProjectionStage(outDir, finalOutDir);
  return {
    scenarios,
    transitions,
    capability,
    query,
    queries,
    mechanicResolution,
    mechanicResolutions,
    expectedTelemetry,
    outDir: finalOutDir
  };
  } catch (error) {
    cleanProjectionDirectory(outDir);
    throw error;
  }
}

if (require.main === module) {
  const workspaceRoot = process.argv[2];
  if (!workspaceRoot) {
    console.error("Usage: node projects-consumer-capability.js <workspace-root> [--targets node,csharp,python]");
    process.exit(1);
  }
  try {
    const targetsArgument = process.argv.find((argument) => argument.startsWith("--targets="));
    const projectionTargets = targetsArgument
      ? targetsArgument.slice("--targets=".length).split(",").filter(Boolean)
      : undefined;
    const result = projectConsumerCapability(workspaceRoot, { projectionTargets });
    console.log(
      `Projected executable consumer capability '${result.capability.capabilityId}' with ` +
      `${result.scenarios.length} scenario(s), ${result.transitions.length} transition(s), ${Object.keys(result.queries).join("+")} runtime(s), and tests into ` +
      `${path.relative(process.cwd(), result.outDir)}.`
    );
  } catch (error) {
    console.error(`Consumer compilation failed: ${error.stack || error.message}`);
    process.exit(1);
  }
}

module.exports = {
  projectConsumerCapability,
  observeConsumerExecutableOrigin,
  prepareProjectionStage,
  publishProjectionStage
};
