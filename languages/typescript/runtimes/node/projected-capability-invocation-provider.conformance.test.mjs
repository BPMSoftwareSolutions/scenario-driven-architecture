import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { canonicalDigest } from "./native-mechanic-primitives.mjs";
import { createProjectedCapabilityInvocationProvider } from "./projected-capability-invocation-provider.mjs";

function digest(value) {
  return `sha256:${crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;
}

function encodedDigest(value) {
  return `sha256:${crypto.createHash("sha256").update(value).digest("hex")}`;
}

function write(directory, name, value) {
  const encoded = JSON.stringify(value);
  fs.writeFileSync(path.join(directory, name), encoded, "utf8");
  return encoded;
}

// One projected child application: a terminal scenario whose one operation is
// an authority transformation, so the legacy platform executes it without any
// external effect.
function writeChildApplication(directory, options = {}) {
  const scenarioId = "child-scenario";
  const portBindingId = "port:child-value";
  const capabilityAuthorityDigest = options.capabilityAuthorityDigest ?? digest({ capabilityId: "kernel-composition-child" });
  const plan = {
    executionEmbodimentPlanType: "consumer-execution-embodiment-plan.v1",
    target: "node",
    capabilityId: "kernel-composition-child",
    source: {
      queryType: "projected-consumer-conformance-query.v1",
      queryId: "child-query",
      queryDigest: digest({ queryId: "child-query" }),
      capabilityAuthorityDigest,
      mechanicResolutionDigest: digest({ providerCapabilityId: "sda-authority-transformation-port.v1" })
    },
    rootNodeId: scenarioId,
    nodes: [{
      nodeId: scenarioId,
      scenario: {
        scenarioId,
        input: { inputId: `${scenarioId}-input`, contract: { contractId: "child-request.v1" } },
        event: { eventId: `${scenarioId}-event`, executionAuthorityId: `${scenarioId}-authority.v1` },
        outcome: { outcomeId: `${scenarioId}-outcome`, contract: { contractId: "child-result.v1" }, terminal: true }
      },
      operations: [{ operationId: `${scenarioId}.operation.1`, mechanicBindingId: portBindingId }],
      transition: null
    }],
    mechanicBindings: [{
      bindingId: "contract-admission",
      mechanicType: "contract-admission",
      providerCapabilityId: "sda-fixture-contract-validator.v1",
      provider: "node-native-test-provider",
      implementationRef: "languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs",
      configuration: {}
    }, {
      bindingId: portBindingId,
      mechanicType: "event-port",
      providerCapabilityId: "sda-authority-transformation-port.v1",
      provider: "node-native-test-provider",
      implementationRef: "languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs",
      configuration: options.expression ?? { expression: { op: "path", from: "input", path: "" } }
    }],
    conformance: {
      queryId: "child-query",
      platformMechanics: { disposition: "RESOLVED", resolutions: [] },
      executableOrigin: { disposition: "PROJECTED_ONLY" },
      closures: [{ closureId: "compiled-test-closure", evaluation: "compiled", disposition: "PASS", findings: [] }]
    },
    requiredProviderCapabilityIds: ["sda-fixture-contract-validator.v1", "sda-authority-transformation-port.v1"].sort()
  };
  const encodedPlan = write(directory, "child-plan.json", plan);
  write(directory, "child-fixtures.json", { fixtureType: "consumer-capability-fixtures.v1", fixtures: [] });
  write(directory, "child-sterility.json", { disposition: "PURE_PROJECTION_CONFORMS" });
  const binding = {
    bindingType: "projected-consumer-application-binding.v2",
    executionPlan: "child-plan.json",
    executionPlanDigest: encodedDigest(encodedPlan),
    fixtures: "child-fixtures.json",
    mechanicalSterility: "child-sterility.json"
  };
  write(directory, "child-binding.json", binding);
  return { binding, plan, capabilityAuthorityDigest };
}

function portConfiguration(child, overrides = {}) {
  return {
    bindingRef: "child-binding.json",
    bindingDigest: canonicalDigest(child.binding),
    capabilityAuthorityDigest: child.capabilityAuthorityDigest,
    requestPath: "childRequest",
    resultMode: "bind-outcome",
    resultPath: "childResult",
    lineageMode: "retain-nested-execution",
    ...overrides
  };
}

function portContext(directory, configuration, rootExecutionId = "provider.test.execution") {
  return {
    bindingBase: directory,
    rootExecutionId,
    configuration: {
      binding: {
        portId: "composed-child-port",
        platformCapabilityId: "sda-projected-capability-invocation-port.v2",
        configuration
      }
    }
  };
}

test("the kernel provider executes a separately projected child and binds its outcome into the carrier", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sda-kernel-composition-"));
  try {
    const child = writeChildApplication(directory, {
      expression: { expression: { op: "object", fields: {
        received: { op: "path", from: "input", path: "request" },
        composed: { op: "literal", value: true }
      } } }
    });
    const provider = createProjectedCapabilityInvocationProvider({});
    const carrier = { childRequest: { request: "proof" }, metadata: { correlationId: "preserved" } };
    const outcome = await provider(carrier, portContext(directory, portConfiguration(child)));
    assert.deepEqual(outcome.outcomeValue, { ...carrier, childResult: { received: "proof", composed: true } });
    assert.deepEqual(carrier, { childRequest: { request: "proof" }, metadata: { correlationId: "preserved" } }, "the provider must not mutate the carrier");
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("replace-carrier returns the child outcome and a false invocation condition preserves the carrier", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sda-kernel-composition-"));
  try {
    const child = writeChildApplication(directory);
    const provider = createProjectedCapabilityInvocationProvider({});
    const request = { childRequest: { value: 7 } };
    const replaced = await provider(request, portContext(directory, portConfiguration(child, { resultMode: "replace-carrier" })));
    assert.deepEqual(replaced.outcomeValue, { value: 7 });

    const skipped = await provider(request, portContext(directory, portConfiguration(child, {
      invocationCondition: { path: "switchRequired", equals: true, whenFalse: "preserve-carrier" }
    })));
    assert.deepEqual(skipped.outcomeValue, request);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("a mismatched binding or authority digest fails before the child executes", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sda-kernel-composition-"));
  try {
    const child = writeChildApplication(directory);
    const provider = createProjectedCapabilityInvocationProvider({});
    await assert.rejects(
      provider({ childRequest: {} }, portContext(directory, portConfiguration(child, { bindingDigest: `sha256:${"0".repeat(64)}` }))),
      /PROJECTED_CAPABILITY_BINDING_DIGEST_MISMATCH/);
    await assert.rejects(
      provider({ childRequest: {} }, portContext(directory, portConfiguration(child, { capabilityAuthorityDigest: `sha256:${"0".repeat(64)}` }))),
      /PROJECTED_CAPABILITY_AUTHORITY_DIGEST_MISMATCH/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("a missing request path fails closed", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sda-kernel-composition-"));
  try {
    const child = writeChildApplication(directory);
    const provider = createProjectedCapabilityInvocationProvider({});
    await assert.rejects(
      provider({}, portContext(directory, portConfiguration(child))),
      /PROJECTED_CAPABILITY_REQUEST_PATH_MISSING/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

function declaredApplication(child) {
  return {
    bindingDocument: JSON.stringify(child.binding),
    executionPlanDocument: JSON.stringify(child.plan),
    fixturesDocument: JSON.stringify({ fixtureType: "consumer-capability-fixtures.v1", fixtures: [] }),
    mechanicalSterilityDocument: JSON.stringify({ disposition: "PURE_PROJECTION_CONFORMS" })
  };
}

test("a declared application composes from its documents without reading any path", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sda-kernel-composition-"));
  const child = writeChildApplication(directory, {
    expression: { expression: { op: "object", fields: {
      received: { op: "path", from: "input", path: "request" },
      composed: { op: "literal", value: true }
    } } }
  });
  // The declared composition must not consult the file system: remove the tree
  // the legacy binding would have read before invoking.
  fs.rmSync(directory, { recursive: true, force: true });
  const provider = createProjectedCapabilityInvocationProvider({});
  const carrier = { childRequest: { request: "proof" }, metadata: { correlationId: "preserved" } };
  const configuration = { ...portConfiguration(child), bindingRef: undefined, declaredApplication: declaredApplication(child) };
  delete configuration.bindingRef;
  const outcome = await provider(carrier, portContext(directory, configuration));
  assert.deepEqual(outcome.outcomeValue, { ...carrier, childResult: { received: "proof", composed: true } });
  assert.deepEqual(carrier, { childRequest: { request: "proof" }, metadata: { correlationId: "preserved" } }, "the provider must not mutate the carrier");
});

test("a declared application without a document or with a divergent plan digest fails closed", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sda-kernel-composition-"));
  const child = writeChildApplication(directory);
  fs.rmSync(directory, { recursive: true, force: true });
  const provider = createProjectedCapabilityInvocationProvider({});
  const carrier = { childRequest: {} };
  const complete = declaredApplication(child);
  const missing = { ...portConfiguration(child), declaredApplication: { ...complete, fixturesDocument: undefined } };
  delete missing.bindingRef;
  await assert.rejects(provider(carrier, portContext(directory, missing)), /DECLARED_APPLICATION_DOCUMENT_MISSING/);
  const divergent = { ...portConfiguration(child), declaredApplication: { ...complete, executionPlanDocument: `${complete.executionPlanDocument} ` } };
  delete divergent.bindingRef;
  await assert.rejects(provider(carrier, portContext(directory, divergent)), /CONSUMER_EXECUTION_PLAN_DIGEST_MISMATCH/);
});
