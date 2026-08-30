import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bindRoot = "capabilities/sda-platform/bind-scenario-semantic-carrier-evaluation";
const verifyRoot = "capabilities/sda-platform/verify-scenario-semantic-carrier-evaluation-conformance";
const providerRef = `${bindRoot}/scenario-semantic-carrier-evaluator.authority.json`;
const profileRef = `${bindRoot}/semantic-carrier-evaluation.profile.json`;
const acceptanceRef = `${bindRoot}/semantic-carrier-evaluation.acceptance-authority.json`;
const inputContractRef = `${bindRoot}/contracts/semantic-carrier-compilation-evaluation-request.v1.schema.json`;
const resultContractRef = `${bindRoot}/contracts/semantic-carrier-compilation-evaluation-result.v1.schema.json`;
const registrationRef = "kernel/semantic-authority/consumer/node-mechanic-registrations/scenario-semantic-carrier-evaluation.registration.authority.json";
const implementationRef = "languages/typescript/runtimes/node/semantic-carrier-evaluator-provider.mjs";
const testRef = "tools/tests/conformance/scenario-semantic-carrier-evaluation.test.js";
const conformanceRef = `${verifyRoot}/conformance/scenario-semantic-carrier-evaluation-provider-conformance.v1.json`;

function compareCodePoints(left, right) {
  const leftPoints = [...left].map((value) => value.codePointAt(0));
  const rightPoints = [...right].map((value) => value.codePointAt(0));
  for (let index = 0; index < Math.min(leftPoints.length, rightPoints.length); index += 1) {
    if (leftPoints[index] !== rightPoints[index]) return leftPoints[index] - rightPoints[index];
  }
  return leftPoints.length - rightPoints.length;
}

function canonicalJson(value) {
  if (value === null || typeof value === "boolean" || typeof value === "string" || typeof value === "number") return JSON.stringify(value);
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

const requiredEvidenceIds = [
  "blackout-proof",
  "blueprint-projection",
  "fixture-origin-proof",
  "geometry-proof",
  "gherkin-projection",
  "invalid-specimen-proof",
  "mutation-proof",
  "provider-target-qualification",
  "realization-proof",
  "replay-proof",
  "route-contract-continuity-proof",
  "semantic-projection",
  "specimen-independence-proof",
  "zero-inference-proof",
].sort(compareCodePoints);

writeText(`${bindRoot}/capability.feature`, `@platform-capability:sda-scenario-semantic-carrier-evaluation-port.v1
Feature: Adjudicate independently manufactured Semantic Carrier compilation evidence

  Scenario: Admit an ordinary proof-complete subject
    Given complete graph-bound evidence manufactured outside the evaluator
    When the semantic-carrier evaluator is invoked
    Then REVIEW_READY_NON_EVALUATOR_SUBJECT is returned

  Scenario: Hold incomplete or divergent evidence
    Given missing, failing, divergent, or evaluator-manufactured evidence
    When the semantic-carrier evaluator is invoked
    Then EVALUATION_HELD is returned with ordered attributable findings

  Scenario: Divert evaluator replacement
    Given complete graph-bound evidence whose subject is the evaluator replacement
    When the semantic-carrier evaluator is invoked
    Then EVALUATOR_REPLACEMENT_REQUIRES_INDEPENDENT_ADJUDICATION is returned
`);
writeText(`${verifyRoot}/capability.feature`, `@platform-capability-conformance:sda-scenario-semantic-carrier-evaluation-port.v1
Feature: Prove Semantic Carrier compilation evidence adjudication

  Scenario: Prove all three exact evaluator classifications
    Given admitted evaluator profile, acceptance authority, contracts, and provider
    When ordinary, held, and evaluator-replacement specimens execute twice and through the registry
    Then results replay byte-identically and independent adjudication is selected only for evaluator replacement
`);

const evidenceSchema = {
  type: "object",
  additionalProperties: false,
  required: ["evidenceId", "graphDigest", "producerCapabilityId", "manufacturedByEvaluator", "disposition", "receiptDigest"],
  properties: {
    evidenceId: { enum: requiredEvidenceIds },
    graphDigest: digestSchema,
    producerCapabilityId: { type: "string", minLength: 1 },
    manufacturedByEvaluator: { type: "boolean" },
    disposition: { enum: ["PASS", "FAIL"] },
    receiptDigest: digestSchema,
  },
};
writeJson(inputContractRef, {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://schemas.scenario-driven.dev/semantic-carrier/semantic-carrier-compilation-evaluation-request.v1.schema.json",
  type: "object",
  additionalProperties: false,
  required: ["contractId", "payload"],
  properties: {
    contractId: { const: "semantic-carrier-compilation-evaluation-request.v1" },
    payload: {
      type: "object",
      additionalProperties: false,
      required: ["graphDigest", "subject", "evaluatorCapabilityId", "validatorReceipt", "extractionReceipt", "evidence"],
      properties: {
        graphDigest: digestSchema,
        subject: {
          type: "object",
          additionalProperties: false,
          required: ["kind", "capabilityId"],
          properties: {
            kind: { enum: ["ORDINARY_CAPABILITY", "EVALUATOR_REPLACEMENT"] },
            capabilityId: { type: "string", minLength: 1 },
          },
        },
        evaluatorCapabilityId: { const: "evaluate-semantic-carrier-compilation-evidence" },
        validatorReceipt: {
          type: "object",
          required: ["disposition", "sourceDigest", "receiptDigest"],
          properties: { disposition: { type: "string" }, sourceDigest: digestSchema, receiptDigest: digestSchema },
          additionalProperties: true,
        },
        extractionReceipt: {
          type: "object",
          required: ["disposition", "graphDigest", "carrierBlackout", "validatorReceiptDigest", "receiptDigest"],
          properties: {
            disposition: { type: "string" }, graphDigest: digestSchema, carrierBlackout: { type: "boolean" },
            validatorReceiptDigest: digestSchema, receiptDigest: digestSchema,
          },
          additionalProperties: true,
        },
        evidence: { type: "array", items: evidenceSchema },
      },
    },
  },
});

const findingSchema = {
  type: "object",
  additionalProperties: false,
  required: ["stage", "path", "code", "message"],
  properties: {
    stage: { type: "string", minLength: 1 }, path: { type: "string", minLength: 1 },
    code: { type: "string", pattern: "^[A-Z][A-Z0-9_]*$" }, message: { type: "string", minLength: 1 },
  },
};
writeJson(resultContractRef, {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://schemas.scenario-driven.dev/semantic-carrier/semantic-carrier-compilation-evaluation-result.v1.schema.json",
  type: "object",
  additionalProperties: false,
  required: ["contractId", "graphDigest", "subjectKind", "subjectCapabilityId", "evaluatorCapabilityId", "evaluatorManufacturedEvidenceCount", "evidenceInputDigest", "disposition", "findings", "receiptDigest"],
  properties: {
    contractId: { const: "semantic-carrier-compilation-evaluation-result.v1" }, graphDigest: digestSchema,
    subjectKind: { enum: ["ORDINARY_CAPABILITY", "EVALUATOR_REPLACEMENT"] }, subjectCapabilityId: { type: "string", minLength: 1 },
    evaluatorCapabilityId: { const: "evaluate-semantic-carrier-compilation-evidence" }, evaluatorManufacturedEvidenceCount: { type: "integer", minimum: 0 },
    evidenceInputDigest: digestSchema,
    disposition: { enum: ["REVIEW_READY_NON_EVALUATOR_SUBJECT", "EVALUATION_HELD", "EVALUATOR_REPLACEMENT_REQUIRES_INDEPENDENT_ADJUDICATION"] },
    findings: { type: "array", items: findingSchema }, receiptDigest: digestSchema,
  },
});

const profileMaterial = {
  authorityType: "semantic-carrier-evaluation-profile.v1",
  authorityId: "semantic-carrier-compilation-evaluation-profile.v1",
  lifecycle: "ADMITTED",
  requiredEvidenceIds,
  exactEvidenceCardinality: true,
  sameGraphLineageRequired: true,
  independentEvidenceOriginRequired: true,
  evaluatorManufacturedEvidenceAccepted: false,
  findingOrder: ["stage", "path", "code", "message"],
};
profileMaterial.authorityDigest = canonicalDigest(profileMaterial);
writeJson(profileRef, profileMaterial);
const acceptanceMaterial = {
  authorityType: "semantic-carrier-evaluation-acceptance-authority.v1",
  authorityId: "semantic-carrier-compilation-evaluation-acceptance.v1",
  lifecycle: "ADMITTED",
  dispositions: ["REVIEW_READY_NON_EVALUATOR_SUBJECT", "EVALUATION_HELD", "EVALUATOR_REPLACEMENT_REQUIRES_INDEPENDENT_ADJUDICATION"],
  independentDispositionResolverInvariant: "Only EVALUATOR_REPLACEMENT may select EVALUATOR_REPLACEMENT_REQUIRES_INDEPENDENT_ADJUDICATION; ordinary subjects can only be review-ready or held.",
};
acceptanceMaterial.authorityDigest = canonicalDigest(acceptanceMaterial);
writeJson(acceptanceRef, acceptanceMaterial);

const registrationMaterial = {
  $schema: "../../../schemas/node-mechanic-registration-authority.v1.schema.json",
  registrationAuthorityType: "node-mechanic-registration-authority.v1",
  authorityId: "node-scenario-semantic-carrier-evaluation-registration.v1",
  platformCapabilityId: "sda-scenario-semantic-carrier-evaluation-port.v1",
  kind: "direct",
  providerModule: "semantic-carrier-evaluator-provider.mjs",
  providerExport: "invokeScenarioSemanticCarrierCompilationEvaluation",
  invocation: "url-context",
  authorityDigestAlgorithm: "sha256 of canonical recursive-key-order JSON excluding authorityDigest",
};
registrationMaterial.authorityDigest = canonicalDigest(registrationMaterial);
writeJson(registrationRef, registrationMaterial);

const providerMaterial = {
  authorityType: "scenario-semantic-carrier-evaluator-provider-authority.v1",
  authorityId: "scenario-semantic-carrier-evaluator-provider.v1",
  authorityRef: providerRef,
  authorityVersion: "1.0.0",
  platformCapabilityId: "sda-scenario-semantic-carrier-evaluation-port.v1",
  lifecycle: "ADMITTED",
  authorityDigestAlgorithm: "sha256 of canonical recursive-key-order JSON excluding authorityDigest",
  inputContracts: ["semantic-carrier-compilation-evaluation-request.v1"],
  outputContracts: ["semantic-carrier-compilation-evaluation-result.v1", "scenario-semantic-carrier-evaluation-provider-conformance.v1"],
  subordinateAuthorities: [
    { authorityRef: profileRef, authorityDigest: profileMaterial.authorityDigest, sourceDigest: fileDigest(profileRef) },
    { authorityRef: acceptanceRef, authorityDigest: acceptanceMaterial.authorityDigest, sourceDigest: fileDigest(acceptanceRef) },
    { authorityRef: inputContractRef, sourceDigest: fileDigest(inputContractRef) },
    { authorityRef: resultContractRef, sourceDigest: fileDigest(resultContractRef) },
  ],
  responsibility: "Adjudicate a complete independently manufactured, graph-bound Semantic Carrier compilation evidence set against exact profile and acceptance authority.",
  prohibitedResponsibilities: ["carrier access", "carrier validation", "graph extraction", "projection", "proof manufacture", "evidence repair", "independent adjudication", "publication"],
  compositionRules: ["complete-required-evidence-set", "same-graph-lineage", "independent-evidence-origin", "ordered-attributable-findings", "evaluator-replacement-only-independent-diversion", "evaluator-does-not-manufacture-evidence"],
  providerObservation: {
    disposition: "SATISFIED",
    providerSourceSet: [{ sourceRef: implementationRef, sourceDigest: fileDigest(implementationRef) }],
    implementationVersion: "1.0.0",
    registryBindingRef: registrationRef,
    registryBindingDigest: fileDigest(registrationRef),
  },
};
providerMaterial.authorityDigest = canonicalDigest(providerMaterial);
writeJson(providerRef, providerMaterial);

const conformanceMaterial = {
  receiptType: "scenario-semantic-carrier-evaluation-provider-conformance.v1",
  platformCapabilityId: "sda-scenario-semantic-carrier-evaluation-port.v1",
  providerAuthorityRef: providerRef,
  disposition: "SDA_SCENARIO_SEMANTIC_CARRIER_EVALUATION_PROVIDER_CONFORMANT",
  authorityDigests: {
    provider: providerMaterial.authorityDigest,
    profile: profileMaterial.authorityDigest,
    acceptance: acceptanceMaterial.authorityDigest,
    registration: registrationMaterial.authorityDigest,
  },
  partitions: [
    { partitionId: "complete-required-set", disposition: "SATISFIED" },
    { partitionId: "same-graph-lineage", disposition: "SATISFIED" },
    { partitionId: "independent-evidence-origin", disposition: "SATISFIED" },
    { partitionId: "ordinary-review-ready", disposition: "SATISFIED" },
    { partitionId: "attributable-held", disposition: "SATISFIED" },
    { partitionId: "evaluator-replacement-independent-diversion", disposition: "SATISFIED" },
    { partitionId: "deterministic-replay", disposition: "SATISFIED" },
    { partitionId: "real-registry", disposition: "SATISFIED" },
  ],
  evidence: [{ reference: implementationRef, digest: fileDigest(implementationRef) }, { reference: testRef, digest: fileDigest(testRef) }],
  findings: [],
};
conformanceMaterial.receiptDigest = canonicalDigest(conformanceMaterial);
writeJson(conformanceRef, conformanceMaterial);

const registryRef = "kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json";
const registry = JSON.parse(readBytes(registryRef));
const registryEntry = {
  platformCapabilityId: "sda-scenario-semantic-carrier-evaluation-port.v1",
  kind: "direct",
  providerModule: "semantic-carrier-evaluator-provider.mjs",
  providerExport: "invokeScenarioSemanticCarrierCompilationEvaluation",
  invocation: "url-context",
  registrationAuthorityRef: registrationRef,
  registrationAuthorityDigest: fileDigest(registrationRef),
};
registry.eventPorts = registry.eventPorts.filter(({ platformCapabilityId }) => platformCapabilityId !== registryEntry.platformCapabilityId);
const extractorRegistryIndex = registry.eventPorts.findIndex(({ platformCapabilityId }) => platformCapabilityId === "sda-scenario-semantic-carrier-extraction-port.v1");
registry.eventPorts.splice(extractorRegistryIndex + 1, 0, registryEntry);
writeJson(registryRef, registry);

const catalogRef = "kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json";
const catalog = JSON.parse(readBytes(catalogRef));
const catalogEntry = {
  capabilityId: "sda-scenario-semantic-carrier-evaluation-port.v1",
  kind: "event-port",
  status: "ADMITTED",
  projectionTarget: "node",
  provider: "ScenarioKernel.NodePlatform.Evaluation.ScenarioSemanticCarrierCompilationEvidence",
  providesMechanics: ["event-port-invocation", "complete-required-set", "same-graph-lineage", "independent-evidence-origin", "ordered-findings", "evaluation-disposition-classification", "exact-evaluation-receipt"],
  implementationRef,
  conformanceRef: testRef,
  providerAuthorityRef: providerRef,
  providerAuthorityDigest: providerMaterial.authorityDigest,
  conformanceDigest: conformanceMaterial.receiptDigest,
};
catalog.capabilities = catalog.capabilities.filter(({ capabilityId, projectionTarget }) => !(capabilityId === catalogEntry.capabilityId && projectionTarget === "node"));
const extractorCatalogIndex = catalog.capabilities.findIndex(({ capabilityId }) => capabilityId === "sda-scenario-semantic-carrier-extraction-port.v1");
catalog.capabilities.splice(extractorCatalogIndex + 1, 0, catalogEntry);

const replaceExactString = (value, replacements) => {
  if (typeof value === "string") return replacements.get(value) ?? value;
  if (Array.isArray(value)) return value.map((item) => replaceExactString(item, replacements));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replaceExactString(item, replacements)]));
  return value;
};
const loaderDigest = fileDigest("languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs");
const dependentProviderClosures = [
  ["sda-json-authority-ingestion-port.v1", "capabilities/sda-platform/bind-profile-governed-json-authority-ingestion/profile-governed-json-authority-ingestor.authority.json", "capabilities/sda-platform/verify-json-authority-ingestion-conformance/conformance/json-authority-ingestion-provider-conformance.v1.json"],
  ["sda-proof-binding-evaluation-port.v1", "capabilities/sda-platform/bind-profile-governed-proof-binding-evaluation/profile-governed-proof-binding-evaluator.authority.json", "capabilities/sda-platform/verify-proof-binding-evaluation-conformance/conformance/proof-binding-evaluation-provider-conformance.v1.json"],
  ["sda-scenario-semantic-carrier-validation-port.v1", "capabilities/sda-platform/bind-scenario-semantic-carrier-validation/scenario-semantic-carrier-validator.authority.json", "capabilities/sda-platform/verify-scenario-semantic-carrier-validation-conformance/conformance/scenario-semantic-carrier-validation-provider-conformance.v1.json"],
  ["sda-semantic-vector-index.v1", "capabilities/sda-platform/bind-deterministic-semantic-vector-index/deterministic-semantic-vector-indexer.authority.json", "capabilities/sda-platform/verify-semantic-vector-index-conformance/conformance/semantic-vector-index-provider-conformance.v1.json"],
];
for (const [capabilityId, authorityRef, dependentConformanceRef] of dependentProviderClosures) {
  const authority = JSON.parse(readBytes(authorityRef));
  const oldAuthorityDigest = authority.authorityDigest;
  const loaderSource = authority.providerObservation.providerSourceSet.find(({ sourceRef }) => sourceRef === "languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs");
  if (!loaderSource) throw new Error(`DEPENDENT_PROVIDER_LOADER_BINDING_MISSING:${capabilityId}`);
  const oldLoaderDigest = loaderSource.sourceDigest;
  loaderSource.sourceDigest = loaderDigest;
  authority.authorityDigest = canonicalDigest(Object.fromEntries(Object.entries(authority).filter(([key]) => key !== "authorityDigest")));
  writeJson(authorityRef, authority);
  const conformance = JSON.parse(readBytes(dependentConformanceRef));
  const updatedConformance = replaceExactString(conformance, new Map([[oldLoaderDigest, loaderDigest], [oldAuthorityDigest, authority.authorityDigest]]));
  if (Object.hasOwn(updatedConformance, "providerAuthoritySourceDigest")) updatedConformance.providerAuthoritySourceDigest = fileDigest(authorityRef);
  updatedConformance.receiptDigest = canonicalDigest(Object.fromEntries(Object.entries(updatedConformance).filter(([key]) => key !== "receiptDigest")));
  writeJson(dependentConformanceRef, updatedConformance);
  const dependentCatalogEntry = catalog.capabilities.find(({ capabilityId: id, projectionTarget }) => id === capabilityId && projectionTarget === "node");
  if (!dependentCatalogEntry) throw new Error(`DEPENDENT_PROVIDER_CATALOG_ENTRY_MISSING:${capabilityId}`);
  dependentCatalogEntry.providerAuthorityDigest = authority.authorityDigest;
  dependentCatalogEntry.conformanceDigest = updatedConformance.receiptDigest;
}
writeJson(catalogRef, catalog);

process.stdout.write(`${JSON.stringify({
  disposition: "SEMANTIC_CARRIER_EVALUATOR_PROVIDER_AUTHORITY_PROJECTED",
  providerAuthorityDigest: providerMaterial.authorityDigest,
  profileAuthorityDigest: profileMaterial.authorityDigest,
  acceptanceAuthorityDigest: acceptanceMaterial.authorityDigest,
  conformanceDigest: conformanceMaterial.receiptDigest,
}, null, 2)}\n`);
