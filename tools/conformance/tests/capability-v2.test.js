"use strict";

const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { validate } = require("../validates-schema-instance");
const { REPO_ROOT } = require("../discovers-language-bindings");
const { adaptV1CapabilityToV2, adaptScenarioV2ToKernelV1 } = require("../../compatibility/adapts-v1-capability-to-v2");
const { evaluateCapabilityAuthorityV2 } = require("../../capabilities/evaluates-capability-authority-v2");

const v1Capability = JSON.parse(fs.readFileSync(
  path.join(REPO_ROOT, "examples", "generic-capability", "projected", "capability.json"),
  "utf8"
));

function bindingsFor(capability) {
  return {
    providers: {
      bindingType: "responsibility-provider-bindings.v1",
      bindings: capability.scenarios.map((scenario) => ({
        responsibilityId: scenario.event.responsibility.responsibilityId,
        providerId: `${scenario.scenarioId}-provider.v1`,
        implementationRef: `providers/${scenario.scenarioId}.js`,
        requires: []
      }))
    },
    observations: {
      bindingType: "observation-bindings.v1",
      bindings: capability.scenarios.flatMap((scenario) =>
        scenario.outcome.obligation.observableConditions.map((condition) => ({
          conditionId: condition.conditionId,
          evaluatorId: `${condition.conditionId}-evaluator.v1`,
          evidenceContractId: scenario.outcome.evidence.contract.contractId
        })))
    }
  };
}

test("v1 capability compatibility is explicit and produces valid v2 authority", () => {
  const adapted = adaptV1CapabilityToV2(v1Capability);
  const validation = validate(adapted, "capability.v2.schema.json");
  assert.ok(validation.valid, JSON.stringify(validation.errors, null, 2));
  assert.equal(adapted.compatibility.derivation, "legacy-derived");
  assert.ok(adapted.scenarios.every((scenario) => scenario.compatibility.derivedFields.length === 3));
  assert.deepEqual(adaptScenarioV2ToKernelV1(adapted.scenarios[0]).input, v1Capability.scenarios[0].input);
});

test("native v2 authority rejects provider implementation leakage", () => {
  const adapted = adaptV1CapabilityToV2(v1Capability);
  adapted.scenarios[0].event.responsibility.implementationRef = "providers/leaked.js";
  const validation = validate(adapted, "capability.v2.schema.json");
  assert.equal(validation.valid, false);
});

test("v2 scenarios require responsibility, obligation, evidence, and experience", () => {
  const adapted = adaptV1CapabilityToV2(v1Capability);
  for (const property of ["responsibility"]) {
    const candidate = structuredClone(adapted);
    delete candidate.scenarios[0].event[property];
    assert.equal(validate(candidate, "capability.v2.schema.json").valid, false);
  }
  for (const property of ["obligation", "evidence", "experience"]) {
    const candidate = structuredClone(adapted);
    delete candidate.scenarios[0].outcome[property];
    assert.equal(validate(candidate, "capability.v2.schema.json").valid, false);
  }
});

test("semantic closure requires every responsibility and observable condition to be bound", () => {
  const adapted = adaptV1CapabilityToV2(v1Capability);
  const { providers, observations } = bindingsFor(adapted);
  assert.deepEqual(evaluateCapabilityAuthorityV2(adapted, providers, observations), {
    disposition: "SATISFIED",
    issues: []
  });

  observations.bindings.shift();
  const result = evaluateCapabilityAuthorityV2(adapted, providers, observations);
  assert.equal(result.disposition, "NOT_SATISFIED");
  assert.equal(result.issues[0].code, "UNBOUND_OBSERVABLE_CONDITION");
});

test("the executable tooling capability is valid and completely bound", () => {
  const root = path.join(REPO_ROOT, "capabilities", "sda-tooling", "kernel-implementation-admission");
  const capability = JSON.parse(fs.readFileSync(path.join(root, "capability.json"), "utf8"));
  const providers = JSON.parse(fs.readFileSync(path.join(root, "provider-bindings.json"), "utf8"));
  const observations = JSON.parse(fs.readFileSync(path.join(root, "observation-bindings.json"), "utf8"));
  assert.deepEqual(evaluateCapabilityAuthorityV2(capability, providers, observations), {
    disposition: "SATISFIED",
    issues: []
  });
});

test("the executable workspace governance capability is valid and completely bound", () => {
  const root = path.join(REPO_ROOT, "capabilities", "sda-tooling", "workspace-governance");
  const capability = JSON.parse(fs.readFileSync(path.join(root, "capability.json"), "utf8"));
  const providers = JSON.parse(fs.readFileSync(path.join(root, "provider-bindings.json"), "utf8"));
  const observations = JSON.parse(fs.readFileSync(path.join(root, "observation-bindings.json"), "utf8"));
  assert.deepEqual(evaluateCapabilityAuthorityV2(capability, providers, observations), {
    disposition: "SATISFIED",
    issues: []
  });
});

test("the executable structural model projection capability is valid and completely bound", () => {
  const root = path.join(REPO_ROOT, "capabilities", "sda-tooling", "structural-model-projection");
  const capability = JSON.parse(fs.readFileSync(path.join(root, "capability.json"), "utf8"));
  const providers = JSON.parse(fs.readFileSync(path.join(root, "provider-bindings.json"), "utf8"));
  const observations = JSON.parse(fs.readFileSync(path.join(root, "observation-bindings.json"), "utf8"));
  assert.deepEqual(evaluateCapabilityAuthorityV2(capability, providers, observations), {
    disposition: "SATISFIED",
    issues: []
  });
});

for (const capabilityId of ["execution-vector-projection", "projected-implementation-promotion"]) {
  test(`the executable ${capabilityId} capability is valid and completely bound`, () => {
    const root = path.join(REPO_ROOT, "capabilities", "sda-tooling", capabilityId);
    const capability = JSON.parse(fs.readFileSync(path.join(root, "capability.json"), "utf8"));
    const providers = JSON.parse(fs.readFileSync(path.join(root, "provider-bindings.json"), "utf8"));
    const observations = JSON.parse(fs.readFileSync(path.join(root, "observation-bindings.json"), "utf8"));
    assert.ok(validate(capability, "capability.v2.schema.json").valid);
    assert.deepEqual(evaluateCapabilityAuthorityV2(capability, providers, observations), {
      disposition: "SATISFIED",
      issues: []
    });
  });
}
