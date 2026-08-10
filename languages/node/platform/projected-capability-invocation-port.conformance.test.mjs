import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import bind, { platformMechanics } from "./admitted-consumer-platform.mjs";

function digest(value) {
  return `sha256:${crypto.createHash("sha256").update(platformMechanics.canonicalize(value)).digest("hex")}`;
}

function write(directory, name, value) {
  fs.writeFileSync(path.join(directory, name), JSON.stringify(value), "utf8");
}

function createComposedApplications(directory, digestOverrides = {}) {
  const childBinding = {
    capability: "child-capability.json",
    query: "child-query.json",
    fixtures: "child-fixtures.json",
    mechanicalSterility: "child-sterility.json"
  };
  const childCapability = {
    capabilityId: "market-intelligence-child",
    rootScenarioId: "return-request",
    transitions: [],
    scenarios: [{
      scenarioId: "return-request",
      input: { contract: { contractId: "request.v1" } },
      event: { executionAuthorityId: "return-request.v1" },
      outcome: { terminal: true, contract: { contractId: "result.v1" } }
    }]
  };
  write(directory, "child-binding.json", childBinding);
  write(directory, "child-capability.json", childCapability);
  write(directory, "child-query.json", {
    expectedTelemetry: { scenarios: [{ scenarioId: "return-request", steps: ["input-admitted", "authority-resolved", "event-executed", "outcome-admitted", "transition-evaluated"] }] },
    authorityGraph: {
      interfaceAuthority: {
        contractValidatorCapabilityId: "sda-fixture-contract-validator.v1",
        portBindings: [{
          portId: "return-request-value",
          platformCapabilityId: "sda-authority-transformation-port.v1",
          configuration: { expression: { op: "path", from: "input" } }
        }],
        projectionBindings: []
      },
      executionAuthorities: [{ id: "return-request.v1", owningScenarioId: "return-request", operations: [{ kind: "invoke-port", portId: "return-request-value" }] }]
    }
  });
  write(directory, "child-fixtures.json", { fixtureType: "consumer-capability-fixtures.v1", fixtures: [] });
  write(directory, "child-sterility.json", { disposition: "PURE_PROJECTION_CONFORMS" });

  write(directory, "parent-binding.json", {
    capability: "parent-capability.json",
    query: "parent-query.json",
    fixtures: "parent-fixtures.json",
    mechanicalSterility: "parent-sterility.json"
  });
  write(directory, "parent-capability.json", {
    capabilityId: "parent-carrier-composition",
    rootScenarioId: "compose-market-intelligence",
    transitions: [],
    scenarios: [{
      scenarioId: "compose-market-intelligence",
      input: { contract: { contractId: "carrier.v1" } },
      event: { executionAuthorityId: "compose-market-intelligence.v1" },
      outcome: { terminal: true, contract: { contractId: "carrier.v1" } }
    }]
  });
  write(directory, "parent-query.json", {
    expectedTelemetry: { scenarios: [{ scenarioId: "compose-market-intelligence", steps: ["input-admitted", "authority-resolved", "event-executed", "outcome-admitted", "transition-evaluated"] }] },
    authorityGraph: {
      interfaceAuthority: {
        contractValidatorCapabilityId: "sda-fixture-contract-validator.v1",
        portBindings: [{
          portId: "resolve-market-intelligence",
          platformCapabilityId: "sda-projected-capability-invocation-port.v2",
          configuration: {
            bindingRef: "child-binding.json",
            bindingDigest: digestOverrides.bindingDigest ?? digest(childBinding),
            capabilityAuthorityDigest: digestOverrides.capabilityAuthorityDigest ?? digest(childCapability),
            requestPath: "marketRequest",
            resultPath: "marketIntelligence",
            lineageMode: "retain-nested-execution"
          }
        }],
        projectionBindings: []
      },
      executionAuthorities: [{
        id: "compose-market-intelligence.v1",
        owningScenarioId: "compose-market-intelligence",
        operations: [{ kind: "invoke-port", portId: "resolve-market-intelligence" }]
      }]
    }
  });
  write(directory, "parent-fixtures.json", { fixtureType: "consumer-capability-fixtures.v1", fixtures: [] });
  write(directory, "parent-sterility.json", { disposition: "PURE_PROJECTION_CONFORMS" });
  return bind(pathToFileURL(path.join(directory, "host.mjs")).href, "parent-binding.json");
}

test("projected capability invocation executes a separately bound capability", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sda-capability-invocation-"));
  try {
    const write = (name, value) => fs.writeFileSync(path.join(directory, name), JSON.stringify(value), "utf8");
    write("binding.json", {
      capability: "capability.json",
      query: "query.json",
      fixtures: "fixtures.json",
      mechanicalSterility: "sterility.json"
    });
    write("capability.json", {
      capabilityId: "invoked-proof",
      rootScenarioId: "return-proof",
      transitions: [],
      scenarios: [{
        scenarioId: "return-proof",
        input: { contract: { contractId: "proof.v1" } },
        event: { executionAuthorityId: "return-proof.v1" },
        outcome: { terminal: true, contract: { contractId: "proof.v1" } }
      }]
    });
    write("query.json", {
      expectedTelemetry: { scenarios: [{ scenarioId: "return-proof", steps: ["input-admitted", "authority-resolved", "event-executed", "outcome-admitted", "transition-evaluated"] }] },
      authorityGraph: {
        interfaceAuthority: {
          contractValidatorCapabilityId: "sda-fixture-contract-validator.v1",
          portBindings: [{ portId: "proof-value", platformCapabilityId: "sda-declarative-value-port.v1", configuration: { outcome: { proof: "invoked" } } }],
          projectionBindings: []
        },
        executionAuthorities: [{ id: "return-proof.v1", owningScenarioId: "return-proof", operations: [{ kind: "invoke-port", portId: "proof-value" }] }]
      }
    });
    write("fixtures.json", { fixtureType: "consumer-capability-fixtures.v1", fixtures: [] });
    write("sterility.json", { disposition: "PURE_PROJECTION_CONFORMS" });

    const result = await platformMechanics.invokeProjectedCapability("binding.json", { request: "proof" }, {
      baseUrl: pathToFileURL(path.join(directory, "host.mjs")),
      rootExecutionId: "host.execution.invoked-proof"
    });
    assert.equal(result.disposition, "terminated");
    assert.deepEqual(result.outcome, { proof: "invoked" });
    assert.equal(result.executions[0].rootExecutionId, "host.execution.invoked-proof");
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("v2 binds only the child outcome into a preserved parent carrier and retains nested testimony", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sda-capability-composition-"));
  try {
    const execute = createComposedApplications(directory);
    const input = {
      marketRequest: { scope: "child-only" },
      candidateRequest: { candidate: "parent-owned" },
      marketIntelligence: null,
      parentMetadata: { correlationId: "preserved" }
    };
    const result = await execute(input);
    assert.equal(result.disposition, "terminated");
    assert.deepEqual(result.outcome, {
      ...input,
      marketIntelligence: { scope: "child-only" }
    });
    assert.deepEqual(input.marketIntelligence, null);
    assert.equal(result.nestedExecutions.length, 1);
    const testimony = result.nestedExecutions[0];
    assert.equal(testimony.testimonyType, "nested-capability-execution-testimony.v1");
    assert.equal(testimony.capabilityId, "market-intelligence-child");
    assert.equal(testimony.disposition, "terminated");
    assert.equal(testimony.executions.length, 1);
    assert.equal(testimony.observations.length, 5);
    assert.match(testimony.bindingDigest, /^sha256:[a-f0-9]{64}$/);
    assert.match(testimony.capabilityAuthorityDigest, /^sha256:[a-f0-9]{64}$/);
    assert.match(testimony.nestedExecutionDigest, /^sha256:[a-f0-9]{64}$/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

for (const [label, overrides, errorCode] of [
  ["binding", { bindingDigest: `sha256:${"0".repeat(64)}` }, "PROJECTED_CAPABILITY_BINDING_DIGEST_MISMATCH"],
  ["capability authority", { capabilityAuthorityDigest: `sha256:${"0".repeat(64)}` }, "PROJECTED_CAPABILITY_AUTHORITY_DIGEST_MISMATCH"]
]) {
  test(`v2 rejects a mismatched ${label} digest before child invocation`, async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sda-capability-composition-digest-"));
    try {
      const execute = createComposedApplications(directory, overrides);
      const result = await execute({ marketRequest: { scope: "child-only" }, parentMetadata: { preserved: true } });
      assert.equal(result.disposition, "failed");
      assert.match(result.errorCode, new RegExp(`^${errorCode}`));
      assert.equal(result.nestedExecutions, undefined);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
}
