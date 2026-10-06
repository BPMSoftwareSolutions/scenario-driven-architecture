import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { canonicalApplicationDigest } from "./canonical-application-digest.mjs";
import {
  composeApplicationWithReferences, composePlanApplication, createDeclaredApplicationSession,
  platformMechanics, resolvedNestedApplication
} from "./admitted-consumer-platform.mjs";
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
    bindingDigest: canonicalApplicationDigest(child.binding),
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

// A parent plan that invokes the child named by its own nested `bindingRef`, or
// by the supplied port configuration (an `applicationRef` binding).
function writeParentApplication(directory, child, configuration) {
  const plan = {
    executionEmbodimentPlanType: "consumer-execution-embodiment-plan.v1",
    target: "node",
    capabilityId: "kernel-composition-parent",
    source: {
      queryType: "projected-consumer-conformance-query.v1",
      queryId: "parent-query",
      queryDigest: digest({ queryId: "parent-query" }),
      capabilityAuthorityDigest: digest({ capabilityId: "kernel-composition-parent" }),
      mechanicResolutionDigest: digest({ providerCapabilityId: "sda-projected-capability-invocation-port.v2" })
    },
    rootNodeId: "parent-scenario",
    nodes: [{
      nodeId: "parent-scenario",
      scenario: {
        scenarioId: "parent-scenario",
        input: { inputId: "parent-scenario-input", contract: { contractId: "parent-request.v1" } },
        event: { eventId: "parent-scenario-event", executionAuthorityId: "parent-scenario-authority.v1" },
        outcome: { outcomeId: "parent-scenario-outcome", contract: { contractId: "parent-result.v1" }, terminal: true }
      },
      operations: [{ operationId: "parent-scenario.operation.1", mechanicBindingId: "port:child" }],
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
      bindingId: "port:child",
      mechanicType: "event-port",
      providerCapabilityId: "sda-projected-capability-invocation-port.v2",
      provider: "node-native-test-provider",
      implementationRef: "languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs",
      configuration: configuration ?? {
        bindingRef: "child-binding.json",
        bindingDigest: canonicalApplicationDigest(child.binding),
        capabilityAuthorityDigest: child.capabilityAuthorityDigest,
        requestPath: "childRequest",
        resultPath: "childResult",
        lineageMode: "retain-nested-execution"
      }
    }],
    conformance: {
      queryId: "parent-query",
      platformMechanics: { disposition: "RESOLVED", resolutions: [] },
      executableOrigin: { disposition: "PROJECTED_ONLY" },
      closures: [{ closureId: "compiled-test-closure", evaluation: "compiled", disposition: "PASS", findings: [] }]
    },
    requiredProviderCapabilityIds: ["sda-fixture-contract-validator.v1", "sda-projected-capability-invocation-port.v2"].sort()
  };
  const encodedPlan = write(directory, "parent-plan.json", plan);
  write(directory, "parent-fixtures.json", { fixtureType: "consumer-capability-fixtures.v1", fixtures: [] });
  write(directory, "parent-sterility.json", { disposition: "PURE_PROJECTION_CONFORMS" });
  const binding = {
    bindingType: "projected-consumer-application-binding.v2",
    executionPlan: "parent-plan.json",
    executionPlanDigest: encodedDigest(encodedPlan),
    fixtures: "parent-fixtures.json",
    mechanicalSterility: "parent-sterility.json"
  };
  write(directory, "parent-binding.json", binding);
  return { binding, plan };
}

test("a declared application resolves its plan's nested bindingRef from nestedApplications without reading a path", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sda-kernel-nested-"));
  const child = writeChildApplication(directory);
  const parent = writeParentApplication(directory, child);
  const declaredChild = {
    bindingDocument: fs.readFileSync(path.join(directory, "child-binding.json"), "utf8"),
    executionPlanDocument: fs.readFileSync(path.join(directory, "child-plan.json"), "utf8"),
    fixturesDocument: fs.readFileSync(path.join(directory, "child-fixtures.json"), "utf8"),
    mechanicalSterilityDocument: fs.readFileSync(path.join(directory, "child-sterility.json"), "utf8")
  };
  const declaredParent = {
    bindingDocument: fs.readFileSync(path.join(directory, "parent-binding.json"), "utf8"),
    executionPlanDocument: fs.readFileSync(path.join(directory, "parent-plan.json"), "utf8"),
    fixturesDocument: fs.readFileSync(path.join(directory, "parent-fixtures.json"), "utf8"),
    mechanicalSterilityDocument: fs.readFileSync(path.join(directory, "parent-sterility.json"), "utf8"),
    nestedApplications: { "child-binding.json": declaredChild }
  };
  // The declared composition must not consult the file system: remove the tree
  // both the parent and the nested child would have been read from.
  fs.rmSync(directory, { recursive: true, force: true });
  const result = await platformMechanics.invokeScenario(composePlanApplication(declaredParent), { childRequest: { value: 5 } });
  assert.equal(result.disposition, "terminated");
  assert.deepEqual(result.outcome, { childRequest: { value: 5 }, childResult: { value: 5 } });
  const withoutNested = { ...declaredParent };
  delete withoutNested.nestedApplications;
  const unresolved = await platformMechanics.invokeScenario(composePlanApplication(withoutNested), { childRequest: { value: 5 } });
  assert.equal(unresolved.disposition, "failed");
  assert.match(String(unresolved.errorCode ?? ""), /Invalid URL/);
  assert.equal(parent.plan.mechanicBindings[1].configuration.bindingRef, "child-binding.json");
});

function applicationReference(ref, declared) {
  return { ref, digest: canonicalApplicationDigest(declared) };
}

function declaredPortConfiguration(child, applicationRef, overrides = {}) {
  return {
    applicationRef,
    bindingDigest: canonicalApplicationDigest(child.binding),
    capabilityAuthorityDigest: child.capabilityAuthorityDigest,
    requestPath: "childRequest",
    resultMode: "bind-outcome",
    resultPath: "childResult",
    lineageMode: "retain-nested-execution",
    ...overrides
  };
}

test("an applicationRef resolves through the host seam, verifies the digest and matches the inline form", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sda-application-reference-"));
  const child = writeChildApplication(directory, {
    expression: { expression: { op: "object", fields: {
      received: { op: "path", from: "input", path: "request" },
      composed: { op: "literal", value: true }
    } } }
  });
  fs.rmSync(directory, { recursive: true, force: true });
  const declared = declaredApplication(child);
  const observed = [];
  const provider = createProjectedCapabilityInvocationProvider({
    resolveDeclaredApplication: async (ref, digest) => {
      observed.push([ref, digest]);
      return declared;
    }
  });
  const carrier = { childRequest: { request: "proof" } };
  const reference = applicationReference("fixture:kernel-composition-child", declared);
  const referenced = await provider(carrier, portContext("/unused", declaredPortConfiguration(child, reference)));
  assert.deepEqual(referenced.outcomeValue, { ...carrier, childResult: { received: "proof", composed: true } });
  assert.deepEqual(observed, [["fixture:kernel-composition-child", reference.digest]]);
  const inline = await provider(carrier, portContext("/unused", declaredPortConfiguration(child, undefined, {
    applicationRef: undefined, declaredApplication: declared
  })));
  assert.deepEqual(referenced, inline);
});

test("a reference shared across two levels is resolved and composed once", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sda-application-reference-memo-"));
  const child = writeChildApplication(directory);
  fs.rmSync(directory, { recursive: true, force: true });
  const grandchildDeclared = declaredApplication(child);
  const grandchildReference = applicationReference("fixture:grandchild", grandchildDeclared);
  const childDeclared = {
    ...declaredApplication(child),
    nestedApplications: { "grandchild-binding.json": { applicationRef: grandchildReference } }
  };
  const childReference = applicationReference("fixture:child", childDeclared);
  const parentDeclared = {
    ...declaredApplication(child),
    nestedApplications: {
      "first/child.json": { applicationRef: childReference },
      "second/grandchild.json": { applicationRef: grandchildReference }
    }
  };
  const resolved = new Map([
    ["fixture:child", childDeclared],
    ["fixture:grandchild", grandchildDeclared]
  ]);
  const resolvedRefs = [];
  const application = await composeApplicationWithReferences(parentDeclared, createDeclaredApplicationSession({
    resolveDeclaredApplication: async (ref) => {
      resolvedRefs.push(ref);
      return resolved.get(ref);
    }
  }));
  assert.deepEqual(resolvedRefs, ["fixture:child", "fixture:grandchild"]);
  const firstChild = resolvedNestedApplication(application, "first/child.json");
  assert.equal(resolvedNestedApplication(firstChild, "grandchild-binding.json"),
    resolvedNestedApplication(application, "second/grandchild.json"));
});

test("a referenced application whose chain revisits a composed digest refuses with an application cycle", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sda-application-reference-cycle-"));
  const child = writeChildApplication(directory);
  fs.rmSync(directory, { recursive: true, force: true });
  const document = {
    ...declaredApplication(child),
    nestedApplications: {
      "b.json": { applicationRef: { ref: "fixture:b", digest: `sha256:${"1".repeat(64)}` } }
    }
  };
  const provider = createProjectedCapabilityInvocationProvider({
    resolveDeclaredApplication: async () => document
  });
  await assert.rejects(
    provider({ childRequest: {} }, portContext("/unused", declaredPortConfiguration(child, applicationReference("fixture:a", document)))),
    /PROJECTED_CAPABILITY_APPLICATION_CYCLE/);
});

test("an unresolved reference refuses and a divergent digest refuses before composition", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sda-application-reference-refusals-"));
  const child = writeChildApplication(directory);
  fs.rmSync(directory, { recursive: true, force: true });
  const declared = declaredApplication(child);
  const unresolved = createProjectedCapabilityInvocationProvider({ resolveDeclaredApplication: async () => undefined });
  await assert.rejects(
    unresolved({ childRequest: {} }, portContext("/unused", declaredPortConfiguration(child, applicationReference("fixture:missing", declared)))),
    /PROJECTED_CAPABILITY_APPLICATION_UNRESOLVED/);
  const divergent = createProjectedCapabilityInvocationProvider({ resolveDeclaredApplication: async () => declared });
  await assert.rejects(
    divergent({ childRequest: {} }, portContext("/unused", declaredPortConfiguration(child, {
      ref: "fixture:kernel-composition-child", digest: `sha256:${"0".repeat(64)}`
    }))),
    /PROJECTED_CAPABILITY_APPLICATION_DIGEST_MISMATCH/);
});

test("a reference form with no resolver bound fails closed", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sda-application-reference-missing-"));
  const child = writeChildApplication(directory);
  fs.rmSync(directory, { recursive: true, force: true });
  const provider = createProjectedCapabilityInvocationProvider({});
  await assert.rejects(
    provider({ childRequest: {} }, portContext("/unused", declaredPortConfiguration(child, applicationReference("fixture:child", declaredApplication(child))))),
    /PROJECTED_CAPABILITY_APPLICATION_REFERENCE_MISSING/);
});

test("a declared plan resolves a nested reference entry and a port configuration applicationRef", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sda-application-reference-plan-"));
  const child = writeChildApplication(directory);
  const childDeclared = {
    bindingDocument: fs.readFileSync(path.join(directory, "child-binding.json"), "utf8"),
    executionPlanDocument: fs.readFileSync(path.join(directory, "child-plan.json"), "utf8"),
    fixturesDocument: fs.readFileSync(path.join(directory, "child-fixtures.json"), "utf8"),
    mechanicalSterilityDocument: fs.readFileSync(path.join(directory, "child-sterility.json"), "utf8")
  };
  const childReference = applicationReference("fixture:plan-child", childDeclared);
  const nested = writeParentApplication(directory, child, {
    bindingRef: "child-binding.json",
    bindingDigest: canonicalApplicationDigest(child.binding),
    capabilityAuthorityDigest: child.capabilityAuthorityDigest,
    requestPath: "childRequest",
    resultPath: "childResult",
    lineageMode: "retain-nested-execution"
  });
  const parentPlan = fs.readFileSync(path.join(directory, "parent-plan.json"), "utf8");
  const parentBinding = fs.readFileSync(path.join(directory, "parent-binding.json"), "utf8");
  const parentFixtures = fs.readFileSync(path.join(directory, "parent-fixtures.json"), "utf8");
  const parentSterility = fs.readFileSync(path.join(directory, "parent-sterility.json"), "utf8");
  fs.rmSync(directory, { recursive: true, force: true });
  const session = createDeclaredApplicationSession({ resolveDeclaredApplication: async () => childDeclared });
  const nestedParent = await composeApplicationWithReferences({
    bindingDocument: parentBinding,
    executionPlanDocument: parentPlan,
    fixturesDocument: parentFixtures,
    mechanicalSterilityDocument: parentSterility,
    nestedApplications: { "child-binding.json": { applicationRef: childReference } }
  }, session);
  const nestedResult = await platformMechanics.invokeScenario(nestedParent, { childRequest: { value: 5 } });
  assert.equal(nestedResult.disposition, "terminated");
  assert.deepEqual(nestedResult.outcome, { childRequest: { value: 5 }, childResult: { value: 5 } });
  assert.equal(nested.plan.mechanicBindings[1].configuration.bindingRef, "child-binding.json");

  const referenceDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "sda-application-reference-port-"));
  const referenced = writeParentApplication(referenceDirectory, child, {
    applicationRef: childReference,
    bindingDigest: canonicalApplicationDigest(child.binding),
    capabilityAuthorityDigest: child.capabilityAuthorityDigest,
    requestPath: "childRequest",
    resultPath: "childResult",
    lineageMode: "retain-nested-execution"
  });
  const referencedPlan = fs.readFileSync(path.join(referenceDirectory, "parent-plan.json"), "utf8");
  const referencedBinding = fs.readFileSync(path.join(referenceDirectory, "parent-binding.json"), "utf8");
  fs.rmSync(referenceDirectory, { recursive: true, force: true });
  const referencedParent = await composeApplicationWithReferences({
    bindingDocument: referencedBinding,
    executionPlanDocument: referencedPlan,
    fixturesDocument: "{\"fixtureType\":\"consumer-capability-fixtures.v1\",\"fixtures\":[]}",
    mechanicalSterilityDocument: "{\"disposition\":\"PURE_PROJECTION_CONFORMS\"}"
  }, createDeclaredApplicationSession({ resolveDeclaredApplication: async () => childDeclared }));
  const referencedResult = await platformMechanics.invokeScenario(referencedParent, { childRequest: { value: 7 } });
  assert.equal(referencedResult.disposition, "terminated");
  assert.deepEqual(referencedResult.outcome, { childRequest: { value: 7 }, childResult: { value: 7 } });
  assert.equal(referenced.plan.mechanicBindings[1].configuration.applicationRef.ref, "fixture:plan-child");
});

// The shared corpus vectors: the same application-reference fixtures and
// expectations are run by the node, python and csharp providers.
const sharedReferenceCorpus = JSON.parse(fs.readFileSync(
  new URL("../../../../conformance/corpus/projected-capability-invocation/application-reference.v1.json", import.meta.url),
  "utf8"));

function sharedPortConfiguration(child, overrides = {}) {
  return {
    bindingDigest: canonicalApplicationDigest(child.binding),
    capabilityAuthorityDigest: child.capabilityAuthorityDigest,
    requestPath: "request",
    resultMode: "bind-outcome",
    resultPath: "result",
    lineageMode: "retain-nested-execution",
    ...overrides
  };
}

async function refuseWith(provider, configuration, refusalCode) {
  return assert.rejects(
    provider({ request: structuredClone(sharedReferenceCorpus.request) }, portContext("/unused", configuration)),
    new RegExp(refusalCode));
}

test("shared projected-application-reference corpus vectors", async (t) => {
  for (const vector of sharedReferenceCorpus.vectors) {
    await t.test(vector.vectorId, async () => {
      if (vector.assertion === "canonical-digest") {
        assert.equal(canonicalApplicationDigest(vector.document), vector.digest);
        return;
      }
      const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sda-shared-reference-"));
      try {
        const child = writeChildApplication(directory);
        fs.rmSync(directory, { recursive: true, force: true });
        const declared = declaredApplication(child);
        const reference = applicationReference("fixture:child", declared);
        if (vector.assertion === "inline-outcome") {
          const provider = createProjectedCapabilityInvocationProvider({});
          const result = await provider(
            { request: structuredClone(sharedReferenceCorpus.request) },
            portContext("/unused", sharedPortConfiguration(child, { declaredApplication: declared })));
          assert.deepEqual(result.outcomeValue, sharedReferenceCorpus.inlineOutcome);
          return;
        }
        if (vector.assertion === "reference-equivalence") {
          const referenced = await createProjectedCapabilityInvocationProvider({ resolveDeclaredApplication: async () => declared })(
            { request: structuredClone(sharedReferenceCorpus.request) },
            portContext("/unused", sharedPortConfiguration(child, { applicationRef: reference })));
          const inline = await createProjectedCapabilityInvocationProvider({})(
            { request: structuredClone(sharedReferenceCorpus.request) },
            portContext("/unused", sharedPortConfiguration(child, { declaredApplication: declared })));
          assert.deepEqual(referenced, inline);
          return;
        }
        if (vector.assertion === "resolved-once") {
          const grandchild = declared;
          const grandchildReference = applicationReference("fixture:grandchild", grandchild);
          const childDeclared = {
            ...declared,
            nestedApplications: { "grandchild.json": { applicationRef: grandchildReference } }
          };
          const childReference = applicationReference("fixture:child", childDeclared);
          const parentDeclared = {
            ...declared,
            nestedApplications: {
              "first.json": { applicationRef: childReference },
              "second.json": { applicationRef: grandchildReference }
            }
          };
          const resolvedRefs = [];
          const resolved = new Map([
            ["fixture:child", childDeclared],
            ["fixture:grandchild", grandchild]
          ]);
          const application = await composeApplicationWithReferences(parentDeclared, createDeclaredApplicationSession({
            resolveDeclaredApplication: async (ref) => {
              resolvedRefs.push(ref);
              return resolved.get(ref);
            }
          }));
          assert.deepEqual(resolvedRefs, vector.resolvedRefs);
          assert.equal(resolvedNestedApplication(resolvedNestedApplication(application, "first.json"), "grandchild.json"),
            resolvedNestedApplication(application, "second.json"));
          return;
        }
        const code = vector.refusalCode;
        if (code.endsWith("_DIGEST_MISMATCH")) {
          await refuseWith(
            createProjectedCapabilityInvocationProvider({ resolveDeclaredApplication: async () => declared }),
            sharedPortConfiguration(child, { applicationRef: { ref: "fixture:child", digest: `sha256:${"0".repeat(64)}` } }),
            code);
        } else if (code.endsWith("_UNRESOLVED")) {
          await refuseWith(
            createProjectedCapabilityInvocationProvider({ resolveDeclaredApplication: async () => undefined }),
            sharedPortConfiguration(child, { applicationRef: reference }),
            code);
        } else if (code.endsWith("_CYCLE")) {
          const document = {
            ...declared,
            nestedApplications: { "b.json": { applicationRef: { ref: "fixture:b", digest: `sha256:${"1".repeat(64)}` } } }
          };
          await refuseWith(
            createProjectedCapabilityInvocationProvider({ resolveDeclaredApplication: async () => document }),
            sharedPortConfiguration(child, { applicationRef: applicationReference("fixture:a", document) }),
            code);
        } else if (code.endsWith("_REFERENCE_MISSING")) {
          await refuseWith(
            createProjectedCapabilityInvocationProvider({}),
            sharedPortConfiguration(child, { applicationRef: reference }),
            code);
        } else {
          assert.fail(`Unknown refusal vector '${code}'.`);
        }
      } finally {
        fs.rmSync(directory, { recursive: true, force: true });
      }
    });
  }
});
