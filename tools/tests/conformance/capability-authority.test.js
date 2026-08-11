"use strict";

const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { AjvSchemaAdmission } = require("../../../artifacts/tools/dist/adapters/contracts/ajv-schema-admission.cjs");
const { evaluateCapabilityAuthorityV2 } = require("../../capabilities/evaluates-capability-authority-v2");

const REPO_ROOT = path.resolve(__dirname, "../../..");
const admission = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel", "schemas"));

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

for (const capabilityId of [
  "workspace-governance",
  "kernel-implementation-admission",
  "conformance-evidence-publication",
  "structural-model-projection",
  "execution-vector-projection",
  "projected-implementation-promotion",
  "consumer-capability-compilation",
  "consumer-assurance",
  "realization-planning",
  "api-interface-projection"
]) {
  test(`${capabilityId} authority is schema-valid and completely bound`, () => {
    const root = path.join(REPO_ROOT, "capabilities", "sda-tooling", capabilityId);
    const capability = readJson(path.join(root, "capability.json"));
    const providers = readJson(path.join(root, "provider-bindings.json"));
    const observations = readJson(path.join(root, "observation-bindings.json"));
    const schemaResult = admission.validate(capability, "capability.v2.schema.json");
    assert.equal(schemaResult.valid, true, JSON.stringify(schemaResult.errors, null, 2));
    assert.deepEqual(evaluateCapabilityAuthorityV2(capability, providers, observations), {
      disposition: "SATISFIED",
      issues: []
    });
    for (const binding of providers.bindings) {
      assert.ok(fs.existsSync(path.join(REPO_ROOT, binding.implementationRef)), binding.implementationRef);
    }
    for (const binding of observations.bindings) {
      assert.ok(fs.existsSync(path.join(REPO_ROOT, binding.configurationRef)), binding.configurationRef);
    }
    if (["workspace-governance", "kernel-implementation-admission", "conformance-evidence-publication", "consumer-capability-compilation", "consumer-assurance", "realization-planning", "api-interface-projection"].includes(capabilityId)) {
      const contractsDirectory = path.join(root, "contracts");
      const contractSchemas = fs.readdirSync(contractsDirectory)
        .filter((file) => file.endsWith(".schema.json"))
        .map((file) => readJson(path.join(contractsDirectory, file)));
      const contractIds = capability.scenarios.flatMap((scenario) => [
        scenario.input.contract.contractId,
        scenario.outcome.evidence.contract.contractId
      ]);
      for (const contractId of contractIds) {
        const schema = contractSchemas.find((candidate) => candidate.$id.endsWith(`/${contractId}.schema.json`));
        assert.ok(schema, `${capabilityId} has no contract schema for ${contractId}`);
        assert.equal(schema.additionalProperties, false, `${contractId} must close its top-level contract shape`);
        assert.ok(Array.isArray(schema.required) && schema.required.length > 0,
          `${contractId} must declare required evidence or input fields`);
      }
    }
  });
}
