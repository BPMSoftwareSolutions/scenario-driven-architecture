import { declaredReadProviderFor } from "../../src/kernel/bootstrap/declared-read-port.mjs";
import { bindValueAt, valueAt } from "./native-mechanic-primitives.mjs";
import { scenarioOutput } from "./scenario-output.mjs";
import { KERNEL_LANGUAGE, deliveryScope } from "../../src/kernel/bootstrap/delivery-scope.mjs";
import { invokeDeclaredCapabilityInSession } from "../../src/kernel/bootstrap/invocation-boot.mjs";
import { DECLARED_GRAPH_RUNNER, carryAuthority, executeDeclaredCapability } from "../../src/kernel/bootstrap/declared-operation-carrier.mjs";
import { readExecutionDelivery } from "../../src/kernel/bootstrap/delivery-read.mjs";
import { stampExecutionFact } from "../../src/kernel/bootstrap/execution-fact-envelope.mjs";
import { narrowTrustedInvocationContext, trustedInvocationRequestDigest }
  from "../../src/kernel/bootstrap/trusted-invocation-authority.mjs";

// The Node body for the request-named capability invocation mechanic. The
// target is named by the carrier at the declared `capabilityIdPath`; the
// target's request at the declared `requestPath` executes through the same
// entry path a direct invocation uses: its declared input mapping, its
// authority read, its compiled graph and its scheduled cells, under the
// caller's pinned read session and governed effect seams. A carrier that owns
// no such session keeps the declared-operations route. The returned value is
// the declared invocation envelope: the named identity at the declared path,
// the canonical kernel disposition, and the nested outcome at the declared
// `resultPath`. No capability, scenario, contract or target is named here;
// every choice is declared configuration.
const DATABASE_AUTHORITY_SOURCE = "DATABASE";
const RETAIN_NESTED_EXECUTION = "retain-nested-execution";
const TERMINATED_DISPOSITION = "terminated";

const object = value => value !== null && typeof value === "object" && !Array.isArray(value);

function declaredConfiguration(configuration) {
  return configuration?.binding?.configuration ?? configuration ?? {};
}

function declaredPath(configuration, member) {
  const path = configuration[member];
  if (typeof path !== "string" || path.length === 0) {
    throw new Error("REQUEST_NAMED_INVOCATION_PATH_NOT_DECLARED:" + member);
  }
  return path;
}

function optionalPath(configuration, member) {
  const path = configuration[member];
  return typeof path === "string" && path.length > 0 ? path : null;
}

function declaredString(source, dottedPath) {
  if (typeof dottedPath !== "string") return null;
  const value = valueAt(source, dottedPath);
  return typeof value === "string" && value.length > 0 ? value : null;
}

// The C# `KernelEntry.ScenarioOutput` law, shared with the resident delivery's
// host invocations (R5): scenario-output.mjs.
export { scenarioOutput };

function bindDeclaredValue(envelope, dottedPath, value) {
  try {
    return bindValueAt(envelope, dottedPath, value);
  } catch (error) {
    throw new Error("REQUEST_NAMED_INVOCATION_RESULT_PATH_INVALID:" + dottedPath);
  }
}

async function invokeAsync(configuration, input, host, invokingCell = null) {
  const capabilityIdPath = declaredPath(configuration, "capabilityIdPath");
  const requestPath = declaredPath(configuration, "requestPath");
  const resultPath = declaredPath(configuration, "resultPath");
  const authoritySource = configuration.authoritySource;
  if (typeof authoritySource !== "string") {
    throw new Error("REQUEST_NAMED_INVOCATION_AUTHORITY_SOURCE_NOT_DECLARED");
  }
  if (authoritySource !== DATABASE_AUTHORITY_SOURCE) {
    throw new Error("REQUEST_NAMED_INVOCATION_AUTHORITY_SOURCE_NOT_SUPPORTED:" + authoritySource);
  }
  const lineageMode = configuration.lineageMode;
  if (typeof lineageMode !== "string") {
    throw new Error("REQUEST_NAMED_INVOCATION_LINEAGE_MODE_NOT_DECLARED");
  }
  if (lineageMode !== RETAIN_NESTED_EXECUTION) {
    throw new Error("REQUEST_NAMED_INVOCATION_LINEAGE_MODE_UNSUPPORTED:" + lineageMode);
  }
  const capabilityId = declaredString(input, capabilityIdPath);
  if (capabilityId === null) {
    throw new Error("REQUEST_NAMED_INVOCATION_CAPABILITY_ID_MISSING:" + capabilityIdPath);
  }
  const invocationChain = Array.isArray(host.invocationChain) ? host.invocationChain : [];
  if (invocationChain.includes(capabilityId)) {
    throw new Error("ESTATE_COMPOSITION_CYCLE:" + capabilityId);
  }
  const namespaceId = declaredString(input, optionalPath(configuration, "namespacePath"));
  const scenarioId = declaredString(input, optionalPath(configuration, "scenarioPath"));
  // A declared crossing (resident delivery R6): when the current delivery
  // declares one for this capability in a language other than this kernel's,
  // the kernel's host executes it on a kernel of that language (R5), and its
  // answered outcome is composed exactly as an in-process nested delivery's. A
  // crossed failure is this invocation's failure; it never falls back to
  // executing in-process. It emits no admission fact of its own: the executing
  // kernel's delivery is its own execution, and the invocation line is the
  // crossing's record.
  const scope = deliveryScope.getStore();
  const crossing = Array.isArray(scope?.crossings)
    ? scope.crossings.find(entry => entry.capabilityId === capabilityId) : undefined;
  if (crossing !== undefined && crossing.language !== KERNEL_LANGUAGE) {
    const suppliedCrossedRequest = valueAt(input, requestPath);
    const request = { object: "capability", verb: "invoke", subject: capabilityId };
    if (suppliedCrossedRequest !== undefined && suppliedCrossedRequest !== null) request.input = structuredClone(suppliedCrossedRequest);
    if (object(input) && input.inputType !== undefined && input.inputType !== null) {
      request.inputType = structuredClone(input.inputType);
    }
    if (namespaceId !== null) request.namespace = namespaceId;
    if (scenarioId !== null) request.scenario = scenarioId;
    request.crossings = structuredClone(scope.crossings);
    const revision = host.dataAccess?.authorityRevision ?? declaredReadProviderFor(host.readQuery)?.authorityRevision;
    if (revision) request.authorityRevision = revision;
    // Under a verified trusted context the crossed request inherits it narrowed
    // to the crossed framing, exactly as the in-process nested request below
    // does, its digest taken over every other member, crossings included; the
    // executing kernel verifies it again.
    if (host.trustedContext !== undefined && host.trustedContext !== null
      && host.trustedDecision !== undefined && host.trustedDecision !== null) {
      request.trustedContext = narrowTrustedInvocationContext(
        { decision: host.trustedDecision, context: host.trustedContext },
        { scope: { namespace: namespaceId, capabilityId, scenarioId, operation: "invoke" },
          requestDigest: trustedInvocationRequestDigest(request) });
    }
    const crossedOutcome = await scope.invoke(
      { language: crossing.language, envelope: { operation: "capability invoke", request } });
    let crossedEnvelope = {};
    crossedEnvelope = bindDeclaredValue(crossedEnvelope, capabilityIdPath, capabilityId);
    crossedEnvelope.disposition = TERMINATED_DISPOSITION;
    return bindDeclaredValue(crossedEnvelope, resultPath, crossedOutcome);
  }
  // The admission observation: the child invocation identity is minted from
  // the invoking parent cell execution identity, and the parent linkage rides
  // the same event. The child boot then executes under this root, so the child
  // graph, its testimony and its provider shapes join back to the parent cell
  // on the same lane.
  let nestedRootExecutionId = null;
  if (invokingCell !== null && invokingCell !== undefined) {
    nestedRootExecutionId = "nested:" + invokingCell.cellExecutionId;
    const admission = {
      observationType: "nested-capability-invocation.v1",
      capabilityId,
      rootExecutionId: nestedRootExecutionId,
      parentRootExecutionId: invokingCell.rootExecutionId,
      invokingCellId: invokingCell.cellId,
      invokingCellExecutionId: invokingCell.cellExecutionId,
      observedAt: new Date().toISOString()
    };
    if (namespaceId !== null) admission.namespaceId = namespaceId;
    if (scenarioId !== null) admission.scenarioId = scenarioId;
    if (typeof host.onObservation === "function") {
      try { host.onObservation(stampExecutionFact(admission)); } catch { /* Observation is not execution authority. */ }
    }
  }
  // The declared request is the target's own CLI input: the direct entry path
  // binds it through the target's declared input mapping and reads, compiles
  // and executes the target's graph, so every mechanic resolves exactly as a
  // direct invocation resolves it -- effect ports included. The nested request
  // adopts the same pinned read session, governed effect seams and
  // credential-store realization the carrier declares. A carrier that declares
  // no pinned session (a reader or fixture carrier) keeps the
  // declared-operations route.
  const suppliedRequest = valueAt(input, requestPath);
  const nestedChain = [...invocationChain, capabilityId];
  let outcome;
  if (typeof host.readQuery === "function") {
    const request = { subject: capabilityId };
    if (suppliedRequest !== undefined && suppliedRequest !== null) request.input = structuredClone(suppliedRequest);
    if (object(input) && input.inputType !== undefined && input.inputType !== null) {
      request.inputType = structuredClone(input.inputType);
    }
    if (namespaceId !== null) request.namespace = namespaceId;
    if (scenarioId !== null) request.scenario = scenarioId;
    // A nested invocation under a verified trusted context inherits a narrowed
    // reference: the parent's scope reduced to this child's exact framing and
    // the parent's remaining budgets, never a broadened or re-minted authority
    // and never the raw parent context. The child boot re-verifies the
    // inherited context, so a child outside the parent scope is refused here
    // with the declared scope code.
    if (host.trustedContext !== undefined && host.trustedContext !== null
      && host.trustedDecision !== undefined && host.trustedDecision !== null) {
      request.verb = "invoke";
      request.trustedContext = narrowTrustedInvocationContext(
        { decision: host.trustedDecision, context: host.trustedContext },
        { scope: { namespace: namespaceId, capabilityId, scenarioId, operation: "invoke" },
          requestDigest: trustedInvocationRequestDigest(request) });
    }
    const delivery = await invokeDeclaredCapabilityInSession({
      request,
      sdaRoot: host.sdaRoot,
      credentialVault: host.credentialVault,
      readQuery: host.readQuery,
      sessionEvidence: host.sessionEvidence,
      effectContextOverrides: host.effectContextOverrides,
      invocationChain: nestedChain,
      // This invocation is a nested child, never a process root: the process
      // ingress admission belongs to the root that admitted the process, and
      // the child's own admission is the nested-capability-invocation.v1
      // record. The marker holds even where no invoking cell identity exists
      // to mint a child root from (the direct event-port entry).
      nestedInvocation: true,
      ...(nestedRootExecutionId !== null ? { rootExecutionId: nestedRootExecutionId } : {}),
      ...(typeof host.onObservation === "function" ? { onObservation: host.onObservation } : {}),
      ...(typeof host.onTestimony === "function" ? { onTestimony: host.onTestimony } : {}),
      ...(typeof host.executeDeclaredChange === "function" ? { declaredChangeRunner: host.executeDeclaredChange } : {})
    });
    outcome = scenarioOutput(delivery?.outcome);
  } else {
    // The declared-operations route: a carrier that owns no pinned read session
    // (a reader or fixture carrier) re-enters the declared-operations carrier
    // with the extended chain, exactly as the direct entry path would. The
    // pinned-session, provider and credential seams are not carried: that
    // carrier resolves its own. A child on the parent's reads shares the
    // parent's delivery lifetime (D18).
    const request = suppliedRequest ?? input;
    const nested = {
      sdaRoot: host.sdaRoot,
      invocationChain: nestedChain,
      ...(host.deliveryLifetime === undefined ? {} : { deliveryLifetime: host.deliveryLifetime }),
      ...(nestedRootExecutionId !== null ? { rootExecutionId: nestedRootExecutionId } : {}),
      ...(typeof host.onObservation === "function" ? { onObservation: host.onObservation } : {}),
      ...(typeof host.onTestimony === "function" ? { onTestimony: host.onTestimony } : {}),
      ...(host.readAuthority === undefined ? {} : { readAuthority: host.readAuthority }),
      ...(host.resolveMechanic === undefined ? {} : { resolveMechanic: host.resolveMechanic }),
      ...(host.deliveryTarget === undefined ? {} : { deliveryTarget: host.deliveryTarget }),
      ...(host.effectContextOverrides === undefined ? {} : { effectContextOverrides: host.effectContextOverrides }),
      ...(host.credentialVault === undefined ? {} : { credentialVault: host.credentialVault })
    };
    outcome = await executeDeclaredCapability(
      { capabilityId, scenarioId, namespaceId },
      request === undefined || request === null ? request : structuredClone(request),
      nested);
  }
  let envelope = {};
  envelope = bindDeclaredValue(envelope, capabilityIdPath, capabilityId);
  envelope.disposition = TERMINATED_DISPOSITION;
  return bindDeclaredValue(envelope, resultPath, outcome);
}

// The scheduler-shaped factory: the graph overlay binds the request-named
// mechanic's profile, and this provider executes the named target under the
// invocation context the host carries (pinned read session, governed effects,
// invocation chain).
export function createRequestNamedCapabilityInvocationProvider(host = {}) {
  return async function invokeRequestNamedCapability(input, context) {
    const value = await invokeAsync(declaredConfiguration(context?.configuration), input, host, context ?? null);
    return { outcomeValue: value };
  };
}

// The direct event-port entry: a declared `invoke-port` operation resolves the
// platform capability to this function and threads the running carrier as the
// input. The invocation context is the carrier context the port invocation
// received.
export async function invokeRequestNamedCapability(configuration, input, context) {
  return invokeAsync(declaredConfiguration(configuration), input, context ?? {}, null);
}

// The configured-target form (declared-read port rule D13): the binding's
// configuration carries the target capability's graph source as data, and the
// target runs with the input as its own through the declared graph runner every
// delivery runs through, read on the carrier's data access. Bound at the declared-read port,
// that data access is the delivery's without the port, so none of the target's
// own reads reach the port. A configuration that also carries the runner's graph
// source (`runnerGraphSource`) runs through that runner, which is never read,
// and reads no execution delivery: the configured form then makes no read of its
// own. The value is the target's scenario output. The context's delivery
// lifetime reaches every port and provider the graphs realize, since each one's
// context is spread from this carrier (D18).
export async function invokeConfiguredCapability(configuration, input, context) {
  const configured = declaredConfiguration(configuration);
  const declared = configured.graphSource;
  if (!object(declared)) throw new Error('CONFIGURED_CAPABILITY_GRAPH_SOURCE_NOT_DECLARED');
  const runner = configured.runnerGraphSource;
  if (runner !== undefined && runner !== null && !object(runner)) throw new Error('CONFIGURED_CAPABILITY_RUNNER_GRAPH_SOURCE_INVALID');
  if (object(runner)) {
    carryAuthority(context, DECLARED_GRAPH_RUNNER, structuredClone(runner));
  } else {
    const delivery = await readExecutionDelivery({ dataAccess: context.dataAccess });
    context.deliveryTarget ??= delivery.defaultTarget;
  }
  const graphSource = { ...structuredClone(declared), input: structuredClone(input) };
  const outcome = await executeDeclaredCapability({ capabilityId: DECLARED_GRAPH_RUNNER }, graphSource, context);
  return scenarioOutput({ result: outcome });
}
