import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDeclaredChangeProvider } from "./semantic-execution-graph-declared-change-provider.mjs";
import { resolveSchedulerProviders } from "../../src/kernel/bootstrap/mechanic-registry.mjs";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

function cellContext(configuration) {
  return { configuration: { binding: { platformCapabilityId: "sda-declared-change-port.v1", configuration } } };
}

test("a declared change is admitted and executed through the host runner and its receipt is returned", async () => {
  const calls = [];
  const receipt = {
    contractId: "declared-change-receipt.v1",
    changeId: "install-provider-binding-change",
    changeKind: "provider-binding",
    disposition: "COMMITTED",
    guardsRestored: 1,
    before: { disposition: "ADMITTED" },
    result: [[{ disposition: "INSTALLED" }]]
  };
  const provider = createDeclaredChangeProvider({
    executeDeclaredChange: async (change, options) => {
      calls.push({ change, options });
      return receipt;
    }
  });
  const input = { change: { contractId: "provider-binding-change.v1", providerId: "example" } };
  const outcome = await provider(input, cellContext({
    changeKind: "provider-binding",
    payloadPath: "change"
  }));

  assert.deepEqual(calls, [{
    change: {
      contractId: "declared-change.v1",
      changeKind: "provider-binding",
      payload: { contractId: "provider-binding-change.v1", providerId: "example" }
    },
    options: undefined
  }]);
  assert.deepEqual(outcome.outcomeValue, receipt);
  assert.deepEqual(input, { change: { contractId: "provider-binding-change.v1", providerId: "example" } },
    "the provider must not mutate the carrier");
});

test("the change kind and payload may both be read from declared carrier paths", async () => {
  const calls = [];
  const provider = createDeclaredChangeProvider({
    executeDeclaredChange: async change => { calls.push(change); return { disposition: "ROLLED_BACK" }; }
  });
  const outcome = await provider({ selection: { kind: "scenario-registration" }, proposal: { payload: { a: 1 } } },
    cellContext({ changeKindPath: "selection.kind", payloadPath: "proposal.payload" }));

  assert.deepEqual(calls, [{
    contractId: "declared-change.v1",
    changeKind: "scenario-registration",
    payload: { a: 1 }
  }]);
  assert.deepEqual(outcome.outcomeValue, { disposition: "ROLLED_BACK" });
});

test("an inline declared payload wins over the carrier without naming a writer", async () => {
  const calls = [];
  const declaredPayload = { contractId: "scenario-registration-change.v1", capabilityId: "say-hello-world" };
  const provider = createDeclaredChangeProvider({
    executeDeclaredChange: async change => { calls.push(change); return { disposition: "COMMITTED" }; }
  });
  await provider({ unrelated: true }, cellContext({ changeKind: "scenario-registration", payload: declaredPayload }));
  assert.deepEqual(calls[0].payload, declaredPayload);
});

test("declared change refusals are deterministic", async () => {
  const configured = createDeclaredChangeProvider({
    executeDeclaredChange: async () => ({ disposition: "COMMITTED" })
  });
  await assert.rejects(() => configured({}, cellContext({ payloadPath: "change" })),
    error => error.message === "DECLARED_CHANGE_KIND_MISSING");
  await assert.rejects(() => configured({}, cellContext({ changeKind: "scenario-registration", payloadPath: "change" })),
    error => error.message === "DECLARED_CHANGE_PAYLOAD_MISSING");
  await assert.rejects(() => configured({}, cellContext({ changeKind: "scenario-registration", payload: "not-an-object" })),
    error => error.message === "DECLARED_CHANGE_PAYLOAD_MISSING");
  await assert.rejects(() => createDeclaredChangeProvider({})(
    { change: {} }, cellContext({ changeKind: "scenario-registration", payloadPath: "change" })),
    error => error.message === "DECLARED_CHANGE_EXECUTOR_MISSING");
  await assert.rejects(() => createDeclaredChangeProvider({ executeDeclaredChange: async () => null })(
    { change: {} }, cellContext({ changeKind: "scenario-registration", payloadPath: "change" })),
    error => error.message === "DECLARED_CHANGE_RECEIPT_MISSING");
});

test("a declared grant literal is forwarded to the executor verbatim", async () => {
  const calls = [];
  const provider = createDeclaredChangeProvider({
    executeDeclaredChange: async change => { calls.push(change); return { disposition: "COMMITTED" }; }
  });
  const outcome = await provider({ change: { contractId: "provider-binding-change.v1" } }, cellContext({
    changeKind: "provider-binding",
    payloadPath: "change",
    grantExecuteOn: ["analysis.dungeon_dispatch_command"]
  }));

  assert.deepEqual(calls, [{
    contractId: "declared-change.v1",
    changeKind: "provider-binding",
    payload: { contractId: "provider-binding-change.v1" },
    grantExecuteOn: ["analysis.dungeon_dispatch_command"]
  }]);
  assert.deepEqual(outcome.outcomeValue, { disposition: "COMMITTED" });
});

test("a declared grant path resolves against the carrier and an unresolved path refuses", async () => {
  const calls = [];
  const provider = createDeclaredChangeProvider({
    executeDeclaredChange: async change => { calls.push(change); return { disposition: "COMMITTED" }; }
  });
  const input = {
    change: { contractId: "provider-binding-change.v1" },
    provisioning: { grants: ["analysis.dungeon_dispatch_command"] }
  };
  await provider(input, cellContext({
    changeKind: "provider-binding",
    payloadPath: "change",
    grantExecuteOnPath: "provisioning.grants"
  }));
  assert.deepEqual(calls[0].grantExecuteOn, ["analysis.dungeon_dispatch_command"]);
  assert.deepEqual(input.provisioning.grants, ["analysis.dungeon_dispatch_command"],
    "the provider must not consume the carrier");

  await assert.rejects(() => provider(input, cellContext({
    changeKind: "provider-binding",
    payloadPath: "change",
    grantExecuteOnPath: "provisioning.missing"
  })), error => error.message === "DECLARED_CHANGE_GRANT_TARGET_INVALID");
});

test("a declared grant literal wins over the path", async () => {
  const calls = [];
  const provider = createDeclaredChangeProvider({
    executeDeclaredChange: async change => { calls.push(change); return { disposition: "COMMITTED" }; }
  });
  await provider({
    change: { contractId: "provider-binding-change.v1" },
    provisioning: { grants: ["analysis.other_object"] }
  }, cellContext({
    changeKind: "provider-binding",
    payloadPath: "change",
    grantExecuteOn: ["analysis.dungeon_dispatch_command"],
    grantExecuteOnPath: "provisioning.grants"
  }));
  assert.deepEqual(calls[0].grantExecuteOn, ["analysis.dungeon_dispatch_command"]);
});

test("an absent grant declaration leaves the envelope exactly as before", async () => {
  const calls = [];
  const provider = createDeclaredChangeProvider({
    executeDeclaredChange: async change => { calls.push(change); return { disposition: "COMMITTED" }; }
  });
  await provider({ change: { contractId: "provider-binding-change.v1" } },
    cellContext({ changeKind: "provider-binding", payloadPath: "change" }));

  assert.deepEqual(calls, [{
    contractId: "declared-change.v1",
    changeKind: "provider-binding",
    payload: { contractId: "provider-binding-change.v1" }
  }]);
  assert.deepEqual(Object.keys(calls[0]).sort(), ["changeKind", "contractId", "payload"]);
});

test("a malformed declared grant is never forwarded", async () => {
  const calls = [];
  const provider = createDeclaredChangeProvider({
    executeDeclaredChange: async change => { calls.push(change); return { disposition: "COMMITTED" }; }
  });
  for (const malformed of [[], "analysis.dungeon_dispatch_command", [7], null]) {
    await assert.rejects(() => provider({ change: { contractId: "provider-binding-change.v1" } }, cellContext({
      changeKind: "provider-binding",
      payloadPath: "change",
      grantExecuteOn: malformed
    })), error => error.message === "DECLARED_CHANGE_GRANT_TARGET_INVALID");
  }
  assert.deepEqual(calls, [], "no malformed envelope may reach the executor");
});

test("the inventory registry declares and resolves the declared-change graph provider", async () => {
  const registry = JSON.parse(fs.readFileSync(path.join(repositoryRoot,
    "kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json"), "utf8"));
  const entry = (registry.schedulerProviders ?? [])
    .find(candidate => candidate.providerProfileId === "sda-declared-change-graph-provider.v1");
  assert.ok(entry, "missing sda-declared-change-graph-provider.v1");
  assert.deepEqual({
    effectClassification: entry.effectClassification,
    providerModule: entry.providerModule,
    providerExport: entry.providerExport,
    factory: entry.factory
  }, {
    effectClassification: "effect",
    providerModule: "semantic-execution-graph-declared-change-provider.mjs",
    providerExport: "createDeclaredChangeProvider",
    factory: true
  });
  const providers = await resolveSchedulerProviders(repositoryRoot, {});
  assert.equal(typeof providers["sda-declared-change-graph-provider.v1"], "function");
});
