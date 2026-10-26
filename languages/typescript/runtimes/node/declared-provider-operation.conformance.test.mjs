import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { executeSemanticExecutionGraph } from "./semantic-execution-graph-execution-provider.mjs";
import { resolveDeclaredProvider } from "./declared-provider-operation.mjs";

const root = new URL("../../../../", import.meta.url);
const rootPath = fileURLToPath(root);
const fixtureModule = new URL("./declared-provider-operation.fixture.mjs", import.meta.url).href;
const planFixture = JSON.parse(fs.readFileSync(
  new URL("conformance/execution-graph/fixtures/for-each-parity.plan.v3.json", root), "utf8"));

function configuration(profileId, providers) {
  const plan = structuredClone(planFixture.plan);
  for (const binding of plan.realizationOverlay?.providerBindings ?? []) binding.providerProfileId = profileId;
  return {
    configuration: {
      rootExecutionId: planFixture.rootExecutionId,
      providers: [...providers, {
        providerProfileId: "csharp-live-entry",
        language: "csharp",
        type: "Microsoft.Data.SqlClient.SqlConnection",
        method: ".ctor",
        assembly: "Microsoft.Data.SqlClient",
        factory: true
      }]
    },
    input: { plan, input: structuredClone(planFixture.input) }
  };
}

const constructorProvider = {
  providerProfileId: "constructor-profile",
  language: "node",
  module: fixtureModule,
  export: "DeclaredProviderFixture",
  factory: true,
  operations: [{
    operationId: "read",
    parameters: [{ name: "input", source: "input", path: "" }],
    program: [
      {
        bind: "client",
        invocation: "new DeclaredProviderFixture",
        arguments: [{ op: "literal", value: "fixture:" }],
        release: { invocation: "client.close", await: true }
      },
      {
        bind: "value",
        invocation: "client.invoke",
        arguments: [{ op: "path", from: "scope", path: "input" }]
      }
    ],
    result: { from: "value" }
  }]
};

test("carrier-shaped declared providers merge with the registry and run a constructor operation", async () => {
  const { configuration: config, input } = configuration("constructor-profile", [constructorProvider]);
  const result = await executeSemanticExecutionGraph(config, input, {
    sdaRoot: rootPath,
    providers: { "registry-provider": () => ({ outcomeValue: null }) }
  });

  assert.equal(result.disposition, "completed");
  assert.deepEqual(result.outcome, { passed: true, cases: ["alpha", "beta", "gamma"] });
});

test("a declared provider may not duplicate a registry provider", async () => {
  const { configuration: config, input } = configuration("constructor-profile", [constructorProvider]);
  await assert.rejects(
    () => executeSemanticExecutionGraph(config, input, {
      sdaRoot: rootPath,
      providers: { "constructor-profile": () => ({ outcomeValue: null }) }
    }),
    /PROVIDER_AUTHORITY_DUPLICATE:constructor-profile/
  );
});


test("a declared provider for another language is a host configuration failure", async () => {
  const { configuration: config, input } = configuration("csharp-live-entry", []);

  await assert.rejects(
    () => executeSemanticExecutionGraph(config, input, { sdaRoot: rootPath }),
    (error) => {
      assert.match(error.message, /PROVIDER_LANGUAGE_UNAVAILABLE/);
      assert.match(error.message, /csharp-live-entry/);
      assert.match(error.message, /csharp/);
      assert.doesNotMatch(error.message, /PROVIDER_BINDING_DIVERGENCE/);
      return true;
    }
  );
});

test("a missing provider entry still reports binding divergence", async () => {
  const { configuration: config, input } = configuration("missing-profile", [constructorProvider]);

  await assert.rejects(
    () => executeSemanticExecutionGraph(config, input, { sdaRoot: rootPath }),
    /PROVIDER_BINDING_DIVERGENCE/
  );
});


test("declared provider credential resolves from the input data source", async () => {
  const entry = {
    ...constructorProvider,
    operations: [{
      operationId: "read",
      parameters: [{
        name: "connectionString",
        source: "credential",
        dataSource: { idPath: "dataSource" },
        connectionPath: "connection"
      }],
      program: [
        {
          bind: "client",
          invocation: "new DeclaredProviderFixture",
          arguments: [{ op: "path", from: "scope", path: "connectionString" }]
        },
        { bind: "value", invocation: "client.readPrefix" }
      ],
      result: { from: "value" }
    }]
  };
  const provider = await resolveDeclaredProvider(entry, {}, { sdaRoot: rootPath });

  const outcome = await provider({ dataSource: { connection: "secret-connection" } }, {});

  assert.equal(outcome.outcomeValue, "secret-connection");
});