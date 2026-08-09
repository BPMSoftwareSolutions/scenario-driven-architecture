"use strict";

const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { resolvePlatformMechanics } = require("../resolves-platform-mechanics");

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const CATALOG_PATH = path.join(
  REPO_ROOT,
  "kernel",
  "semantic-authority",
  "consumer",
  "sda-platform-capabilities.semantic-authority.json"
);

test("every ADMITTED consumer platform capability resolves to platform implementation and proof", () => {
  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
  assert.ok(catalog.capabilities.length > 0);
  for (const capability of catalog.capabilities) {
    assert.equal(capability.status, "ADMITTED");
    assert.ok(fs.existsSync(path.join(REPO_ROOT, capability.implementationRef)), capability.implementationRef);
    assert.ok(fs.existsSync(path.join(REPO_ROOT, capability.conformanceRef)), capability.conformanceRef);
    assert.ok(!capability.implementationRef.startsWith("examples/"), "platform mechanics cannot live in a consumer");
  }
});

test("C# physical mechanics are queryable as AVAILABLE platform capabilities", () => {
  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
  const requested = [
    ["json-reading", "representation", "sda-csharp-json-representation.v1"],
    ["json-canonicalization", "representation", "sda-csharp-json-representation.v1"],
    ["json-schema-validation", "contract-validator", "sda-csharp-json-schema-contract-validator.v1"],
    ["authority-resolution", "authority-resolver", "sda-csharp-in-memory-authority-resolver.v1"],
    ["semantic-execution", "semantic-executor", "sda-csharp-in-memory-semantic-executor.v1"],
    ["telemetry-observation", "execution-observer", "sda-csharp-in-memory-execution-observer.v1"]
  ];
  const result = resolvePlatformMechanics({
    requirements: requested.map(([mechanicId, capabilityKind, requestedCapabilityId]) => ({
      mechanicId,
      capabilityKind,
      requiredBy: "csharp-consumer-platform",
      requestedCapabilityId
    })),
    projectionTarget: "csharp",
    platformCapabilityCatalog: catalog,
    repositoryRoot: REPO_ROOT
  });

  assert.equal(result.disposition, "RESOLVED");
  assert.ok(result.resolutions.every((resolution) => resolution.status === "AVAILABLE"));
  assert.deepEqual(
    result.resolutions.map((resolution) => resolution.provider),
    [
      "ScenarioKernel.Adapters.Json",
      "ScenarioKernel.Adapters.Json",
      "ScenarioKernel.Adapters.Schema",
      "ScenarioKernel.Adapters.InMemory",
      "ScenarioKernel.Adapters.InMemory",
      "ScenarioKernel.Adapters.Telemetry"
    ]
  );
});

test("a missing implementation reference makes an otherwise declared capability unavailable", () => {
  const result = resolvePlatformMechanics({
    requirements: [{
      mechanicId: "json-reading",
      capabilityKind: "representation",
      requiredBy: "csharp-consumer-platform",
      requestedCapabilityId: "unproven-json"
    }],
    projectionTarget: "csharp",
    platformCapabilityCatalog: {
      capabilities: [{
        capabilityId: "unproven-json",
        kind: "representation",
        status: "ADMITTED",
        projectionTarget: "csharp",
        provider: "Missing.Provider",
        providesMechanics: ["json-reading"],
        implementationRef: "missing/implementation.cs",
        conformanceRef: "missing/conformance.cs"
      }]
    },
    repositoryRoot: REPO_ROOT
  });

  assert.equal(result.disposition, "MISSING");
  assert.equal(result.resolutions[0].reason, "IMPLEMENTATION_EVIDENCE_MISSING");
});
