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
const configurationSource = JSON.parse(fs.readFileSync(
  new URL("conformance/execution-graph/fixtures/configuration-source.plan.v3.json", root), "utf8"));

function configurationSourceProvider(operation) {
  return {
    providerProfileId: configurationSource.providerProfileId,
    language: "node",
    module: fixtureModule,
    export: "DeclaredProviderFixture",
    factory: true,
    operations: [{ operationId: "read", ...operation }]
  };
}

// Each cell appends its own binding's statement to the trail it receives.
const trailOperation = {
  parameters: [{ name: "trail", source: "input", path: "" }, { name: "statement", source: "configuration" }],
  program: [
    {
      bind: "client",
      invocation: "new DeclaredProviderFixture",
      arguments: [{
        op: "join",
        value: { op: "array", items: [
          { op: "path", from: "scope", path: "trail" },
          { op: "literal", value: "/" },
          { op: "path", from: "scope", path: "statement" }
        ] }
      }]
    },
    { bind: "value", invocation: "client.readPrefix" }
  ],
  result: { from: "value" }
};

const encodedOperation = {
  parameters: [{ name: "statement", source: "configuration", encoding: "json-text" }],
  program: [
    {
      bind: "client",
      invocation: "new DeclaredProviderFixture",
      arguments: [{ op: "path", from: "scope", path: "statement" }]
    },
    { bind: "value", invocation: "client.readPrefix" }
  ],
  result: { from: "value", encoding: "json-text" }
};

function runConfigurationSourceCase(caseId, operation) {
  const declared = configurationSource.cases[caseId];
  const source = declared.planFixture === undefined ? { plan: declared.plan, input: configurationSource.input }
    : JSON.parse(fs.readFileSync(new URL(`conformance/execution-graph/fixtures/${declared.planFixture}`, root), "utf8"));
  const plan = structuredClone(source.plan);
  for (const binding of plan.realizationOverlay.providerBindings) binding.providerProfileId = configurationSource.providerProfileId;
  return executeSemanticExecutionGraph(
    { rootExecutionId: configurationSource.rootExecutionId, providers: [configurationSourceProvider(operation)] },
    { plan, input: structuredClone(source.input) },
    { sdaRoot: rootPath });
}

// A refusal reaches the caller as the failed run's outcome or, from a fold body, as the thrown error.
async function refusalOf(run) {
  const settled = await run.then(value => ({ value }), error => ({ error }));
  if (settled.error !== undefined) return settled.error.message;
  assert.equal(settled.value.disposition, "failed");
  return settled.value.outcome.message;
}

test("the configuration source runs each port binding's own value", async () => {
  const result = await runConfigurationSourceCase("per-binding-value", trailOperation);

  assert.equal(result.disposition, configurationSource.cases["per-binding-value"].expected.disposition);
  assert.equal(result.outcome, configurationSource.cases["per-binding-value"].expected.outcome);
});

test("a binding without the declared configuration key refuses", async () => {
  assert.equal(
    await refusalOf(runConfigurationSourceCase("missing-value", trailOperation)),
    configurationSource.cases["missing-value"].expected.refusal);
});

test("a configuration object declared json-text arrives as text", async () => {
  const result = await runConfigurationSourceCase("object-value", encodedOperation);

  assert.equal(result.disposition, configurationSource.cases["object-value"].expected.disposition);
  assert.deepEqual(result.outcome, configurationSource.cases["object-value"].expected.outcome);
});

test("a for-each body carries no binding configuration and refuses", async () => {
  assert.equal(
    await refusalOf(runConfigurationSourceCase("fold-body", trailOperation)),
    configurationSource.cases["fold-body"].expected.refusal);
});
