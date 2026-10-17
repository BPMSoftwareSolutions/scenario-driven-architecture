// Generic "apply a declared change" mechanic: the write counterpart of the
// declared-read factory, riding the governed circuit under the Governed
// Read/Write Execution Law. The change kind is declared data carried in the
// cell's port binding; the payload is either declared inline or read from the
// running carrier at a declared path, so an upstream transformation constructs
// the change from the target state. The executor is the host's governed
// declared-change runner (authority-resolved kind and admission, explicit
// serializable transaction, guard suspension with restore-required, RPC-bound
// parameters, declared result-contract validation); it returns a mutation
// receipt carrying the admitted before-state and the installer's post-write
// recordsets. No writer, capability, scenario, contract or table is named
// here; the estate's admitted change vocabulary names every installer, and an
// unknown class fails closed on the host runner.
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);

function declaredConfiguration(configuration) {
  return configuration?.binding?.configuration ?? configuration ?? {};
}

function valueAt(source, dottedPath) {
  return dottedPath.split(".").filter(Boolean).reduce((value, segment) => value?.[segment], source);
}

function declaredString(source, dottedPath) {
  if (typeof dottedPath !== "string" || dottedPath.length === 0) return null;
  const value = valueAt(source, dottedPath);
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function createDeclaredChangeProvider(host = {}) {
  return async function writeDeclaredChange(input, context) {
    const configuration = declaredConfiguration(context?.configuration);
    const changeKind = typeof configuration.changeKind === "string" && configuration.changeKind.length > 0
      ? configuration.changeKind
      : declaredString(input, configuration.changeKindPath);
    if (changeKind === null || changeKind === undefined) {
      throw new Error("DECLARED_CHANGE_KIND_MISSING");
    }
    const payload = configuration.payload !== undefined
      ? structuredClone(configuration.payload)
      : typeof configuration.payloadPath === "string"
        ? structuredClone(valueAt(input, configuration.payloadPath))
        : structuredClone(input);
    if (!object(payload)) throw new Error("DECLARED_CHANGE_PAYLOAD_MISSING");
    let grantDeclared = Object.hasOwn(configuration, "grantExecuteOn");
    let grantExecuteOn = grantDeclared ? configuration.grantExecuteOn : undefined;
    if (!grantDeclared && typeof configuration.grantExecuteOnPath === "string" && configuration.grantExecuteOnPath.length > 0) {
      grantDeclared = true;
      grantExecuteOn = valueAt(input, configuration.grantExecuteOnPath);
    }
    if (grantDeclared && (!Array.isArray(grantExecuteOn) || grantExecuteOn.length === 0
      || !grantExecuteOn.every(target => typeof target === "string")))
      throw new Error("DECLARED_CHANGE_GRANT_TARGET_INVALID");
    const execute = host.executeDeclaredChange;
    if (typeof execute !== "function") throw new Error("DECLARED_CHANGE_EXECUTOR_MISSING");
    const envelope = { contractId: "declared-change.v1", changeKind, payload };
    if (grantDeclared) envelope.grantExecuteOn = structuredClone(grantExecuteOn);
    const receipt = await execute(envelope);
    if (!object(receipt)) throw new Error("DECLARED_CHANGE_RECEIPT_MISSING");
    return { outcomeValue: receipt };
  };
}
