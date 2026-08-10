"use strict";

const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const crypto = require("node:crypto");
const { resolvePlatformMechanics } = require("../resolves-platform-mechanics");
const { resolveLanguageMechanicProfiles } = require("../observes-language-mechanic-profiles");
const { AjvSchemaAdmission } = require("../../../artifacts/tools/dist/adapters/contracts/ajv-schema-admission.cjs");
const { consumerPlatformInputDigest } = require("../computes-consumer-platform-input-digest");
const {
  computeAdmissionInputDigest,
  admissionArtifactIsCurrent
} = require("../../../artifacts/tools/dist/adapters/conformance/admission-input-digest.cjs");

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const schemaAdmission = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel", "schemas"));
const validate = (instance, schemaFilename) => schemaAdmission.validate(instance, schemaFilename);
const CATALOG_PATH = path.join(
  REPO_ROOT,
  "kernel",
  "semantic-authority",
  "consumer",
  "sda-platform-capabilities.semantic-authority.json"
);
const PARITY_PATH = path.join(
  REPO_ROOT,
  "kernel",
  "semantic-authority",
  "consumer",
  "sda-platform-mechanic-parity.semantic-authority.json"
);

const ACTIVE_LANGUAGES = ["csharp", "go", "java", "node", "python"];
const ADMITTED_LANGUAGES = ["csharp", "go", "java", "node", "python"];
const CONSUMER_READY_LANGUAGES = ["csharp", "go", "java", "node", "python"];

function discoverBindings() {
  const languagesRoot = path.join(REPO_ROOT, "languages");
  return fs.readdirSync(languagesRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(languagesRoot, entry.name, "binding", `scenario-kernel-${entry.name}.binding.json`))
    .filter((bindingPath) => fs.existsSync(bindingPath))
    .map((bindingPath) => JSON.parse(fs.readFileSync(bindingPath, "utf8")));
}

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

test("every active language has the canonical admitted platform mechanic floor", () => {
  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
  const parity = JSON.parse(fs.readFileSync(PARITY_PATH, "utf8"));
  const validation = validate(parity, "sda-platform-mechanic-parity.schema.json");
  assert.equal(validation.valid, true, JSON.stringify(validation.errors, null, 2));

  const activeLanguages = discoverBindings()
    .filter((binding) => parity.appliesToBindingStatuses.includes(binding.status))
    .map((binding) => binding.language)
    .sort();
  assert.deepEqual(activeLanguages, ACTIVE_LANGUAGES);

  for (const language of activeLanguages) {
    const capabilities = catalog.capabilities.filter((capability) =>
      capability.projectionTarget === language && capability.status === "ADMITTED");
    const mechanics = new Set(capabilities.flatMap((capability) => capability.providesMechanics));
    assert.deepEqual(
      parity.requiredMechanics.filter((mechanic) => !mechanics.has(mechanic)),
      [],
      `${language} is missing its mandatory platform mechanic floor`
    );
  }
});

test("language mechanic profile resolution separates kernel admission from consumer closure", () => {
  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
  const consumerObservations = Object.fromEntries(ACTIVE_LANGUAGES.map((language) => [language, {
    conforming: true,
    proofInputDigest: consumerPlatformInputDigest(language, catalog)
  }]));
  const result = resolveLanguageMechanicProfiles({
    catalog,
    consumerObservations,
    admissionResolver: () => "ADMITTED"
  });
  assert.equal(result.profileId, "sda-consumer-mandatory-mechanics.v1");
  assert.deepEqual(
    result.languages.map(({ language, required, resolved, disposition }) => ({ language, required, resolved, disposition })),
    [
      { language: "csharp", required: 13, resolved: 13, disposition: "COMPLETE" },
      { language: "go", required: 13, resolved: 13, disposition: "COMPLETE" },
      { language: "java", required: 13, resolved: 13, disposition: "COMPLETE" },
      { language: "node", required: 13, resolved: 13, disposition: "COMPLETE" },
      { language: "python", required: 13, resolved: 13, disposition: "COMPLETE" }
    ]
  );
  assert.deepEqual(
    result.languages.filter((language) => language.kernelAdmission === "ADMITTED").map((language) => language.language),
    ADMITTED_LANGUAGES
  );
  assert.deepEqual(
    result.languages
      .filter((language) => language.kernelAdmission === "ADMITTED" && language.disposition === "COMPLETE")
      .map((language) => language.language),
    CONSUMER_READY_LANGUAGES
  );
});

test("consumer readiness rejects an admission artifact when its proof inputs change", () => {
  const binding = discoverBindings().find((languageBinding) => languageBinding.language === "java");
  const obligation = { language: binding.language, binding };
  const artifact = { proofInputDigest: computeAdmissionInputDigest(REPO_ROOT, obligation) };
  assert.equal(admissionArtifactIsCurrent(REPO_ROOT, obligation, artifact), true);
  assert.equal(
    admissionArtifactIsCurrent(
      REPO_ROOT,
      { language: binding.language, binding: { ...binding, name: `${binding.name} stale mutation` } },
      artifact
    ),
    false
  );
});

test("an active language with one missing mandatory mechanic is INCOMPLETE", () => {
  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
  for (const capability of catalog.capabilities.filter((item) => item.projectionTarget === "csharp")) {
    capability.providesMechanics = capability.providesMechanics.filter((mechanic) => mechanic !== "interface-delivery");
  }
  const consumerObservations = Object.fromEntries(ACTIVE_LANGUAGES.map((language) => [language, {
    conforming: true,
    proofInputDigest: consumerPlatformInputDigest(language, catalog)
  }]));
  const result = resolveLanguageMechanicProfiles({ catalog, consumerObservations });
  const csharp = result.languages.find((language) => language.language === "csharp");
  assert.equal(csharp.disposition, "INCOMPLETE");
  assert.equal(csharp.resolved, 12);
  assert.deepEqual(csharp.missing, ["interface-delivery"]);
});

test("Node mandatory consumer mechanics execute generic document, schema, projection, and delivery behavior", async () => {
  const platformUrl = pathToFileURL(path.join(REPO_ROOT, "languages", "node", "platform", "admitted-consumer-platform.mjs"));
  const { platformMechanics } = await import(platformUrl.href);
  assert.equal(platformMechanics.canonicalize({ z: 1, a: { y: 2 } }), '{"a":{"y":2},"z":1}');
  const value = { value: "accepted" };
  assert.equal(platformMechanics.admitSchema({
    type: "object",
    required: ["value"],
    additionalProperties: false,
    properties: { value: { type: "string", minLength: 1 } }
  }, value), value);
  assert.deepEqual(platformMechanics.projectTransition({ output: { next: 1 } }, value), { next: 1 });
  assert.deepEqual(platformMechanics.projectRuntime({ scenario: "authority" }), { scenario: "authority" });
  assert.equal(await platformMechanics.deliverInterface('{"value":1}', (input) => ({ result: input.value + 1 })), '{"result":2}');
  let delivered = "";
  platformMechanics.deliverArtifact({ result: 2 }, { write: (text) => { delivered += text; } });
  assert.equal(delivered, '{"result":2}\n');
  assert.throws(() => platformMechanics.admitSchema({ $ref: "other.v1" }, {}), /MISSING_SDA_PLATFORM_CAPABILITY/);

  const schema = {
    $id: "https://example.test/value.v1.schema.json",
    type: "object",
    required: ["value"],
    additionalProperties: false,
    properties: { value: { type: "string", minLength: 1 } }
  };
  const contractAdmission = platformMechanics.createContractAdmission({
    contracts: {
      "value.v1": {
        schemaRef: "value.schema.json",
        schemaId: schema.$id,
        schemaDigest: crypto.createHash("sha256").update(JSON.stringify(schema)).digest("hex"),
        schema
      }
    }
  });
  assert.deepEqual(await contractAdmission({ contractId: "value.v1" }, { value: "accepted" }), { value: "accepted" });
  await assert.rejects(contractAdmission({ contractId: "value.v1" }, { value: "" }), /CONTRACT_ADMISSION_FAILED/);
});

test("no active language is omitted from admitted platform parity", () => {
  const parity = JSON.parse(fs.readFileSync(PARITY_PATH, "utf8"));
  const inactiveLanguages = discoverBindings()
    .filter((binding) => !parity.appliesToBindingStatuses.includes(binding.status))
    .map((binding) => binding.language);
  assert.deepEqual(inactiveLanguages, []);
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
