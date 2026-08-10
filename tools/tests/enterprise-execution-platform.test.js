"use strict";

const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { generateKeyPairSync } = require("node:crypto");
const test = require("node:test");
const assert = require("node:assert/strict");
const { AjvSchemaAdmission } = require("../../artifacts/tools/dist/adapters/contracts/ajv-schema-admission.cjs");

const REPO_ROOT = path.resolve(__dirname, "../..");
const schemaAdmission = new AjvSchemaAdmission(path.join(REPO_ROOT, "kernel", "schemas"));
const validate = (instance, schemaFilename) => schemaAdmission.validate(instance, schemaFilename);

const DIST = path.join(REPO_ROOT, "artifacts", "tools", "dist");

function importDist(...segments) {
  return import(pathToFileURL(path.join(DIST, ...segments)).href);
}

async function platform() {
  const modules = await Promise.all([
    importDist("enterprise", "control-plane", "canonical-json.js"),
    importDist("enterprise", "control-plane", "capability-bundle.js"),
    importDist("enterprise", "control-plane", "release-admission.js"),
    importDist("enterprise", "adapters", "in-memory-bundle-registry.js"),
    importDist("enterprise", "adapters", "in-memory-execution-repository.js"),
    importDist("enterprise", "adapters", "in-memory-provider-registry.js"),
    importDist("enterprise", "adapters", "allow-all-invocation-policy.js"),
    importDist("enterprise", "data-plane", "durable-execution-orchestrator.js"),
    importDist("adapters", "node-scenario-kernel", "node-scenario-kernel-runner.js"),
    importDist("adapters", "contracts", "function-contract-admission.js"),
    importDist("adapters", "telemetry", "in-memory-execution-observer.js"),
    importDist("host", "tool-capability-host.js")
  ]);
  return Object.assign({}, ...modules);
}

const capability = {
  capabilityType: "scenario-driven-capability.v2",
  capabilityId: "enterprise-reference-capability",
  purpose: "prove bundle-pinned, tenant-scoped, retryable outer execution around the atomic kernel",
  consumer: { actor: "enterprise operator" },
  interfaces: [],
  scenarios: [{
    scenarioType: "scenario.v2",
    scenarioId: "perform-reference-work",
    input: { inputId: "reference-input", contract: { contractId: "reference-input.v1" } },
    event: {
      eventId: "reference-work-requested",
      responsibility: {
        responsibilityId: "perform-reference-work",
        statement: "produce admitted reference evidence"
      },
      executionAuthorityId: "reference-work-authority.v1"
    },
    outcome: {
      outcomeId: "reference-work-known",
      obligation: {
        obligationId: "reference-evidence-is-present",
        statement: "reference evidence is present",
        observableConditions: [{
          conditionId: "reference-value-observed",
          statement: "the admitted evidence contains a value"
        }]
      },
      evidence: { contract: { contractId: "reference-evidence.v1" } },
      experience: {
        experienceId: "reference-work-is-visible",
        actor: "enterprise operator",
        promise: "the operator can observe completed reference work"
      }
    }
  }]
};

const providerBindings = {
  bindingType: "responsibility-provider-bindings.v1",
  bindings: [{
    responsibilityId: "perform-reference-work",
    providerId: "node-reference-provider.v1",
    implementationRef: "artifacts/tools/dist/tests/reference-provider.js",
    requires: ["durable-orchestration"]
  }]
};

const observationBindings = {
  bindingType: "observation-bindings.v1",
  bindings: [{
    conditionId: "reference-value-observed",
    evaluatorId: "reference-evidence-evaluator.v1",
    evidenceContractId: "reference-evidence.v1"
  }]
};

function bundleInput(digest) {
  return {
    bundleId: "enterprise-reference-bundle",
    version: "1.0.0",
    capability,
    providerBindings,
    observationBindings,
    authorities: [{
      authorityId: "enterprise-reference-authority",
      mediaType: "application/json",
      fact: {
        sourceRef: "capabilities/enterprise-reference/capability.json",
        digest,
        observedAt: "2026-08-09T00:00:00.000Z",
        value: capability
      }
    }],
    provenance: {
      sourceRevision: "0123456789abcdef",
      projectorDigest: `sha256:${"1".repeat(64)}`,
      toolchain: "node-24-typescript-5.9",
      builtAt: "2026-08-09T00:00:00.000Z",
      sbomRef: "sbom/enterprise-reference.cdx.json"
    },
    evidence: [{
      gate: "KERNEL_CONFORMANT",
      evidenceRef: "artifacts/conformance/node.json",
      digest: `sha256:${"2".repeat(64)}`
    }]
  };
}

function request(bundleDigest, executionId = "execution-001") {
  return {
    requestType: "sda-execution-request.v1",
    executionId,
    bundleDigest,
    capabilityId: capability.capabilityId,
    scenarioId: "perform-reference-work",
    idempotencyKey: "tenant-a-reference-001",
    tenant: { tenantId: "tenant-a", homeRegion: "us-east" },
    subject: {
      subjectId: "operator-1",
      issuer: "https://identity.example.test",
      authenticationMethod: "oidc"
    },
    environment: "test",
    region: "us-east",
    purpose: "architecture-conformance",
    dataClassification: "INTERNAL",
    requestedAt: "2026-08-09T00:00:00.000Z",
    input: { value: "accepted" }
  };
}

test("capability bundles are deterministic, signed, content-addressed, and schema-admitted", async () => {
  const {
    compileCapabilityBundle,
    verifyCapabilityBundle,
    signCapabilityBundle,
    verifyCapabilityBundleSignature,
    InMemoryBundleRegistry
  } = await platform();
  const first = compileCapabilityBundle(bundleInput(`sha256:${"a".repeat(64)}`));
  const second = compileCapabilityBundle(bundleInput(`sha256:${"a".repeat(64)}`));
  const changed = compileCapabilityBundle(bundleInput(`sha256:${"b".repeat(64)}`));
  assert.equal(first.bundleDigest, second.bundleDigest);
  assert.notEqual(first.bundleDigest, changed.bundleDigest);
  assert.equal(verifyCapabilityBundle(first), true);
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const signed = signCapabilityBundle(first, privateKey, "test-release-key");
  assert.equal(verifyCapabilityBundleSignature(signed, publicKey), true);
  const registry = new InMemoryBundleRegistry(
    (candidate) => verifyCapabilityBundleSignature(candidate, publicKey),
    true
  );
  registry.register(signed);
  assert.throws(() => registry.register(first), /unsigned/);
  const validation = validate(signed, "sda-capability-bundle.schema.json");
  assert.equal(validation.valid, true, JSON.stringify(validation.errors, null, 2));
});

test("environment release admission composes named gates without overloading kernel conformance", async () => {
  const { evaluateReleaseAdmission } = await platform();
  const gates = ["KERNEL_CONFORMANT", "SECURITY_ACCEPTED", "OPERABILITY_ACCEPTED"];
  const evidence = gates.map((gate, index) => ({
    gate,
    disposition: "SATISFIED",
    evidenceRef: `evidence/${gate.toLowerCase()}.json`,
    digest: `sha256:${String(index + 3).repeat(64)}`
  }));
  const admitted = evaluateReleaseAdmission({
    environment: "test",
    bundleDigest: `sha256:${"a".repeat(64)}`,
    requiredGates: gates,
    gateEvidence: evidence,
    clock: { now: () => "2026-08-09T00:00:00.000Z" }
  });
  assert.equal(admitted.disposition, "RELEASE_ADMITTED");
  assert.equal(validate(admitted, "release-admission.schema.json").valid, true);

  const blocked = evaluateReleaseAdmission({
    environment: "production",
    bundleDigest: admitted.bundleDigest,
    requiredGates: [...gates, "DR_ACCEPTED:us-east+us-west"],
    gateEvidence: evidence,
    clock: { now: () => "2026-08-09T00:00:00.000Z" }
  });
  assert.equal(blocked.disposition, "RELEASE_BLOCKED");
});

test("the outer runtime deduplicates, retries, and preserves tenant/bundle lineage around the five-step kernel", async () => {
  const {
    compileCapabilityBundle,
    InMemoryBundleRegistry,
    InMemoryExecutionRepository,
    InMemoryProviderRegistry,
    AllowAllInvocationPolicy,
    DurableExecutionOrchestrator,
    NodeScenarioKernelRunner,
    FunctionContractAdmission,
    InMemoryExecutionObserver,
    ToolCapabilityHost
  } = await platform();
  const bundle = compileCapabilityBundle(bundleInput(`sha256:${"a".repeat(64)}`));
  const bundles = new InMemoryBundleRegistry();
  bundles.register(bundle);
  const executions = new InMemoryExecutionRepository();
  const providers = new InMemoryProviderRegistry();
  let invocations = 0;
  providers.registerProvider({
    responsibilityId: "perform-reference-work",
    execute: async (input) => {
      invocations += 1;
      if (invocations === 1) throw new Error("transient provider failure");
      return input;
    }
  });
  providers.registerObligation({
    obligationId: "reference-evidence-is-present",
    evaluate: (evidence) => evidence && typeof evidence === "object" && typeof evidence.value === "string"
      ? {
          kind: "SATISFIED",
          conditionEvidence: [{ conditionId: "reference-value-observed", disposition: "SATISFIED" }]
        }
      : {
          kind: "NOT_SATISFIED",
          conditionEvidence: [{ conditionId: "reference-value-observed", disposition: "NOT_SATISFIED" }]
        }
  });
  const contracts = new FunctionContractAdmission(new Map([
    ["reference-input.v1", (value) => Boolean(value && typeof value === "object")],
    ["reference-evidence.v1", (value) => Boolean(value && typeof value === "object")]
  ]));
  const kernelObserver = new InMemoryExecutionObserver();
  const host = new ToolCapabilityHost(
    new NodeScenarioKernelRunner(REPO_ROOT),
    contracts,
    kernelObserver
  );
  let tick = 0;
  const clock = { now: () => `2026-08-09T00:00:0${tick++}.000Z` };
  const orchestrator = new DurableExecutionOrchestrator(
    bundles,
    executions,
    providers,
    new AllowAllInvocationPolicy(),
    host,
    { maximumAttempts: 2 },
    clock
  );

  const admittedRequest = request(bundle.bundleDigest);
  assert.equal(validate(admittedRequest, "execution-request.schema.json").valid, true);
  const firstSubmission = await orchestrator.submit(admittedRequest);
  const duplicateSubmission = await orchestrator.submit({ ...admittedRequest, executionId: "execution-duplicate" });
  assert.equal(firstSubmission.duplicate, false);
  assert.equal(duplicateSubmission.duplicate, true);
  assert.equal(duplicateSubmission.record.request.executionId, "execution-001");

  const firstAttempt = await orchestrator.processNext();
  assert.equal(firstAttempt.status, "RETRY_PENDING");
  const secondAttempt = await orchestrator.processNext();
  assert.equal(secondAttempt.status, "COMPLETED");
  assert.equal(secondAttempt.attempt, 2);
  assert.equal(secondAttempt.request.tenant.tenantId, "tenant-a");
  assert.equal(secondAttempt.request.bundleDigest, bundle.bundleDigest);

  const events = executions.events("execution-001");
  assert.deepEqual(events.map((event) => event.kind), [
    "REQUEST_ADMITTED",
    "DUPLICATE_SUPPRESSED",
    "DISPATCHED",
    "ATTEMPT_STARTED",
    "ATTEMPT_FAILED",
    "RETRY_SCHEDULED",
    "DISPATCHED",
    "ATTEMPT_STARTED",
    "ATTEMPT_COMPLETED"
  ]);
  for (const event of events) {
    const validation = validate(event, "orchestration-event.schema.json");
    assert.equal(validation.valid, true, JSON.stringify(validation.errors, null, 2));
  }
  assert.deepEqual(kernelObserver.observations.map((item) => item.stepId), [
    "admit-input",
    "resolve-event-authority",
    "execute-event-authority",
    "admit-input",
    "resolve-event-authority",
    "execute-event-authority",
    "admit-outcome",
    "resolve-disposition"
  ]);
});
