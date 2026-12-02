import path from "node:path";
import { pathToFileURL } from "node:url";
import { bindValueAt, createGovernedEffectContext, valueAt } from "./native-mechanic-primitives.mjs";
import { canonicalApplicationDigest } from "./canonical-application-digest.mjs";

// Graph-scheduler provider for the composed `invoke-binding-v2` port
// (`sda-projected-capability-invocation-port.v2`). The projected consumer
// carrier executes this mechanic inside its registry loader; this provider
// gives the kernel's graph scheduler the same semantics, so a declared
// capability whose operation invokes another capability's projected
// application runs through the same path as any other effect provider.
//
// An invocation whose declared configuration carries `declaredApplication`
// composes the child from those declared documents (binding, execution plan,
// fixtures, mechanical sterility/conformance): the row is the authority and no
// repository path is read. A configuration carrying `applicationRef`
// (`{ ref, digest }`) resolves the declared application through the host's
// `resolveDeclaredApplication(ref, digest)` seam, verifies the digest and
// composes it with the same semantics; resolution and composition are memoized
// by digest for the invocation. Otherwise the invoked application is the
// separately projected binding named by `configuration.bindingRef`, resolved
// against `configuration.bindingBase` / `context.bindingBase` (estate-root
// relative) or `context.estateRoot`; those are estate-local projections outside
// the SDA capability tree. The binding and plan authority digests are verified
// before the child executes. The child shares the invocation's effect context,
// so a one-use credential binding it places there is visible to the sibling
// exchange operation in the same invocation. Nested testimony is retained
// inside the child platform and is not re-emitted by this provider.

let consumerPlatformPromise = null;
async function consumerPlatform() {
  consumerPlatformPromise ??= import("./admitted-consumer-platform.mjs");
  return consumerPlatformPromise;
}

function directoryUrl(directory) {
  const href = pathToFileURL(path.resolve(directory)).href;
  return href.endsWith("/") ? href : `${href}/`;
}

function bindingBaseUrl(declared, context, host) {
  const bindingBase = [declared?.bindingBase, context?.bindingBase, host?.bindingBase]
    .find((value) => typeof value === "string" && value.length > 0);
  if (bindingBase !== undefined) {
    if (path.isAbsolute(bindingBase)) return directoryUrl(bindingBase);
    const root = typeof context?.estateRoot === "string" && context.estateRoot.length > 0
      ? context.estateRoot
      : process.cwd();
    return directoryUrl(path.join(root, bindingBase));
  }
  if (typeof context?.estateRoot === "string" && context.estateRoot.length > 0) {
    return directoryUrl(context.estateRoot);
  }
  return import.meta.url;
}

// The direct entry, the same shape in every kernel: (configuration, state,
// context). The configuration is the port's declared configuration (a bound
// cell's {binding: {configuration}} is unwrapped), the state is the parent
// carrier, and the context carries the invocation root and the host's
// resolveDeclaredApplication seam where it binds one. The value is the
// invocation's outcome value.
export async function invokeProjectedCapability(configuration, state, context = {}) {
  const provider = createProjectedCapabilityInvocationProvider({
    resolveDeclaredApplication: context?.resolveDeclaredApplication
  });
  const { outcomeValue } = await provider(state, { ...(context ?? {}), configuration });
  return outcomeValue;
}

export function createProjectedCapabilityInvocationProvider(host = {}) {
  const effectContext = host.effectContext ?? createGovernedEffectContext(host.effectContextOverrides);
  return async function invokeProjectedCapability(input, context) {
    const declared = context?.configuration?.binding?.configuration ?? context?.configuration ?? {};
    const declaredApplication = declared.declaredApplication;
    const applicationReference = declared.applicationRef;
    const required = ["bindingDigest", "capabilityAuthorityDigest", "requestPath", "lineageMode"];
    if (declared.resultMode !== "replace-carrier") required.push("resultPath");
    if (declaredApplication === undefined && applicationReference === undefined) required.push("bindingRef");
    const missing = required.filter((property) => typeof declared[property] !== "string" || declared[property].length === 0);
    if (missing.length > 0) throw new Error(`PROJECTED_CAPABILITY_V2_CONFIGURATION_MISSING: '${missing.join(",")}'`);
    if (declaredApplication !== undefined && (declaredApplication === null || typeof declaredApplication !== "object" || Array.isArray(declaredApplication))) {
      throw new Error("PROJECTED_CAPABILITY_DECLARED_APPLICATION_INVALID");
    }
    if (applicationReference !== undefined
      && (declaredApplication !== undefined || (typeof declared.bindingRef === "string" && declared.bindingRef.length > 0))) {
      throw new Error("PROJECTED_CAPABILITY_DECLARED_APPLICATION_INVALID");
    }
    if (declared.lineageMode !== "retain-nested-execution") {
      throw new Error(`PROJECTED_CAPABILITY_LINEAGE_MODE_UNSUPPORTED: '${declared.lineageMode}'`);
    }
    if (input === null || typeof input !== "object" || Array.isArray(input)) {
      throw new Error("PROJECTED_CAPABILITY_PARENT_CARRIER_REQUIRED");
    }
    if (declared.invocationCondition !== undefined) {
      const condition = declared.invocationCondition;
      if (condition === null || typeof condition !== "object" || Array.isArray(condition)
        || typeof condition.path !== "string" || condition.path.length === 0
        || !Object.hasOwn(condition, "equals") || condition.whenFalse !== "preserve-carrier") {
        throw new Error("PROJECTED_CAPABILITY_INVOCATION_CONDITION_INVALID");
      }
      if (valueAt(input, condition.path) !== condition.equals) return { outcomeValue: structuredClone(input) };
    }
    const request = valueAt(input, declared.requestPath);
    if (request === undefined) throw new Error(`PROJECTED_CAPABILITY_REQUEST_PATH_MISSING: '${declared.requestPath}'`);

    const {
      composeConfiguredApplication, createDeclaredApplicationSession, loadPlanApplication, platformMechanics
    } = await consumerPlatform();
    const session = createDeclaredApplicationSession({
      resolveDeclaredApplication: context?.resolveDeclaredApplication ?? host.resolveDeclaredApplication
    });
    const composed = declaredApplication === undefined && applicationReference === undefined
      ? undefined
      : await composeConfiguredApplication(declared, session);
    const application = composed ?? loadPlanApplication(bindingBaseUrl(declared, context, host), declared.bindingRef);
    const observedBindingDigest = canonicalApplicationDigest(application.binding);
    if (observedBindingDigest !== declared.bindingDigest) {
      throw new Error(`PROJECTED_CAPABILITY_BINDING_DIGEST_MISMATCH: expected '${declared.bindingDigest}' observed '${observedBindingDigest}'`);
    }
    const observedAuthorityDigest = application.plan.executionEmbodimentPlanType === "consumer-execution-embodiment-plan.v3"
      ? application.plan.canonicalGraph.authority.authorityDigest
      : application.plan.source.capabilityAuthorityDigest;
    if (observedAuthorityDigest !== declared.capabilityAuthorityDigest) {
      throw new Error(`PROJECTED_CAPABILITY_AUTHORITY_DIGEST_MISMATCH: expected '${declared.capabilityAuthorityDigest}' observed '${observedAuthorityDigest}'`);
    }
    const result = await platformMechanics.invokeScenario(application, request, {
      rootExecutionId: context?.rootExecutionId ?? "projected-capability-invocation",
      nativeEffectContext: effectContext,
      ...(context?.signal === undefined ? {} : { signal: context.signal })
    });
    if (!["terminated", "completed"].includes(result.disposition)) {
      throw new Error(`PROJECTED_CAPABILITY_INVOCATION_FAILED: ${result.errorCode ?? result.disposition}`);
    }
    const outcomeValue = declared.resultMode === "replace-carrier"
      ? result.outcome
      : bindValueAt(input, declared.resultPath, result.outcome);
    return { outcomeValue };
  };
}
