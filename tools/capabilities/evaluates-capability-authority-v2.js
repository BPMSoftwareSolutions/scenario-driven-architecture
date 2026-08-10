"use strict";

const path = require("node:path");
const { AjvSchemaAdmission } = require("../../artifacts/tools/dist/adapters/contracts/ajv-schema-admission.cjs");

const REPO_ROOT = path.resolve(__dirname, "../..");
const schemaAdmission = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel", "schemas"));
const validate = (instance, schemaFilename) => schemaAdmission.validate(instance, schemaFilename);

function duplicates(values) {
  const seen = new Set();
  const repeated = new Set();
  for (const value of values) {
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return [...repeated].sort();
}

function evaluateCapabilityAuthorityV2(capability, providerBindings, observationBindings) {
  const issues = [];
  const capabilityValidation = validate(capability, "capability.v2.schema.json");
  const providerValidation = validate(providerBindings, "responsibility-provider-binding.schema.json");
  const observationValidation = validate(observationBindings, "observation-binding.schema.json");
  if (!capabilityValidation.valid) issues.push({ code: "INVALID_CAPABILITY", errors: capabilityValidation.errors });
  if (!providerValidation.valid) issues.push({ code: "INVALID_PROVIDER_BINDINGS", errors: providerValidation.errors });
  if (!observationValidation.valid) issues.push({ code: "INVALID_OBSERVATION_BINDINGS", errors: observationValidation.errors });
  if (issues.length > 0) return { disposition: "NOT_SATISFIED", issues };

  const responsibilityIds = capability.scenarios.map((scenario) => scenario.event.responsibility.responsibilityId);
  const conditionEvidenceContracts = new Map();
  for (const scenario of capability.scenarios) {
    for (const condition of scenario.outcome.obligation.observableConditions) {
      conditionEvidenceContracts.set(condition.conditionId, scenario.outcome.evidence.contract.contractId);
    }
  }
  const conditionIds = [...conditionEvidenceContracts.keys()];
  const boundResponsibilityIds = providerBindings.bindings.map((binding) => binding.responsibilityId);
  const boundConditionIds = observationBindings.bindings.map((binding) => binding.conditionId);

  for (const id of duplicates(responsibilityIds)) issues.push({ code: "DUPLICATE_RESPONSIBILITY", responsibilityId: id });
  for (const id of duplicates(conditionIds)) issues.push({ code: "DUPLICATE_CONDITION", conditionId: id });
  for (const id of duplicates(boundResponsibilityIds)) issues.push({ code: "AMBIGUOUS_PROVIDER_BINDING", responsibilityId: id });
  for (const id of duplicates(boundConditionIds)) issues.push({ code: "AMBIGUOUS_OBSERVATION_BINDING", conditionId: id });

  for (const responsibilityId of responsibilityIds) {
    if (!boundResponsibilityIds.includes(responsibilityId)) {
      issues.push({ code: "UNBOUND_RESPONSIBILITY", responsibilityId });
    }
  }
  for (const conditionId of conditionIds) {
    const binding = observationBindings.bindings.find((candidate) => candidate.conditionId === conditionId);
    if (!binding) {
      issues.push({ code: "UNBOUND_OBSERVABLE_CONDITION", conditionId });
    } else if (binding.evidenceContractId !== conditionEvidenceContracts.get(conditionId)) {
      issues.push({
        code: "EVIDENCE_CONTRACT_MISMATCH",
        conditionId,
        expectedContractId: conditionEvidenceContracts.get(conditionId),
        actualContractId: binding.evidenceContractId
      });
    }
  }
  for (const responsibilityId of boundResponsibilityIds) {
    if (!responsibilityIds.includes(responsibilityId)) issues.push({ code: "ORPHAN_PROVIDER_BINDING", responsibilityId });
  }
  for (const conditionId of boundConditionIds) {
    if (!conditionIds.includes(conditionId)) issues.push({ code: "ORPHAN_OBSERVATION_BINDING", conditionId });
  }

  return { disposition: issues.length === 0 ? "SATISFIED" : "NOT_SATISFIED", issues };
}

module.exports = { evaluateCapabilityAuthorityV2 };
