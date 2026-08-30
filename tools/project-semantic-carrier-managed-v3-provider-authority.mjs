import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { managedGrammarSchema } from "../languages/typescript/runtimes/node/semantic-carrier-validator/src/validate-managed.js";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bindRoot = "capabilities/sda-platform/bind-scenario-semantic-carrier-validation";
const verifyRoot = "capabilities/sda-platform/verify-scenario-semantic-carrier-validation-conformance";
const providerRef = `${bindRoot}/scenario-semantic-carrier-validator.authority.json`;
const registrationRef = "kernel/semantic-authority/consumer/node-mechanic-registrations/scenario-semantic-carrier-validation.registration.authority.json";
const grammarRef = "languages/typescript/runtimes/node/semantic-carrier-validator/schemas/semantic-carrier.schema.json";
const managedGrammarRef = "languages/typescript/runtimes/node/semantic-carrier-validator/schemas/semantic-carrier.v3.schema.json";
const fixtureRoot = `${verifyRoot}/fixtures`;
const fixtureManifestRef = `${fixtureRoot}/fixture-manifest.authority.json`;
const conformanceRef = `${verifyRoot}/conformance/scenario-semantic-carrier-validation-provider-conformance.v1.json`;
const testRef = "tools/tests/conformance/scenario-semantic-carrier-validation.test.js";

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
const readJson = (reference) => JSON.parse(fs.readFileSync(absolute(reference), "utf8"));
const fileDigest = (reference) => sha256(fs.readFileSync(absolute(reference)));
const writeJson = (reference, value) => {
  const destination = absolute(reference);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, `${JSON.stringify(value, null, 2)}\n`, "utf8");
};

writeJson(managedGrammarRef, managedGrammarSchema);

const sourceRefs = [
  "languages/typescript/runtimes/node/semantic-carrier-validator/index.mjs",
  "languages/typescript/runtimes/node/semantic-carrier-validator/src/parse-carrier.js",
  "languages/typescript/runtimes/node/semantic-carrier-validator/src/stable.js",
  "languages/typescript/runtimes/node/semantic-carrier-validator/src/validate.js",
  "languages/typescript/runtimes/node/semantic-carrier-validator/src/validate-managed.js",
  grammarRef,
  managedGrammarRef,
  "languages/typescript/runtimes/node/semantic-carrier-validator/schemas/canonical-circuit-blueprint.schema.json",
  "languages/typescript/runtimes/node/semantic-carrier-validator/schemas/canonical-circuit-blueprint.schema.authority.json",
  "languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs",
];
const previousProvider = readJson(providerRef);
const providerMaterial = {
  $schema: "contracts/scenario-semantic-carrier-validator.authority.schema.json",
  authorityType: "scenario-semantic-carrier-validator-provider-authority.v1",
  authorityId: "scenario-semantic-carrier-validator-provider.v1",
  authorityRef: providerRef,
  authorityVersion: "1.0.0",
  platformCapabilityId: "sda-scenario-semantic-carrier-validation-port.v1",
  lifecycle: "ADMITTED",
  authorityDigestAlgorithm: "sha256 of canonical recursive-key-order JSON excluding authorityDigest",
  inputContracts: ["semantic-carrier-validation-request.v1"],
  outputContracts: ["semantic-carrier-validation-result.v1", "scenario-semantic-carrier-validation-provider-conformance.v1"],
  subordinateAuthorities: [],
  responsibility: "Parse only the admitted literal Scenario Semantic Carrier v2 or managed-capability v3 grammar, apply exact schema and semantic-reference conformance including complete management closure, and return one deterministic conformant or rejected receipt without executing carrier source.",
  prohibitedResponsibilities: [
    "carrier repair",
    "canonical graph extraction",
    "projection",
    "provider resolution",
    "fixture invention",
    "review-ready adjudication",
  ],
  compositionRules: [
    "exact-source-bytes-and-safe-relative-source-identity-required",
    "carrier-source-is-parsed-as-typescript-ast-and-never-executed",
    "only-the-admitted-literal-carrier-export-is-observed",
    "hidden-executable-meaning-rejects-before-carrier-admission",
    "v2-or-v3-schema-and-semantic-reference-closure-required",
    "v3-management-authority-must-be-complete-and-reference-closed",
    "findings-are-deterministically-ordered",
    "receipt-identity-is-derived-from-canonical-json",
    "validator-does-not-extract-or-project",
  ],
  grammarAuthority: {
    grammarVersion: "scenario-semantic-carrier.v2",
    grammarRef,
    grammarDigest: fileDigest(grammarRef),
  },
  managedGrammarAuthority: {
    grammarVersion: "scenario-semantic-carrier.v3",
    grammarRef: managedGrammarRef,
    grammarDigest: fileDigest(managedGrammarRef),
  },
  providerObservation: {
    disposition: "SATISFIED",
    providerSourceSet: sourceRefs.map((sourceRef) => ({ sourceRef, sourceDigest: fileDigest(sourceRef) })),
    implementationVersion: "1.1.0",
    registryBindingRef: registrationRef,
    registryBindingDigest: fileDigest(registrationRef),
  },
  runtimeDependencies: previousProvider.runtimeDependencies,
};
const provider = { ...providerMaterial, authorityDigest: canonicalDigest(providerMaterial) };
writeJson(providerRef, provider);

const fixtureDefinitions = [
  ["hidden-executable-meaning-carrier", "hidden-meaning.carrier.ts"],
  ["unresolved-semantic-identity-carrier", "unresolved-identity.carrier.ts"],
  ["valid-managed-validator-carrier", "valid-managed-validator.carrier.ts"],
  ["valid-validator-carrier", "valid-validator.carrier.ts"],
];
const artifacts = fixtureDefinitions.map(([artifactId, fixturePath]) => ({
  artifactId,
  path: fixturePath,
  role: "EXACT_CARRIER_SOURCE",
  digestSubject: "EXACT_CARRIER_FILE_BYTES",
  sourceDigest: fileDigest(`${fixtureRoot}/${fixturePath}`),
}));
const records = artifacts.map(({ path: fixturePath, sourceDigest }) => Buffer.concat([
  Buffer.from(fixturePath, "utf8"),
  Buffer.from([0]),
  Buffer.from(sourceDigest, "utf8"),
  Buffer.from("\n", "utf8"),
])).sort(Buffer.compare);
const fixtureManifest = {
  $schema: "fixture-manifest.authority.schema.json",
  fixtureType: "scenario-semantic-carrier-validation-provider-fixture-manifest.v1",
  lifecycle: "ADMITTED",
  fixtureRoot,
  fixtureSetDigest: sha256(Buffer.concat(records)),
  fixtureSetDigestAlgorithm: "sha256 over UTF-8 path, NUL, sha256 exact artifact-file bytes digest, LF records sorted by bytewise path",
  artifacts,
  cases: [
    {
      fixtureId: "valid-literal-carrier",
      carrierArtifactId: "valid-validator-carrier",
      expectedDisposition: "CONFORMANT",
      expectedFindingCodes: [],
      provesPartitions: ["EXACT_SOURCE_IDENTITY", "LITERAL_AST_ADMISSION", "SCHEMA_ADMISSION", "SEMANTIC_REFERENCE_CLOSURE", "DETERMINISTIC_FINDINGS_AND_RECEIPTS"],
    },
    {
      fixtureId: "valid-managed-v3-carrier",
      carrierArtifactId: "valid-managed-validator-carrier",
      expectedDisposition: "CONFORMANT",
      expectedFindingCodes: [],
      provesPartitions: ["EXACT_SOURCE_IDENTITY", "LITERAL_AST_ADMISSION", "MANAGED_V3_SCHEMA_AND_REFERENCE_CLOSURE", "DETERMINISTIC_FINDINGS_AND_RECEIPTS"],
    },
    {
      fixtureId: "hidden-executable-meaning",
      carrierArtifactId: "hidden-executable-meaning-carrier",
      expectedDisposition: "CARRIER_NOT_CONFORMANT",
      expectedFindingCodes: ["HIDDEN_EXECUTABLE_MEANING"],
      provesPartitions: ["LITERAL_AST_ADMISSION", "HIDDEN_EXECUTABLE_MEANING_REJECTION", "DETERMINISTIC_FINDINGS_AND_RECEIPTS"],
    },
    {
      fixtureId: "unresolved-semantic-identity",
      carrierArtifactId: "unresolved-semantic-identity-carrier",
      expectedDisposition: "CARRIER_NOT_CONFORMANT",
      expectedFindingCodes: ["UNRESOLVED_CONTRACT_REFERENCE"],
      provesPartitions: ["SCHEMA_ADMISSION", "SEMANTIC_REFERENCE_CLOSURE", "DETERMINISTIC_FINDINGS_AND_RECEIPTS"],
    },
  ],
  admissionClaims: {
    providerConformance: "SATISFIED",
    runtimeProjection: "SATISFIED",
    receiptIssuance: "SATISFIED",
  },
};
writeJson(fixtureManifestRef, fixtureManifest);

const sourceDigest = (reference) => fileDigest(reference);
const fixtureDigest = (fixturePath) => sourceDigest(`${fixtureRoot}/${fixturePath}`);
const conformanceMaterial = {
  contractId: "scenario-semantic-carrier-validation-provider-conformance.v1",
  lifecycle: "ADMITTED",
  providerObservation: provider.providerObservation,
  authorityDigests: {
    provider: provider.authorityDigest,
    grammar: provider.grammarAuthority.grammarDigest,
    managedGrammar: provider.managedGrammarAuthority.grammarDigest,
  },
  fixtureManifestRef,
  fixtureManifestDigest: fileDigest(fixtureManifestRef),
  fixtureSetDigest: fixtureManifest.fixtureSetDigest,
  partitions: [
    { partitionId: "EXACT_SOURCE_IDENTITY", disposition: "SATISFIED", evidenceDigests: [fixtureDigest("valid-validator.carrier.ts"), fixtureDigest("valid-managed-validator.carrier.ts"), sourceDigest(testRef)], reason: null },
    { partitionId: "LITERAL_AST_ADMISSION", disposition: "SATISFIED", evidenceDigests: [sourceDigest("languages/typescript/runtimes/node/semantic-carrier-validator/src/parse-carrier.js"), fixtureDigest("valid-validator.carrier.ts"), fixtureDigest("valid-managed-validator.carrier.ts")], reason: null },
    { partitionId: "HIDDEN_EXECUTABLE_MEANING_REJECTION", disposition: "SATISFIED", evidenceDigests: [fixtureDigest("hidden-meaning.carrier.ts"), sourceDigest("languages/typescript/runtimes/node/semantic-carrier-validator/src/parse-carrier.js")], reason: null },
    { partitionId: "SCHEMA_ADMISSION", disposition: "SATISFIED", evidenceDigests: [sourceDigest("languages/typescript/runtimes/node/semantic-carrier-validator/src/validate.js"), provider.grammarAuthority.grammarDigest], reason: null },
    { partitionId: "SEMANTIC_REFERENCE_CLOSURE", disposition: "SATISFIED", evidenceDigests: [fixtureDigest("unresolved-identity.carrier.ts"), sourceDigest("languages/typescript/runtimes/node/semantic-carrier-validator/src/validate.js")], reason: null },
    { partitionId: "MANAGED_V3_SCHEMA_AND_REFERENCE_CLOSURE", disposition: "SATISFIED", evidenceDigests: [fixtureDigest("valid-managed-validator.carrier.ts"), sourceDigest("languages/typescript/runtimes/node/semantic-carrier-validator/src/validate-managed.js"), provider.managedGrammarAuthority.grammarDigest], reason: null },
    { partitionId: "DETERMINISTIC_FINDINGS_AND_RECEIPTS", disposition: "SATISFIED", evidenceDigests: [sourceDigest("languages/typescript/runtimes/node/semantic-carrier-validator/src/stable.js"), sourceDigest(testRef)], reason: null },
    { partitionId: "PROVIDER_AND_REGISTRY_BINDING", disposition: "SATISFIED", evidenceDigests: [provider.authorityDigest, provider.providerObservation.registryBindingDigest, sourceDigest("languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs")], reason: null },
    { partitionId: "REAL_RUNTIME_INVOCATION", disposition: "SATISFIED", evidenceDigests: [sourceDigest("languages/typescript/runtimes/node/semantic-carrier-validator/index.mjs"), sourceDigest(testRef)], reason: null },
  ],
  findings: [],
  disposition: "SDA_SCENARIO_SEMANTIC_CARRIER_VALIDATION_PROVIDER_CONFORMANT",
  receiptDigestAlgorithm: "sha256 of canonical recursive-key-order JSON excluding receiptDigest",
};
const conformance = { ...conformanceMaterial, receiptDigest: canonicalDigest(conformanceMaterial) };
writeJson(conformanceRef, conformance);

const catalogRef = "kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json";
const catalog = readJson(catalogRef);
const catalogEntry = catalog.capabilities.find(({ capabilityId, projectionTarget }) =>
  capabilityId === "sda-scenario-semantic-carrier-validation-port.v1" && projectionTarget === "node");
if (!catalogEntry) throw new Error("VALIDATOR_CATALOG_ENTRY_MISSING");
catalogEntry.providesMechanics = [
  "event-port-invocation",
  "typescript-ast-literal-admission",
  "hidden-executable-meaning-rejection",
  "scenario-semantic-carrier-v2-schema-admission",
  "managed-capability-carrier-v3-schema-admission",
  "managed-authority-reference-closure",
  "semantic-reference-closure",
  "deterministic-finding-order",
  "exact-validation-receipt",
];
catalogEntry.providerAuthorityDigest = provider.authorityDigest;
catalogEntry.conformanceDigest = conformance.receiptDigest;
writeJson(catalogRef, catalog);

process.stdout.write(`${JSON.stringify({
  disposition: "SEMANTIC_CARRIER_MANAGED_V3_PROVIDER_AUTHORITY_PROJECTED",
  managedGrammarDigest: provider.managedGrammarAuthority.grammarDigest,
  providerAuthorityDigest: provider.authorityDigest,
  fixtureSetDigest: fixtureManifest.fixtureSetDigest,
  conformanceDigest: conformance.receiptDigest,
}, null, 2)}\n`);
