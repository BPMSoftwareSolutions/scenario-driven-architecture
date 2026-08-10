#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { AjvSchemaAdmission } = require("../../artifacts/tools/dist/adapters/contracts/ajv-schema-admission.cjs");
const { admissionArtifactIsCurrent } = require("../../artifacts/tools/dist/adapters/conformance/admission-input-digest.cjs");
const {
  consumerPlatformInputDigest,
  consumerProofIsCurrent
} = require("./computes-consumer-platform-input-digest");
const {
  recordConsumerPlatformObservations,
  OBSERVATION_PATH: CONSUMER_OBSERVATION_PATH
} = require("./observes-consumer-platform-conformance");

const REPO_ROOT = path.resolve(__dirname, "../..");
const schemaAdmission = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel", "schemas"));
const validate = (instance, schemaFilename) => schemaAdmission.validate(instance, schemaFilename);

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function discoverBindings() {
  const languagesRoot = path.join(REPO_ROOT, "languages");
  return fs.readdirSync(languagesRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(languagesRoot, entry.name, "binding", `scenario-kernel-${entry.name}.binding.json`))
    .filter((filePath) => fs.existsSync(filePath))
    .map(readJson)
    .sort((left, right) => left.language.localeCompare(right.language));
}

function kernelAdmission(binding) {
  if (binding.status === "DECLARED") return "NOT_APPLICABLE";
  const resultPath = path.join(
    REPO_ROOT,
    "artifacts",
    "conformance",
    `scenario-kernel-${binding.language}.conformance-result.json`
  );
  if (!fs.existsSync(resultPath)) return "NOT_ADMITTED";
  const artifact = readJson(resultPath);
  const obligation = {
    language: binding.language,
    binding,
    bindingPath: path.join(
      REPO_ROOT,
      "languages",
      binding.language,
      "binding",
      `scenario-kernel-${binding.language}.binding.json`
    )
  };
  return artifact.admissionDisposition === "ADMITTED" && admissionArtifactIsCurrent(REPO_ROOT, obligation, artifact)
    ? "ADMITTED"
    : "NOT_ADMITTED";
}

function resolveLanguageMechanicProfiles(options = {}) {
  const authority = options.authority ?? readJson(path.join(
    REPO_ROOT, "kernel", "semantic-authority", "consumer",
    "sda-platform-mechanic-parity.semantic-authority.json"
  ));
  const catalog = options.catalog ?? readJson(path.join(
    REPO_ROOT, "kernel", "semantic-authority", "consumer",
    "sda-platform-capabilities.semantic-authority.json"
  ));
  const consumerObservations = options.consumerObservations ?? (
    fs.existsSync(CONSUMER_OBSERVATION_PATH) ? readJson(CONSUMER_OBSERVATION_PATH).results : {}
  );
  const admissionResolver = options.admissionResolver ?? kernelAdmission;
  const authorityValidation = validate(authority, "sda-platform-mechanic-parity.schema.json");
  if (!authorityValidation.valid) throw new Error(JSON.stringify(authorityValidation.errors, null, 2));

  const languages = (options.bindings ?? discoverBindings()).map((binding) => {
    const applies = authority.appliesToBindingStatuses.includes(binding.status);
    if (!applies) {
      return {
        language: binding.language,
        bindingStatus: binding.status,
        kernelAdmission: "NOT_APPLICABLE",
        consumerProofDigest: null,
        required: 0,
        resolved: 0,
        missing: [],
        resolutions: [],
        disposition: "NOT_APPLICABLE"
      };
    }
    const consumerObservation = consumerObservations[binding.language];
    const consumerNotObservable = consumerObservation?.disposition === "NOT_OBSERVABLE";
    const consumerProofConforming = consumerProofIsCurrent(binding.language, consumerObservation, catalog);
    const capabilities = catalog.capabilities.filter((capability) =>
      capability.projectionTarget === binding.language &&
      capability.status === "ADMITTED" &&
      consumerProofConforming &&
      fs.existsSync(path.join(REPO_ROOT, capability.implementationRef)) &&
      fs.existsSync(path.join(REPO_ROOT, capability.conformanceRef))
    );
    const resolutions = authority.requiredMechanics.map((mechanicId) => {
      const providers = [...new Set(capabilities
        .filter((capability) => capability.providesMechanics.includes(mechanicId))
        .map((capability) => capability.provider)
        .sort())];
      return { mechanicId, status: providers.length ? "AVAILABLE" : "MISSING", providers };
    });
    const missing = resolutions.filter((item) => item.status === "MISSING").map((item) => item.mechanicId);
    return {
      language: binding.language,
      bindingStatus: binding.status,
      kernelAdmission: admissionResolver(binding),
      consumerProofDigest: consumerProofConforming
        ? consumerObservation.proofInputDigest
        : consumerPlatformInputDigest(binding.language, catalog),
      required: resolutions.length,
      resolved: resolutions.length - missing.length,
      missing,
      resolutions,
      disposition: consumerNotObservable ? "NOT_OBSERVABLE" : missing.length ? "INCOMPLETE" : "COMPLETE"
    };
  });
  return {
    resolutionType: "sda-language-mechanic-profile-resolution.v1",
    profileId: authority.profileId,
    languages
  };
}

function observe() {
  recordConsumerPlatformObservations();
  const result = resolveLanguageMechanicProfiles();
  const validation = validate(result, "sda-language-mechanic-profile-resolution.schema.json");
  if (!validation.valid) throw new Error(JSON.stringify(validation.errors, null, 2));
  const outputPath = path.join(REPO_ROOT, "artifacts", "conformance", "consumer-platform-mechanic-resolutions.json");
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(result, null, 2) + "\n", "utf8");
  for (const language of result.languages) {
    process.stdout.write(
      `[${language.language}] kernel=${language.kernelAdmission} consumer=${language.disposition} ` +
      `resolved=${language.resolved}/${language.required}\n`
    );
  }
  if (result.languages.some((language) =>
    language.bindingStatus === "IMPLEMENTING" &&
    language.disposition === "INCOMPLETE"
  )) {
    process.exitCode = 1;
  }
  return result;
}

if (require.main === module) observe();

module.exports = { resolveLanguageMechanicProfiles, observe, kernelAdmission };
