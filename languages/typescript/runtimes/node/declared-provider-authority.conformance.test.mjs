import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { readBoundProviderAuthority, sha256Bytes } from "./declared-authority-reader.mjs";
import { evaluateScenarioSemanticCarrierExtraction, invokeScenarioSemanticCarrierExtraction } from "./semantic-carrier-extractor-provider.mjs";
import { evaluateScenarioSemanticCarrier, invokeScenarioSemanticCarrierValidation } from "./semantic-carrier-validator/index.mjs";
import { invokeScenarioSemanticCarrierCompilationEvaluation } from "./semantic-carrier-evaluator-provider.mjs";
import { canonicalJsonDigest, invokeProofBindingEvaluation } from "./proof-binding-evaluation-provider.mjs";
import { invokeJsonAuthorityIngestion } from "./json-authority-ingestion-provider.mjs";
import { invokeSemanticVectorIndex } from "./semantic-vector-index-provider.mjs";

const repositoryRoot = new URL("../../../../", import.meta.url);
const readRepositoryJson = (reference) => JSON.parse(fs.readFileSync(new URL(reference, repositoryRoot), "utf8"));
const fileBytes = (reference) => fs.readFileSync(new URL(reference, repositoryRoot));
const fileDigest = (reference) => sha256Bytes(fileBytes(reference));

// The declared read's row identity. A provider given this reference can only
// resolve it from the declared context: no file of that name exists.
function declaredContext(reference, bytes) {
  return { declaredAuthorities: { [reference]: { reference, bytes } } };
}
// A URL base can carry the declared map while still serving the provider's
// unrelated file-bound authorities (grammar, profile, contracts).
function declaredBase(reference, bytes) {
  const base = new URL(repositoryRoot);
  base.declaredAuthorities = { [reference]: { reference, bytes } };
  return base;
}
function fileBoundConfiguration(reference, configuration) {
  const file = providerAuthorityFiles[reference];
  return { ...configuration, providerAuthorityRef: file, providerAuthorityDigest: fileDigest(file) };
}

const providerAuthorityFiles = {
  json: "conformance/corpus/provider-authority/sda-platform/bind-profile-governed-json-authority-ingestion/profile-governed-json-authority-ingestor.authority.json",
  proof: "conformance/corpus/provider-authority/sda-platform/bind-profile-governed-proof-binding-evaluation/profile-governed-proof-binding-evaluator.authority.json",
  validation: "conformance/corpus/provider-authority/sda-platform/bind-scenario-semantic-carrier-validation/scenario-semantic-carrier-validator.authority.json",
  extraction: "conformance/corpus/provider-authority/sda-platform/bind-scenario-semantic-carrier-extraction/scenario-semantic-carrier-extractor.authority.json",
  evaluation: "conformance/corpus/provider-authority/sda-platform/bind-scenario-semantic-carrier-evaluation/scenario-semantic-carrier-evaluator.authority.json",
  vector: "conformance/corpus/provider-authority/sda-platform/bind-deterministic-semantic-vector-index/deterministic-semantic-vector-indexer.authority.json"
};

test("the shared reader resolves a stable declared identity and verifies its digest", () => {
  const reference = "profile-governed-json-authority-ingestor.v1";
  const bytes = fileBytes(providerAuthorityFiles.json);
  const digest = sha256Bytes(bytes);
  const resolved = readBoundProviderAuthority(reference, digest, declaredContext(reference, bytes));
  assert.equal(resolved.reference, reference);
  assert.deepEqual(resolved.bytes, bytes);
  assert.throws(
    () => readBoundProviderAuthority(reference, `sha256:${"0".repeat(64)}`, declaredContext(reference, bytes)),
    /PROVIDER_AUTHORITY_DIGEST_MISMATCH/u
  );
  assert.throws(
    () => readBoundProviderAuthority(reference, digest, {}),
    /PROVIDER_AUTHORITY_LOCAL_FILE_REQUIRED/u
  );
});

test("a declared extraction provider authority resolves without the absent locator", () => {
  const reference = "scenario-semantic-carrier-extractor-provider.v1";
  const bytes = fileBytes(providerAuthorityFiles.extraction);
  const sourceId = "valid-extractor.carrier.ts";
  const source = fs.readFileSync(new URL("conformance/corpus/provider-authority/sda-platform/verify-scenario-semantic-carrier-extraction-conformance/fixtures/valid-extractor.carrier.ts", repositoryRoot), "utf8");
  const request = { contractId: "semantic-carrier-extraction-request.v1",
    payload: { source, sourceId, validatorReceipt: evaluateScenarioSemanticCarrier({ contractId: "semantic-carrier-validation-request.v1", payload: { source, sourceId } }) } };
  const configuration = { providerAuthorityRef: reference, providerAuthorityDigest: sha256Bytes(bytes) };
  assert.deepEqual(invokeScenarioSemanticCarrierExtraction(configuration, request, declaredContext(reference, bytes)),
    evaluateScenarioSemanticCarrierExtraction(request));
  assert.throws(
    () => invokeScenarioSemanticCarrierExtraction({ ...configuration, providerAuthorityDigest: `sha256:${"0".repeat(64)}` }, request, declaredContext(reference, bytes)),
    /SEMANTIC_CARRIER_EXTRACTOR_PROVIDER_AUTHORITY_DIGEST_MISMATCH/u
  );
});

test("a declared validation provider authority resolves while the grammar stays bound", () => {
  const reference = "scenario-semantic-carrier-validator-provider.v1";
  const bytes = fileBytes(providerAuthorityFiles.validation);
  const provider = readRepositoryJson(providerAuthorityFiles.validation);
  const fixtureRoot = "conformance/corpus/provider-authority/sda-platform/verify-scenario-semantic-carrier-validation-conformance/fixtures/";
  const request = { contractId: "semantic-carrier-validation-request.v1",
    payload: { source: fs.readFileSync(new URL(`${fixtureRoot}valid-validator.carrier.ts`, repositoryRoot), "utf8"), sourceId: "valid-validator.carrier.ts" } };
  const configuration = { grammarAuthorityRef: provider.grammarAuthority.grammarRef,
    grammarAuthorityDigest: provider.grammarAuthority.grammarDigest,
    providerAuthorityRef: reference, providerAuthorityDigest: sha256Bytes(bytes) };
  assert.deepEqual(invokeScenarioSemanticCarrierValidation(configuration, request, declaredBase(reference, bytes)),
    invokeScenarioSemanticCarrierValidation(fileBoundConfiguration("validation", configuration), request, repositoryRoot));
});

test("a declared evaluation provider authority resolves with file-bound profile and contracts", () => {
  const reference = "scenario-semantic-carrier-evaluator-provider.v1";
  const bytes = fileBytes(providerAuthorityFiles.evaluation);
  const bindRoot = "conformance/corpus/provider-authority/sda-platform/bind-scenario-semantic-carrier-evaluation";
  const evaluationProfileRef = `${bindRoot}/semantic-carrier-evaluation.profile.json`;
  const acceptanceAuthorityRef = `${bindRoot}/semantic-carrier-evaluation.acceptance-authority.json`;
  const inputContractRef = `${bindRoot}/contracts/semantic-carrier-compilation-evaluation-request.v1.schema.json`;
  const resultContractRef = `${bindRoot}/contracts/semantic-carrier-compilation-evaluation-result.v1.schema.json`;
  const profile = readRepositoryJson(evaluationProfileRef);
  const graphDigest = `sha256:${"1".repeat(64)}`;
  const validatorReceipt = { disposition: "CONFORMANT", sourceDigest: `sha256:${"2".repeat(64)}`, receiptDigest: `sha256:${"3".repeat(64)}` };
  const extractionReceipt = { disposition: "EXTRACTED", graphDigest, carrierBlackout: true,
    validatorReceiptDigest: validatorReceipt.receiptDigest, receiptDigest: `sha256:${"4".repeat(64)}` };
  const request = { contractId: "semantic-carrier-compilation-evaluation-request.v1",
    payload: { graphDigest, subject: { kind: "ORDINARY_CAPABILITY", capabilityId: "example-capability" },
      evaluatorCapabilityId: "evaluate-semantic-carrier-compilation-evidence", validatorReceipt, extractionReceipt,
      evidence: profile.requiredEvidenceIds.map((evidenceId, index) => ({ evidenceId, graphDigest,
        producerCapabilityId: `proof-producer-${index + 1}`, manufacturedByEvaluator: false, disposition: "PASS",
        receiptDigest: `sha256:${String(index + 5).padStart(64, "0")}` })) } };
  const configuration = { evaluationProfileRef, evaluationProfileDigest: fileDigest(evaluationProfileRef),
    acceptanceAuthorityRef, acceptanceAuthorityDigest: fileDigest(acceptanceAuthorityRef),
    inputContractRef, inputContractDigest: fileDigest(inputContractRef),
    resultContractRef, resultContractDigest: fileDigest(resultContractRef),
    providerAuthorityRef: reference, providerAuthorityDigest: sha256Bytes(bytes) };
  assert.deepEqual(invokeScenarioSemanticCarrierCompilationEvaluation(configuration, request, declaredBase(reference, bytes)),
    invokeScenarioSemanticCarrierCompilationEvaluation(fileBoundConfiguration("evaluation", configuration), request, repositoryRoot));
});

test("a declared proof-binding provider authority resolves with file-bound profile and contracts", () => {
  const reference = "profile-governed-proof-binding-evaluator.v1";
  const bytes = fileBytes(providerAuthorityFiles.proof);
  const verifyRoot = "conformance/corpus/provider-authority/sda-platform/verify-proof-binding-evaluation-conformance";
  const profileRef = `${verifyRoot}/fixtures/generic-proof-binding-profile.v1.json`;
  const inputContractRef = "conformance/corpus/provider-authority/sda-platform/bind-profile-governed-proof-binding-evaluation/contracts/profile-governed-proof-binding-evaluation-input.v1.schema.json";
  const recordContractRef = "conformance/corpus/provider-authority/sda-platform/bind-profile-governed-proof-binding-evaluation/contracts/profile-governed-proof-binding-evaluation-record.v1.schema.json";
  const manifest = readRepositoryJson(`${verifyRoot}/fixtures/fixture-manifest.authority.json`);
  const artifact = manifest.artifacts.find((entry) => entry.artifactId === manifest.cases[0].carrierArtifactId);
  const input = readRepositoryJson(`${verifyRoot}/fixtures/${artifact.path}`);
  const unpinned = { ...input, payload: { ...input.payload } };
  delete unpinned.payload.reproduction;
  const reproduction = { evaluationRuleIds: input.payload.reproduction.evaluationRuleIds };
  const request = { ...unpinned, payload: { ...unpinned.payload,
    reproduction: { orderedInputDigest: canonicalJsonDigest({ ...unpinned.payload, reproduction }), ...reproduction } } };
  const configuration = { profileRef, profileDigest: fileDigest(profileRef),
    inputContractRef, inputContractDigest: fileDigest(inputContractRef),
    recordContractRef, recordContractDigest: fileDigest(recordContractRef),
    providerAuthorityRef: reference, providerAuthorityDigest: sha256Bytes(bytes) };
  assert.deepEqual(invokeProofBindingEvaluation(configuration, request, declaredBase(reference, bytes)),
    invokeProofBindingEvaluation(fileBoundConfiguration("proof", configuration), request, repositoryRoot));
});

test("a declared vector-index provider authority resolves with file-bound contracts", () => {
  const reference = "deterministic-semantic-vector-indexer.v1";
  const bytes = fileBytes(providerAuthorityFiles.vector);
  const bindRoot = "conformance/corpus/provider-authority/sda-platform/bind-deterministic-semantic-vector-index";
  const inputContractRef = `${bindRoot}/contracts/semantic-vector-index-input.v1.schema.json`;
  const recordContractRef = `${bindRoot}/contracts/semantic-vector-index-record.v1.schema.json`;
  const input = { contractId: "semantic-vector-index-input.v1",
    payload: { embeddingModelId: "sidefx-trigram-reference-embedding.v1", embeddingParameters: { gramSize: 3, caseFold: true },
      corpus: [{ semanticObjectId: "capability:observe-governed-repository", searchRepresentation: "observe-governed-repository", catalogOrdinal: 0 },
        { semanticObjectId: "artifact:unrelated-subject", searchRepresentation: "zzz-entirely-unrelated-subject", catalogOrdinal: 1 }],
      queryTerms: ["governed repository"], minimumOverlapScore: 1, limit: 10,
      snapshotDigest: `sha256:${"a".repeat(64)}`, catalogDigest: `sha256:${"b".repeat(64)}` } };
  const configuration = { inputContractRef, inputContractDigest: fileDigest(inputContractRef),
    recordContractRef, recordContractDigest: fileDigest(recordContractRef),
    providerAuthorityRef: reference, providerAuthorityDigest: sha256Bytes(bytes) };
  assert.deepEqual(invokeSemanticVectorIndex(configuration, input, declaredBase(reference, bytes)),
    invokeSemanticVectorIndex(fileBoundConfiguration("vector", configuration), input, repositoryRoot));
});

test("a declared json-ingestion provider authority is read before any file is considered", () => {
  const reference = "profile-governed-json-authority-ingestor.v1";
  const bytes = fileBytes(providerAuthorityFiles.json);
  const verifyRoot = "conformance/corpus/provider-authority/sda-platform/verify-json-authority-ingestion-conformance";
  const fixture = (name) => `${verifyRoot}/fixtures/${name}`;
  const configuration = {
    profileRef: fixture("generic-json-ingestion-profile.v1.json"),
    membershipPolicyRef: fixture("generic-json-membership-policy.v1.json"),
    canonicalizationPolicyRef: fixture("generic-json-canonicalization-policy.v1.json"),
    requestContractRef: "conformance/corpus/provider-authority/sda-platform/bind-profile-governed-json-authority-ingestion/contracts/profile-governed-json-authority-ingestion-request.v1.schema.json",
    receiptContractRef: "conformance/corpus/provider-authority/sda-platform/bind-profile-governed-json-authority-ingestion/contracts/profile-governed-json-authority-ingestion-receipt.v1.schema.json",
    fixtureManifestRef: fixture("fixture-manifest.authority.json"),
    fixtureManifestSchemaRef: fixture("fixture-manifest.authority.schema.json"),
    schemaCatalogRef: fixture("generic-json-schema-catalog.authority.json"),
    referenceScopeRef: fixture("generic-json-reference-scope.authority.json"),
    versionPolicyRef: fixture("generic-json-version-policy.authority.json"),
    requestContractId: "profile-governed-json-authority-ingestion-request.v1",
    receiptType: "profile-governed-json-authority-ingestion-receipt.v1",
    dispositions: { conformant: "CONFORMANT", open: "OPEN", rejected: "REJECTED" },
    providerAuthorityRef: reference, providerAuthorityDigest: sha256Bytes(bytes)
  };
  for (const [key, value] of Object.entries(configuration)) {
    if (key.endsWith("Ref") && key !== "providerAuthorityRef" && typeof value === "string" && value.includes("/")) {
      configuration[`${key.slice(0, -3)}Digest`] = fileDigest(value);
    }
  }
  // A declared digest mismatch carries the provider's own code for the stable
  // row identity -- a file fallback would fail with a different code first.
  assert.throws(
    () => invokeJsonAuthorityIngestion({ ...configuration, providerAuthorityDigest: `sha256:${"0".repeat(64)}` },
      { contractId: configuration.requestContractId, payload: {} }, declaredBase(reference, bytes)),
    /JSON_AUTHORITY_DIGEST_MISMATCH:profile-governed-json-authority-ingestor\.v1/u
  );
});
