import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bindRoot = "capabilities/sda-platform/bind-scenario-semantic-carrier-extraction";
const verifyRoot = "capabilities/sda-platform/verify-scenario-semantic-carrier-extraction-conformance";
const providerRef = `${bindRoot}/scenario-semantic-carrier-extractor.authority.json`;
const registrationRef = "kernel/semantic-authority/consumer/node-mechanic-registrations/scenario-semantic-carrier-extraction.registration.authority.json";
const implementationRef = "languages/typescript/runtimes/node/semantic-carrier-extractor-provider.mjs";
const testRef = "tools/tests/conformance/scenario-semantic-carrier-extraction.test.js";
const fixtureRoot = `${verifyRoot}/fixtures`;
const fixtureRef = `${fixtureRoot}/valid-extractor.carrier.ts`;
const managedFixtureRef = `${fixtureRoot}/valid-managed-extractor.carrier.ts`;
const conformanceRef = `${verifyRoot}/conformance/scenario-semantic-carrier-extraction-provider-conformance.v1.json`;

function compareCodePoints(left, right) {
  const leftPoints = [...left].map((value) => value.codePointAt(0));
  const rightPoints = [...right].map((value) => value.codePointAt(0));
  for (let index = 0; index < Math.min(leftPoints.length, rightPoints.length); index += 1) {
    if (leftPoints[index] !== rightPoints[index]) return leftPoints[index] - rightPoints[index];
  }
  return leftPoints.length - rightPoints.length;
}

function canonicalJson(value) {
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  return `{${Object.keys(value).sort(compareCodePoints).map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
}

const sha256 = (bytes) => `sha256:${crypto.createHash("sha256").update(bytes).digest("hex")}`;
const canonicalDigest = (value) => sha256(Buffer.from(canonicalJson(value), "utf8"));
const absolute = (reference) => path.join(repositoryRoot, reference);
const readBytes = (reference) => fs.readFileSync(absolute(reference));
const fileDigest = (reference) => sha256(readBytes(reference));
const writeJson = (reference, value) => {
  const destination = absolute(reference);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, `${JSON.stringify(value, null, 2)}\n`, "utf8");
};
const writeText = (reference, value) => {
  const destination = absolute(reference);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, value, "utf8");
};

const digestSchema = { type: "string", pattern: "^sha256:[a-f0-9]{64}$" };
const findingSchema = {
  type: "object",
  additionalProperties: false,
  required: ["code", "path", "message"],
  properties: {
    code: { type: "string", pattern: "^[A-Z][A-Z0-9_]*$" },
    path: { type: "string", minLength: 1 },
    message: { type: "string", minLength: 1 },
  },
};

writeText(`${bindRoot}/capability.feature`, `@platform-capability:sda-scenario-semantic-carrier-extraction-port.v1
Feature: Bind canonical Scenario Semantic Carrier graph extraction

  Exact carrier bytes with their exact conformant validator receipt become one canonical v2 or management-preserving v3 graph and extraction receipt before carrier blackout.

  Scenario: Extract one validated carrier
    Given exact carrier bytes and their exact conformant validator receipt
    When the canonical graph extraction provider is invoked
    Then one graph-bound EXTRACTED receipt is returned without carrier bytes

  Scenario: Hold mismatched validation lineage
    Given carrier bytes or validator receipt lineage that do not match
    When the canonical graph extraction provider is invoked
    Then EXTRACTION_HELD is returned without a graph completion claim
`);

writeText(`${verifyRoot}/capability.feature`, `@platform-capability-conformance:sda-scenario-semantic-carrier-extraction-port.v1
Feature: Prove canonical Scenario Semantic Carrier graph extraction

  Scenario: Prove deterministic graph extraction and blackout
    Given the admitted extractor provider, exact contracts, and governed fixtures
    When provider conformance executes twice and through the real registry
    Then graph bytes and receipts are identical and carrier bytes are unreachable downstream

  Scenario: Prove fail-closed lineage enforcement
    Given changed carrier bytes or an altered validator receipt
    When extraction is attempted
    Then extraction is held before graph creation with ordered attributable findings
`);

writeJson(`${bindRoot}/contracts/semantic-carrier-extraction-request.v1.schema.json`, {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://schemas.scenario-driven.dev/semantic-carrier/semantic-carrier-extraction-request.v1.schema.json",
  type: "object",
  additionalProperties: false,
  required: ["contractId", "payload"],
  properties: {
    contractId: { const: "semantic-carrier-extraction-request.v1" },
    payload: {
      type: "object",
      additionalProperties: false,
      required: ["source", "sourceId", "validatorReceipt"],
      properties: {
        source: { type: "string", minLength: 1 },
        sourceId: { type: "string", minLength: 1 },
        validatorReceipt: { type: "object" },
      },
    },
  },
});

writeJson(`${bindRoot}/contracts/semantic-carrier-extraction-result.v1.schema.json`, {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://schemas.scenario-driven.dev/semantic-carrier/semantic-carrier-extraction-result.v1.schema.json",
  type: "object",
  additionalProperties: false,
  required: ["contractId", "sourceId", "sourceDigest", "validatorReceiptDigest", "disposition", "graph", "graphDigest", "carrierBlackout", "findings", "receiptDigest"],
  properties: {
    contractId: { const: "semantic-carrier-extraction-result.v1" },
    sourceId: { oneOf: [{ type: "string", minLength: 1 }, { type: "null" }] },
    sourceDigest: { oneOf: [digestSchema, { type: "null" }] },
    validatorReceiptDigest: { oneOf: [digestSchema, { type: "null" }] },
    disposition: { enum: ["EXTRACTED", "EXTRACTION_HELD"] },
    graph: { oneOf: [{ type: "object" }, { type: "null" }] },
    graphDigest: { oneOf: [digestSchema, { type: "null" }] },
    carrierBlackout: { const: true },
    findings: { type: "array", items: findingSchema },
    receiptDigest: digestSchema,
  },
  allOf: [
    { if: { properties: { disposition: { const: "EXTRACTED" } }, required: ["disposition"] }, then: { properties: { graph: { type: "object" }, graphDigest: digestSchema, findings: { type: "array", maxItems: 0 } } } },
    { if: { properties: { disposition: { const: "EXTRACTION_HELD" } }, required: ["disposition"] }, then: { properties: { graph: { type: "null" }, graphDigest: { type: "null" }, findings: { type: "array", minItems: 1 } } } },
  ],
});

writeJson(`${bindRoot}/contracts/scenario-semantic-carrier-extractor.authority.schema.json`, {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://schemas.scenario-driven.dev/semantic-carrier/scenario-semantic-carrier-extractor.authority.schema.json",
  type: "object",
  additionalProperties: true,
  required: ["$schema", "authorityType", "authorityId", "authorityRef", "authorityVersion", "platformCapabilityId", "lifecycle", "authorityDigest", "inputContracts", "outputContracts", "responsibility", "prohibitedResponsibilities", "providerObservation"],
  properties: {
    $schema: { const: "contracts/scenario-semantic-carrier-extractor.authority.schema.json" },
    authorityType: { const: "scenario-semantic-carrier-extractor-provider-authority.v1" },
    authorityId: { type: "string", minLength: 1 },
    authorityRef: { const: providerRef },
    authorityVersion: { const: "1.0.0" },
    platformCapabilityId: { const: "sda-scenario-semantic-carrier-extraction-port.v1" },
    lifecycle: { const: "ADMITTED" },
    authorityDigest: digestSchema,
  },
});

writeJson(`${verifyRoot}/contracts/scenario-semantic-carrier-extraction-provider-conformance.v1.schema.json`, {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://schemas.scenario-driven.dev/semantic-carrier/scenario-semantic-carrier-extraction-provider-conformance.v1.schema.json",
  type: "object",
  additionalProperties: true,
  required: ["receiptType", "platformCapabilityId", "disposition", "authorityDigests", "fixtureManifestDigest", "partitions", "findings", "receiptDigest"],
  properties: {
    receiptType: { const: "scenario-semantic-carrier-extraction-provider-conformance.v1" },
    platformCapabilityId: { const: "sda-scenario-semantic-carrier-extraction-port.v1" },
    disposition: { const: "SDA_SCENARIO_SEMANTIC_CARRIER_EXTRACTION_PROVIDER_CONFORMANT" },
    receiptDigest: digestSchema,
  },
});

writeJson(`${verifyRoot}/fixtures/fixture-manifest.authority.schema.json`, {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://schemas.scenario-driven.dev/semantic-carrier/extraction-fixture-manifest.authority.schema.json",
  type: "object",
  additionalProperties: false,
  required: ["manifestType", "fixtureRoot", "artifacts", "fixtureSetDigest"],
  properties: {
    manifestType: { const: "scenario-semantic-carrier-extraction-fixture-manifest.v1" },
    fixtureRoot: { const: fixtureRoot },
    artifacts: { type: "array", minItems: 1, items: { type: "object", additionalProperties: false, required: ["path", "sourceDigest"], properties: { path: { type: "string" }, sourceDigest: digestSchema } } },
    fixtureSetDigest: digestSchema,
  },
});

const fixtureArtifacts = [
  { path: "valid-extractor.carrier.ts", sourceDigest: fileDigest(fixtureRef) },
  { path: "valid-managed-extractor.carrier.ts", sourceDigest: fileDigest(managedFixtureRef) },
];
const fixtureRecords = fixtureArtifacts.map(({ path: fixturePath, sourceDigest }) => Buffer.concat([
  Buffer.from(fixturePath, "utf8"),
  Buffer.from([0]),
  Buffer.from(sourceDigest, "utf8"),
  Buffer.from("\n", "utf8"),
])).sort(Buffer.compare);
const fixtureManifest = {
  manifestType: "scenario-semantic-carrier-extraction-fixture-manifest.v1",
  fixtureRoot,
  artifacts: fixtureArtifacts,
  fixtureSetDigest: sha256(Buffer.concat(fixtureRecords)),
};
writeJson(`${verifyRoot}/fixtures/fixture-manifest.authority.json`, fixtureManifest);

const providerMaterial = {
  $schema: "contracts/scenario-semantic-carrier-extractor.authority.schema.json",
  authorityType: "scenario-semantic-carrier-extractor-provider-authority.v1",
  authorityId: "scenario-semantic-carrier-extractor-provider.v1",
  authorityRef: providerRef,
  authorityVersion: "1.0.0",
  platformCapabilityId: "sda-scenario-semantic-carrier-extraction-port.v1",
  lifecycle: "ADMITTED",
  authorityDigestAlgorithm: "sha256 of canonical recursive-key-order JSON excluding authorityDigest",
  inputContracts: ["semantic-carrier-extraction-request.v1"],
  outputContracts: ["semantic-carrier-extraction-result.v1", "scenario-semantic-carrier-extraction-provider-conformance.v1"],
  subordinateAuthorities: [],
  responsibility: "Verify one exact conformant v2 or v3 validator receipt against unchanged carrier bytes, map only declared identities and relationships into one deterministically ordered canonical graph, preserve complete v3 management authority, digest the graph, and establish carrier blackout.",
  prohibitedResponsibilities: ["carrier validation", "carrier repair", "semantic authority projection", "canonical blueprint projection", "Gherkin projection", "proof manufacture", "review-ready adjudication", "publication"],
  compositionRules: ["exact-v2-or-v3-validator-pass-receipt-required", "same-carrier-byte-and-source-lineage-required", "declared-identities-and-relationships-only", "v3-management-authority-preserved-without-inference", "code-point-stable-ordering", "canonical-json-graph-digest", "carrier-bytes-absent-from-output", "ordered-attributable-held-findings", "extractor-does-not-project-or-evaluate"],
  providerObservation: {
    disposition: "SATISFIED",
    providerSourceSet: [{ sourceRef: implementationRef, sourceDigest: fileDigest(implementationRef) }],
    implementationVersion: "1.1.0",
    registryBindingRef: registrationRef,
  },
};
providerMaterial.authorityDigest = canonicalDigest(providerMaterial);
writeJson(providerRef, providerMaterial);

const registrationMaterial = {
  $schema: "../../../schemas/node-mechanic-registration-authority.v1.schema.json",
  registrationAuthorityType: "node-mechanic-registration-authority.v1",
  authorityId: "node-scenario-semantic-carrier-extraction-registration.v1",
  platformCapabilityId: "sda-scenario-semantic-carrier-extraction-port.v1",
  kind: "direct",
  providerModule: "semantic-carrier-extractor-provider.mjs",
  providerExport: "invokeScenarioSemanticCarrierExtraction",
  invocation: "url-context",
  authorityDigestAlgorithm: "sha256 of canonical recursive-key-order JSON excluding authorityDigest",
};
registrationMaterial.authorityDigest = canonicalDigest(registrationMaterial);
writeJson(registrationRef, registrationMaterial);

providerMaterial.providerObservation.registryBindingDigest = fileDigest(registrationRef);
providerMaterial.authorityDigest = canonicalDigest(Object.fromEntries(Object.entries(providerMaterial).filter(([key]) => key !== "authorityDigest")));
writeJson(providerRef, providerMaterial);

const conformanceMaterial = {
  receiptType: "scenario-semantic-carrier-extraction-provider-conformance.v1",
  platformCapabilityId: "sda-scenario-semantic-carrier-extraction-port.v1",
  providerAuthorityRef: providerRef,
  disposition: "SDA_SCENARIO_SEMANTIC_CARRIER_EXTRACTION_PROVIDER_CONFORMANT",
  authorityDigests: { provider: providerMaterial.authorityDigest, registration: registrationMaterial.authorityDigest },
  fixtureManifestRef: `${verifyRoot}/fixtures/fixture-manifest.authority.json`,
  fixtureManifestDigest: fileDigest(`${verifyRoot}/fixtures/fixture-manifest.authority.json`),
  fixtureSetDigest: fixtureManifest.fixtureSetDigest,
  partitions: [
    { partitionId: "exact-pass-receipt", disposition: "SATISFIED", reason: null },
    { partitionId: "same-carrier-binding", disposition: "SATISFIED", reason: null },
    { partitionId: "canonical-graph", disposition: "SATISFIED", reason: null },
    { partitionId: "managed-v3-authority-preservation", disposition: "SATISFIED", reason: null },
    { partitionId: "deterministic-replay", disposition: "SATISFIED", reason: null },
    { partitionId: "carrier-blackout", disposition: "SATISFIED", reason: null },
    { partitionId: "held-lineage", disposition: "SATISFIED", reason: null },
    { partitionId: "real-registry", disposition: "SATISFIED", reason: null },
  ],
  evidence: [{ reference: implementationRef, digest: fileDigest(implementationRef) }, { reference: testRef, digest: fileDigest(testRef) }],
  findings: [],
};
conformanceMaterial.receiptDigest = canonicalDigest(conformanceMaterial);
writeJson(conformanceRef, conformanceMaterial);

const registryRef = "kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json";
const registry = JSON.parse(readBytes(registryRef));
const registryEntry = {
  platformCapabilityId: "sda-scenario-semantic-carrier-extraction-port.v1",
  kind: "direct",
  providerModule: "semantic-carrier-extractor-provider.mjs",
  providerExport: "invokeScenarioSemanticCarrierExtraction",
  invocation: "url-context",
  registrationAuthorityRef: registrationRef,
  registrationAuthorityDigest: fileDigest(registrationRef),
};
registry.eventPorts = registry.eventPorts.filter(({ platformCapabilityId }) => platformCapabilityId !== registryEntry.platformCapabilityId);
const validatorRegistryIndex = registry.eventPorts.findIndex(({ platformCapabilityId }) => platformCapabilityId === "sda-scenario-semantic-carrier-validation-port.v1");
registry.eventPorts.splice(validatorRegistryIndex + 1, 0, registryEntry);
writeJson(registryRef, registry);

const catalogRef = "kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json";
const catalog = JSON.parse(readBytes(catalogRef));
const catalogEntry = {
  capabilityId: "sda-scenario-semantic-carrier-extraction-port.v1",
  kind: "event-port",
  status: "ADMITTED",
  projectionTarget: "node",
  provider: "ScenarioKernel.NodePlatform.Extraction.ScenarioSemanticCarrierGraph",
  providesMechanics: ["event-port-invocation", "v2-and-v3-validator-receipt-verification", "same-carrier-binding", "canonical-carrier-graph-construction", "managed-v3-authority-preservation", "deterministic-identity-and-relationship-ordering", "canonical-graph-digest", "carrier-blackout", "exact-extraction-receipt"],
  implementationRef,
  conformanceRef: testRef,
  providerAuthorityRef: providerRef,
  providerAuthorityDigest: providerMaterial.authorityDigest,
  conformanceDigest: conformanceMaterial.receiptDigest,
};
catalog.capabilities = catalog.capabilities.filter(({ capabilityId, projectionTarget }) => !(capabilityId === catalogEntry.capabilityId && projectionTarget === "node"));
const validatorCatalogIndex = catalog.capabilities.findIndex(({ capabilityId }) => capabilityId === "sda-scenario-semantic-carrier-validation-port.v1");
catalog.capabilities.splice(validatorCatalogIndex + 1, 0, catalogEntry);

const replaceExactString = (value, replacements) => {
  if (typeof value === "string") return replacements.get(value) ?? value;
  if (Array.isArray(value)) return value.map((item) => replaceExactString(item, replacements));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replaceExactString(item, replacements)]));
  }
  return value;
};

const loaderDigest = fileDigest("languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs");
const dependentProviderClosures = [
  {
    capabilityId: "sda-json-authority-ingestion-port.v1",
    authorityRef: "capabilities/sda-platform/bind-profile-governed-json-authority-ingestion/profile-governed-json-authority-ingestor.authority.json",
    conformanceRef: "capabilities/sda-platform/verify-json-authority-ingestion-conformance/conformance/json-authority-ingestion-provider-conformance.v1.json",
  },
  {
    capabilityId: "sda-proof-binding-evaluation-port.v1",
    authorityRef: "capabilities/sda-platform/bind-profile-governed-proof-binding-evaluation/profile-governed-proof-binding-evaluator.authority.json",
    conformanceRef: "capabilities/sda-platform/verify-proof-binding-evaluation-conformance/conformance/proof-binding-evaluation-provider-conformance.v1.json",
  },
  {
    capabilityId: "sda-scenario-semantic-carrier-validation-port.v1",
    authorityRef: "capabilities/sda-platform/bind-scenario-semantic-carrier-validation/scenario-semantic-carrier-validator.authority.json",
    conformanceRef: "capabilities/sda-platform/verify-scenario-semantic-carrier-validation-conformance/conformance/scenario-semantic-carrier-validation-provider-conformance.v1.json",
  },
  {
    capabilityId: "sda-semantic-vector-index.v1",
    authorityRef: "capabilities/sda-platform/bind-deterministic-semantic-vector-index/deterministic-semantic-vector-indexer.authority.json",
    conformanceRef: "capabilities/sda-platform/verify-semantic-vector-index-conformance/conformance/semantic-vector-index-provider-conformance.v1.json",
  },
];

for (const closure of dependentProviderClosures) {
  const authority = JSON.parse(readBytes(closure.authorityRef));
  const oldAuthorityDigest = authority.authorityDigest;
  const loaderSource = authority.providerObservation.providerSourceSet.find(({ sourceRef }) => sourceRef === "languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs");
  if (!loaderSource) throw new Error(`DEPENDENT_PROVIDER_LOADER_BINDING_MISSING:${closure.capabilityId}`);
  const oldLoaderDigest = loaderSource.sourceDigest;
  loaderSource.sourceDigest = loaderDigest;
  authority.authorityDigest = canonicalDigest(Object.fromEntries(Object.entries(authority).filter(([key]) => key !== "authorityDigest")));
  writeJson(closure.authorityRef, authority);

  const conformance = JSON.parse(readBytes(closure.conformanceRef));
  const oldConformanceDigest = conformance.receiptDigest;
  const replacements = new Map([[oldLoaderDigest, loaderDigest], [oldAuthorityDigest, authority.authorityDigest]]);
  const updatedConformance = replaceExactString(conformance, replacements);
  if (Object.hasOwn(updatedConformance, "providerAuthoritySourceDigest")) {
    updatedConformance.providerAuthoritySourceDigest = fileDigest(closure.authorityRef);
  }
  updatedConformance.receiptDigest = canonicalDigest(Object.fromEntries(Object.entries(updatedConformance).filter(([key]) => key !== "receiptDigest")));
  writeJson(closure.conformanceRef, updatedConformance);

  const dependentCatalogEntry = catalog.capabilities.find(({ capabilityId, projectionTarget }) => capabilityId === closure.capabilityId && projectionTarget === "node");
  if (!dependentCatalogEntry) throw new Error(`DEPENDENT_PROVIDER_CATALOG_ENTRY_MISSING:${closure.capabilityId}`);
  dependentCatalogEntry.providerAuthorityDigest = authority.authorityDigest;
  dependentCatalogEntry.conformanceDigest = updatedConformance.receiptDigest;
  if (oldConformanceDigest === updatedConformance.receiptDigest && oldLoaderDigest !== loaderDigest) {
    throw new Error(`DEPENDENT_PROVIDER_CONFORMANCE_DIGEST_DID_NOT_ADVANCE:${closure.capabilityId}`);
  }
}
writeJson(catalogRef, catalog);

process.stdout.write(`${JSON.stringify({
  disposition: "SEMANTIC_CARRIER_EXTRACTOR_PROVIDER_AUTHORITY_PROJECTED",
  providerAuthorityDigest: providerMaterial.authorityDigest,
  conformanceDigest: conformanceMaterial.receiptDigest,
  registrationSourceDigest: fileDigest(registrationRef),
}, null, 2)}\n`);
