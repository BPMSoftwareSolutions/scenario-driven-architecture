import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createRequestNamedCapabilityInvocationProvider,
  invokeRequestNamedCapability,
  scenarioOutput
} from "./request-named-capability-invocation-provider.mjs";
import { resolvePlatformMechanic, resolveSchedulerProviders } from "../../src/kernel/bootstrap/mechanic-registry.mjs";
import { sealTrustedInvocationContext, trustedInvocationRequestDigest, verifyTrustedInvocation }
  from "../../src/kernel/bootstrap/trusted-invocation-authority.mjs";
import { DATA_ACCESS_AUTHORITY_GROUND_READ } from "../../src/kernel/bootstrap/data-access.mjs";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const corpus = JSON.parse(fs.readFileSync(path.join(repositoryRoot,
  "conformance/corpus/request-named-capability-invocation/request-named-invocation.v1.json"), "utf8"));
const observationCorpus = JSON.parse(fs.readFileSync(path.join(repositoryRoot,
  "conformance/corpus/nested-capability-observation/nested-invocation.v1.json"), "utf8"));

function nestedChildBundle(calls) {
  return {
    sdaRoot: repositoryRoot,
    readAuthority: async selection => {
      calls.push(selection);
      return {
        authority: { recordsets: [[{ scenario_id: "child" }]] },
        graphSource: {
          executionAuthorities: [{ owningScenarioId: "child", operations: [] }],
          interfaceAuthority: { portBindings: [] }
        },
        closure: { recordsets: [[]] }
      };
    }
  };
}

test("the shared corpus declares the vector families and counts", () => {
  const families = new Map();
  for (const vector of corpus.vectors) families.set(vector.family, (families.get(vector.family) ?? 0) + 1);
  assert.equal(corpus.counts.total, corpus.vectors.length);
  for (const [family, count] of Object.entries(corpus.counts)) {
    if (family === "total") continue;
    assert.equal(families.get(family), count, family);
  }
});

for (const vector of corpus.vectors) {
  test(`request-named invocation corpus vector ${vector.vectorId}`, async () => {
    switch (vector.family) {
      case "refuse":
        await assert.rejects(
          () => invokeRequestNamedCapability(vector.configuration, vector.input,
            { invocationChain: vector.invocationChain }),
          error => error.message === vector.expectedCode,
          `${vector.vectorId}: expected ${vector.expectedCode}`);
        return;
      case "scenario-output":
        assert.deepEqual(scenarioOutput(vector.outcome), vector.expectedOutput, vector.vectorId);
        return;
      default:
        throw new Error(`unknown corpus family '${vector.family}'`);
    }
  });
}

test("the direct port entry returns the declared envelope through the declared-operations route", async () => {
  const calls = [];
  const carrier = { capabilityId: "child", input: { greeting: "hello" }, inputType: "json", namespace: "ns", scenario: "sc" };
  const envelope = await invokeRequestNamedCapability(corpus.configuration, carrier, nestedChildBundle(calls));
  assert.deepEqual(envelope, {
    capabilityId: "child",
    disposition: "terminated",
    result: { greeting: "hello" }
  });
  assert.deepEqual(calls, [{ capabilityId: "child", namespaceId: "ns", scenarioId: "sc" }]);
});

test("the direct port entry binds the envelope at the declared dotted paths", async () => {
  const calls = [];
  const configuration = {
    ...corpus.configuration,
    capabilityIdPath: "envelope.capabilityId",
    resultPath: "envelope.result"
  };
  const envelope = await invokeRequestNamedCapability(configuration,
    { envelope: { capabilityId: "child" }, input: { greeting: "hello" } }, nestedChildBundle(calls));
  assert.deepEqual(envelope, { envelope: { capabilityId: "child", result: { greeting: "hello" } }, disposition: "terminated" });
});

test("the scheduler factory returns the outcome-value shape and does not mutate the carrier", async () => {
  const calls = [];
  const provider = createRequestNamedCapabilityInvocationProvider(nestedChildBundle(calls));
  const carrier = { capabilityId: "child", input: { greeting: "hello" }, metadata: { correlationId: "kept" } };
  const frozen = structuredClone(carrier);
  const outcome = await provider(carrier, {
    configuration: { binding: { portId: "sda-cli-invoke-port", platformCapabilityId: "sda-node-consumer-runtime.v1", configuration: corpus.configuration } }
  });
  assert.deepEqual(outcome, {
    outcomeValue: { capabilityId: "child", disposition: "terminated", result: { greeting: "hello" } }
  });
  assert.deepEqual(carrier, frozen, "the provider must not mutate the carrier");
});

test("the inventory registry declares the request-named scheduler profiles and the direct event port", async () => {
  const registryPath = path.join(repositoryRoot,
    "kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json");
  const registry = JSON.parse(fs.readFileSync(registryPath, "utf8"));
  const expected = {
    providerModule: "request-named-capability-invocation-provider.mjs",
    providerExport: "createRequestNamedCapabilityInvocationProvider",
    factory: true
  };
  for (const profileId of ["node:provider:sda-node-consumer-runtime.v1", "csharp:provider:sda-node-consumer-runtime.v1"]) {
    const entry = (registry.schedulerProviders ?? []).find(candidate => candidate.providerProfileId === profileId);
    assert.ok(entry, `missing scheduler provider ${profileId}`);
    assert.deepEqual({
      providerModule: entry.providerModule,
      providerExport: entry.providerExport,
      factory: entry.factory
    }, expected, profileId);
  }
  const port = (registry.eventPorts ?? []).find(candidate => candidate.platformCapabilityId === "sda-node-consumer-runtime.v1");
  assert.ok(port, "missing sda-node-consumer-runtime.v1 event port");
  assert.deepEqual({
    kind: port.kind,
    providerModule: port.providerModule,
    providerExport: port.providerExport,
    invocation: port.invocation
  }, {
    kind: "direct",
    providerModule: "request-named-capability-invocation-provider.mjs",
    providerExport: "invokeRequestNamedCapability",
    invocation: "configuration"
  });
});

test("the registry resolves the request-named scheduler profile to an invocable provider", async () => {
  const providers = await resolveSchedulerProviders(repositoryRoot, {});
  assert.equal(typeof providers["node:provider:sda-node-consumer-runtime.v1"], "function");
  assert.equal(typeof providers["csharp:provider:sda-node-consumer-runtime.v1"], "function");
});

test("the nested admission publishes the declared child identity and mints its root", async () => {
  const vector = observationCorpus.vectors.find(item =>
    item.vectorId === "admission-carries-child-identity-and-parent-cell-linkage");
  const observed = [];
  const host = { ...nestedChildBundle([]), onObservation: event => observed.push(event) };
  const provider = createRequestNamedCapabilityInvocationProvider(host);
  await provider({
    capabilityId: vector.nested.capabilityId,
    namespace: vector.nested.namespaceId,
    scenario: vector.nested.scenarioId,
    input: { greeting: "hello" }
  }, {
    configuration: { binding: { configuration: corpus.configuration } },
    graphId: "graph:parent-capability",
    cellId: vector.invoking.cellId,
    cellExecutionId: vector.invoking.cellExecutionId,
    rootExecutionId: vector.invoking.rootExecutionId
  });
  assert.equal(observed.length, 1);
  const admission = observed[0];
  for (const member of observationCorpus.requiredAdmissionEventFields) {
    assert.ok(Object.prototype.hasOwnProperty.call(admission, member), member);
  }
  for (const member of ["observationType", "capabilityId", "namespaceId", "scenarioId",
    "rootExecutionId", "parentRootExecutionId", "invokingCellId", "invokingCellExecutionId"]) {
    assert.equal(admission[member], vector.expected[member], member);
  }
  assert.ok(typeof admission.observedAt === "string" && admission.observedAt.length > 0);
  // The declared execution-fact envelope rides the admission: the shared
  // mapping's kind beside the record's own observationType, occurredAt as the
  // fact's own observed-at instant, and none of the admitting host's stamps
  // (runId, recordedAt, eventId) or the members this producer does not hold
  // (admissionRef, authorityRevision) synthesized onto it.
  assert.equal(admission.kind, "admission");
  assert.equal(admission.occurredAt, admission.observedAt);
  for (const member of ["runId", "recordedAt", "eventId", "admissionRef", "authorityRevision"]) {
    assert.equal(Object.prototype.hasOwnProperty.call(admission, member), false, member);
  }
});

test("repeated invocations of one graph mint distinct child roots", async () => {
  const vector = observationCorpus.vectors.find(item =>
    item.vectorId === "repeated-invocations-mint-distinct-child-roots");
  const roots = [];
  for (const invoking of vector.invoking) {
    const observed = [];
    const host = { ...nestedChildBundle([]), onObservation: event => observed.push(event) };
    const provider = createRequestNamedCapabilityInvocationProvider(host);
    await provider({ capabilityId: vector.nested.capabilityId, input: {} }, {
      configuration: { binding: { configuration: corpus.configuration } },
      graphId: "graph:parent-capability",
      cellId: invoking.cellId,
      cellExecutionId: invoking.cellExecutionId,
      rootExecutionId: invoking.rootExecutionId
    });
    assert.equal(observed[0].kind, "admission");
    roots.push(observed[0].rootExecutionId);
  }
  assert.deepEqual(roots, vector.expectedRoots);
  assert.equal(new Set(roots).size, roots.length);
});

// ---- nested narrowing under a verified trusted context ----
// The host carries the parent's verified context and allow decision; the child
// fixture resolves one pinned session so the child boot re-verifies the
// inherited wrapper through the real gate. Channel material is configured only
// inside the tests that need it (restored in `finally`).
const TRUSTED_CHANNEL_KEY = "conformance-provider-channel-key";
const TRUSTED_KEY_ID = "conformance-provider-channel";
const TRUSTED_SNAPSHOT_ID = "snapshot:trusted-nested-narrowing";
const TRUSTED_PROJECTION_DIGEST = `sha256:${"0".repeat(64)}`;
const TRUSTED_VIEW_DIGEST = `sha256:${"1".repeat(64)}`;
const PARENT_CAPABILITY = "parent-capability";
const CHILD_CAPABILITY = "child-capability";
const CHILD_SCENARIO = "child-scenario";
const CHILD_NAMESPACE = "conformance:namespace";
const TRUSTED_RUN_GRAPH = "run-declared-graph";
const TRUSTED_NOW = "2026-10-14T00:30:00.000Z";
const CHANNEL_ENVIRONMENT_KEYS = ["SDA_TRUSTED_INVOCATION_CHANNEL_KEY", "SDA_TRUSTED_INVOCATION_KEY_ID"];

async function withChannelEnvironment(material, work) {
  const saved = new Map(CHANNEL_ENVIRONMENT_KEYS.map(key => [key, process.env[key]]));
  for (const key of CHANNEL_ENVIRONMENT_KEYS) delete process.env[key];
  if (material !== null) {
    process.env.SDA_TRUSTED_INVOCATION_CHANNEL_KEY = material.channelKey;
    if (material.keyId !== undefined) process.env.SDA_TRUSTED_INVOCATION_KEY_ID = material.keyId;
  }
  try { return await work(); }
  finally {
    for (const key of CHANNEL_ENVIRONMENT_KEYS) {
      const value = saved.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const TRUSTED_GROUND = { reads: [
  { readId: "execution-delivery", sourceKind: "tsql", statement: "SELECT execution-delivery" },
  { readId: "capability-authority", sourceKind: "tsql", statement: "SELECT capability-authority" },
  { readId: "capability-closure", sourceKind: "tsql", statement: "SELECT capability-closure" },
  { readId: "mechanic-definitions", sourceKind: "tsql", statement: "SELECT mechanic-definitions" }
] };
const TRUSTED_GROUND_BYTES = Buffer.from(JSON.stringify(TRUSTED_GROUND), "utf8");

function trustedAuthority(recordsets) {
  return { recordsets, snapshotId: TRUSTED_SNAPSHOT_ID,
    projectionDigest: TRUSTED_PROJECTION_DIGEST, viewDefinitionDigest: TRUSTED_VIEW_DIGEST };
}

function trustedGraphSource(capabilityId, scenarioId) {
  return { capabilityId, rootScenarioId: scenarioId,
    executionAuthorities: [{ owningScenarioId: scenarioId, operations: [] }], interfaceAuthority: {} };
}

const TRUSTED_ROWS = new Map([
  [CHILD_CAPABILITY, { scenario_id: CHILD_SCENARIO, namespace_id: CHILD_NAMESPACE,
    graph_source: JSON.stringify(trustedGraphSource(CHILD_CAPABILITY, CHILD_SCENARIO)) }],
  [TRUSTED_RUN_GRAPH, { scenario_id: TRUSTED_RUN_GRAPH,
    graph_source: JSON.stringify(trustedGraphSource(TRUSTED_RUN_GRAPH, TRUSTED_RUN_GRAPH)) }]
]);

function trustedDeliveryResult() {
  return { recordsets: [
    [{ configuration: JSON.stringify({ capabilityId: TRUSTED_RUN_GRAPH, requestExpression: "request",
      resultExpression: "result" }), provider_id: "trusted-nested-narrowing" }],
    [{ default_target: "trusted-nested-target" }]
  ], snapshotId: TRUSTED_SNAPSHOT_ID, projectionDigest: TRUSTED_PROJECTION_DIGEST, viewDefinitionDigest: TRUSTED_VIEW_DIGEST };
}

function trustedReadQuery(readLog) {
  return async (statement, options = {}) => {
    if (statement === DATA_ACCESS_AUTHORITY_GROUND_READ)
      return { recordsets: [[{ content_bytes: { base64: TRUSTED_GROUND_BYTES.toString("base64") } }]] };
    if (statement === "SELECT execution-delivery") return trustedDeliveryResult();
    if (statement === "SELECT capability-authority") {
      readLog.push(options.input?.capabilityId);
      const row = TRUSTED_ROWS.get(options.input?.capabilityId);
      if (row === undefined) throw new Error("DATA_ACCESS_READ_NOT_DECLARED:" + statement);
      return trustedAuthority([[row]]);
    }
    if (statement === "SELECT capability-closure" || statement === "SELECT mechanic-definitions")
      return trustedAuthority([[]]);
    throw new Error("DATA_ACCESS_READ_NOT_DECLARED:" + statement);
  };
}

function trustedBootHost(readLog) {
  return { sdaRoot: repositoryRoot, credentialVault: { locatorBindings: {} },
    readQuery: trustedReadQuery(readLog), sessionEvidence: { sessionId: "trusted-nested-narrowing" } };
}

function trustedParentClaim() {
  const parentRequest = { subject: PARENT_CAPABILITY, input: {} };
  return {
    contextRef: "context:conformance:parent",
    version: "sda-trusted-invocation-authority.v1",
    subject: "subject:conformance",
    session: "session:conformance:1",
    issuer: "https://identity.example.test",
    audience: "sda-public-api",
    issuedAt: "2026-10-14T00:00:00.000Z",
    expiresAt: "2099-01-01T00:00:00.000Z",
    scope: { namespace: CHILD_NAMESPACE, capabilityId: PARENT_CAPABILITY, scenarioId: null, operation: "invoke" },
    authority: { generation: TRUSTED_SNAPSHOT_ID, requestDigest: trustedInvocationRequestDigest(parentRequest) },
    budgets: { effects: 2, steps: 10, timeMs: 60000 },
    policy: { policyId: "policy:conformance", revision: "1" },
    delegation: {
      scope: { namespace: CHILD_NAMESPACE, capabilityId: [PARENT_CAPABILITY, CHILD_CAPABILITY], scenarioId: null, operation: "invoke" },
      budgets: { effects: 1, steps: 5, timeMs: 30000 }
    }
  };
}

function trustedHost(delegationCapabilities) {
  const claim = trustedParentClaim();
  if (delegationCapabilities !== undefined) claim.delegation.scope.capabilityId = delegationCapabilities;
  const trustedContext = sealTrustedInvocationContext(claim, TRUSTED_CHANNEL_KEY, { keyId: TRUSTED_KEY_ID });
  const trustedDecision = verifyTrustedInvocation({
    trustedContext,
    framing: { namespace: CHILD_NAMESPACE, capabilityId: PARENT_CAPABILITY, scenarioId: null, operation: "invoke" },
    authority: { generation: TRUSTED_SNAPSHOT_ID, requestDigest: claim.authority.requestDigest },
    verification: { channelKey: TRUSTED_CHANNEL_KEY, keyId: TRUSTED_KEY_ID, now: TRUSTED_NOW }
  });
  assert.equal(trustedDecision.disposition, "allow");
  return { trustedContext, trustedDecision };
}

const TRUSTED_PROVIDER_CONTEXT = {
  configuration: { binding: { configuration: corpus.configuration } },
  graphId: "graph:parent-capability",
  cellId: "cell:parent-capability",
  cellExecutionId: "execution:cell:parent-capability",
  rootExecutionId: "execution:root:parent-capability"
};

test("a nested invocation under a verified context inherits a narrowed child wrapper", async () => {
  const readLog = [];
  const host = { ...trustedBootHost(readLog), ...trustedHost() };
  const provider = createRequestNamedCapabilityInvocationProvider(host);
  const envelope = await withChannelEnvironment({ channelKey: TRUSTED_CHANNEL_KEY, keyId: TRUSTED_KEY_ID },
    () => provider({ capabilityId: CHILD_CAPABILITY, namespace: CHILD_NAMESPACE, scenario: CHILD_SCENARIO,
      input: { greeting: "hello" } }, TRUSTED_PROVIDER_CONTEXT));
  // A raw parent context would not admit the child framing (its scope names the
  // parent), so the child boot's allow proves the provider minted the
  // inheritance wrapper whose inheritedFrom is the parent contextRef.
  assert.equal(envelope.outcomeValue.capabilityId, CHILD_CAPABILITY);
  assert.equal(envelope.outcomeValue.disposition, "terminated");
  assert.deepEqual(envelope.outcomeValue.result.input, { greeting: "hello" });
  assert.ok(readLog.includes(TRUSTED_RUN_GRAPH), "the child executed after the inherited context verified");
  assert.equal(JSON.stringify(envelope).includes("trustedContext"), false);
  assert.equal(JSON.stringify(envelope).includes("delegationType"), false);
});

test("a child outside the parent's delegated scope is refused before any child read", async () => {
  const readLog = [];
  const host = { ...trustedBootHost(readLog), ...trustedHost([PARENT_CAPABILITY]) };
  const provider = createRequestNamedCapabilityInvocationProvider(host);
  await assert.rejects(
    () => provider({ capabilityId: CHILD_CAPABILITY, namespace: CHILD_NAMESPACE, scenario: CHILD_SCENARIO, input: {} },
      TRUSTED_PROVIDER_CONTEXT),
    error => error.message === "TRUSTED_CONTEXT_SCOPE_MISMATCH"
      && error.details?.decision?.reason === "TRUSTED_CONTEXT_SCOPE_MISMATCH");
  assert.equal(readLog.length, 0, "no child authority read happened");
});

// ---- the nested child's boot holds no process-ingress admission ----
// The provider executes its target through the boot; the process ingress
// admission belongs to the root that admitted the process, and the child's own
// admission is the nested-capability-invocation.v1 record. The fixture
// compiles the declared canonical-graph vector through the registered
// compilation port, so the child's plan capture - the seam an ingress fact
// would ride - actually happens and its absence is proven, not assumed.
const canonicalGraphVector = JSON.parse(fs.readFileSync(path.join(repositoryRoot,
  "conformance/execution-graph/canonical-graph-host-invariance.v1.json"), "utf8"));
const nestedCompileFixture = JSON.parse(fs.readFileSync(path.join(repositoryRoot,
  canonicalGraphVector.fixtureRefs.hostLocator), "utf8"));
const NESTED_COMPILE_CAPABILITY = nestedCompileFixture.sources.capabilityId;
const NESTED_COMPILE_SCENARIO = nestedCompileFixture.sources.rootScenarioId;
const COMPILATION_PORT_ID = "sda-semantic-execution-graph-compilation-port.v1";

function nestedCompileReadQuery() {
  return async (statement, options = {}) => {
    if (statement === DATA_ACCESS_AUTHORITY_GROUND_READ)
      return { recordsets: [[{ content_bytes: { base64: TRUSTED_GROUND_BYTES.toString("base64") } }]] };
    if (statement === "SELECT execution-delivery") return trustedDeliveryResult();
    if (statement === "SELECT capability-authority") {
      if (options.input?.capabilityId === NESTED_COMPILE_CAPABILITY) {
        return trustedAuthority([[{ scenario_id: NESTED_COMPILE_SCENARIO,
          graph_source: JSON.stringify(nestedCompileFixture.sources) }]]);
      }
      if (options.input?.capabilityId === TRUSTED_RUN_GRAPH) {
        return trustedAuthority([[{ scenario_id: NESTED_COMPILE_SCENARIO,
          graph_source: JSON.stringify({ rootScenarioId: NESTED_COMPILE_SCENARIO,
            executionAuthorities: [{ owningScenarioId: NESTED_COMPILE_SCENARIO,
              operations: [{ kind: "invoke-port", portId: "compile-port" }] }],
            interfaceAuthority: { portBindings: [{ portId: "compile-port",
              platformCapabilityId: COMPILATION_PORT_ID, configuration: {} }] } }) }]]);
      }
      throw new Error("DATA_ACCESS_READ_NOT_DECLARED:" + statement);
    }
    if (statement === "SELECT capability-closure" || statement === "SELECT mechanic-definitions")
      return trustedAuthority([[]]);
    throw new Error("DATA_ACCESS_READ_NOT_DECLARED:" + statement);
  };
}

function nestedCompileHost(observed) {
  return { sdaRoot: repositoryRoot, credentialVault: { locatorBindings: {} },
    readQuery: nestedCompileReadQuery(), sessionEvidence: { sessionId: "nested-ingress-exclusion" },
    onObservation: event => observed.push(event) };
}

test("a nested child boot captures its plan but no process-ingress admission", async () => {
  const observed = [];
  const provider = createRequestNamedCapabilityInvocationProvider(nestedCompileHost(observed));
  const envelope = await provider({ capabilityId: NESTED_COMPILE_CAPABILITY, input: {} }, {
    configuration: { binding: { configuration: corpus.configuration } },
    graphId: "graph:nested-ingress-parent",
    cellId: "cell:nested-ingress",
    cellExecutionId: "execution:cell:nested-ingress",
    rootExecutionId: "execution:root:nested-ingress"
  });
  assert.equal(envelope.outcomeValue.disposition, "terminated");
  assert.ok(observed.some(event => event.observationType === "nested-capability-invocation.v1"),
    "the nested admission rides the channel");
  assert.ok(observed.some(event => event.observationType === "execution-graph-captured.v1"),
    "the child's plan capture happened");
  assert.equal(observed.filter(event => event.observationType === "execution-ingress-capture.v1").length, 0,
    "a nested child never carries the process-ingress admission");
  assert.equal(observed.filter(event => event.observationType === "execution-correlation-capture.v1").length, 0);
  // The child boot's own outcome resolution emits the child's return fact at
  // the child root it executed under; the parent root never appears on it.
  const returns = observed.filter(event => event.observationType === "execution-outcome-returned.v1");
  assert.equal(returns.length, 1, "the child boot emits exactly one return fact for its instance");
  assert.equal(returns[0].kind, "return");
  assert.equal(returns[0].rootExecutionId, "nested:execution:cell:nested-ingress",
    "the child return carries its own nested root");
  assert.equal(observed.filter(event => event.observationType === "execution-outcome-returned.v1"
    && event.rootExecutionId === "execution:root:nested-ingress").length, 0,
    "the child return never carries the parent root");
  for (const member of ["runId", "recordedAt", "eventId", "admissionRef", "authorityRevision"])
    assert.equal(Object.prototype.hasOwnProperty.call(returns[0], member), false, member);
});

test("the direct event port runs the child boot marked nested, with no process-ingress admission", async () => {
  const observed = [];
  const envelope = await invokeRequestNamedCapability(corpus.configuration,
    { capabilityId: NESTED_COMPILE_CAPABILITY, input: {} }, nestedCompileHost(observed));
  assert.equal(envelope.disposition, "terminated");
  assert.ok(observed.some(event => event.observationType === "execution-graph-captured.v1"),
    "the child's plan capture happened even without an invoking cell identity");
  assert.equal(observed.filter(event => event.observationType === "execution-ingress-capture.v1").length, 0,
    "the no-cell child boot is still a nested invocation");
  assert.equal(observed.filter(event => event.observationType === "execution-correlation-capture.v1").length, 0);
  // The no-cell child mints no invoking-cell nested root, so its return fact
  // carries the child's own captured run default root.
  const returns = observed.filter(event => event.observationType === "execution-outcome-returned.v1");
  assert.equal(returns.length, 1, "the child boot emits exactly one return fact for its instance");
  assert.equal(returns[0].kind, "return");
  assert.equal(returns[0].rootExecutionId, "execution:graph:" + NESTED_COMPILE_CAPABILITY,
    "the child return carries the child's own default root");
});

const identities = JSON.parse(fs.readFileSync(path.join(repositoryRoot,
  "conformance/corpus/request-named-capability-invocation/identities.v1.json"), "utf8"));
const identityRefusals = corpus.vectors.filter(vector => vector.family === "refuse");

// A bound cell carries its port binding's configuration; a for-each body
// carries only the fold cell's own configuration.
function identityInvokingContext(contextId, configuration) {
  return contextId === "fold-body" ? { configuration, foldIndex: 0 } : { configuration: { binding: { configuration } } };
}

test("every identity of the request-named body is the same registry entry", () => {
  const registry = JSON.parse(fs.readFileSync(path.join(repositoryRoot,
    "kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json"), "utf8"));
  const profiles = identities.schedulerProfiles.map(identity => {
    const entry = (registry.schedulerProviders ?? []).find(item => item.providerProfileId === identity.providerProfileId);
    assert.ok(entry, `missing scheduler provider ${identity.providerProfileId}`);
    const { providerModule, providerExport, factory, effectClassification } = entry;
    return { providerModule, providerExport, factory, effectClassification };
  });
  for (const profile of profiles) assert.deepEqual(profile, profiles[0]);
  const ports = identities.directPorts.map(identity => {
    const entry = (registry.eventPorts ?? []).find(item => item.platformCapabilityId === identity.platformCapabilityId);
    assert.ok(entry, `missing direct port ${identity.platformCapabilityId}`);
    const { kind, providerModule, providerExport, invocation } = entry;
    return { kind, providerModule, providerExport, invocation };
  });
  for (const port of ports) assert.deepEqual(port, ports[0]);
});

test("every scheduler profile raises each declared refusal from a bound cell and a for-each body", async () => {
  for (const vector of identityRefusals) {
    const providers = await resolveSchedulerProviders(repositoryRoot, { invocationChain: vector.invocationChain ?? [] });
    for (const identity of identities.schedulerProfiles) {
      for (const invoking of identities.invokingContexts) {
        await assert.rejects(
          () => providers[identity.providerProfileId](structuredClone(vector.input),
            identityInvokingContext(invoking.contextId, vector.configuration)),
          error => error.message === vector.expectedCode,
          `${identity.providerProfileId} ${invoking.contextId} ${vector.vectorId}`);
      }
    }
  }
});

test("every direct port raises each declared refusal", async () => {
  for (const identity of identities.directPorts) {
    const mechanic = await resolvePlatformMechanic({ platformCapabilityId: identity.platformCapabilityId }, { sdaRoot: repositoryRoot });
    assert.equal(typeof mechanic, "function", identity.platformCapabilityId);
    for (const vector of identityRefusals) {
      await assert.rejects(
        () => mechanic(vector.configuration, structuredClone(vector.input), { invocationChain: vector.invocationChain }),
        error => error.message === vector.expectedCode,
        `${identity.platformCapabilityId} ${vector.vectorId}`);
    }
  }
});
