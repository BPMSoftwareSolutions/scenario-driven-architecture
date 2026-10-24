import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createGovernedEffectContext } from "./native-mechanic-primitives.mjs";
import { applyCredential, storeSecret } from "./secret-vault-provider.mjs";
import { executeSemanticExecutionGraph } from "./semantic-execution-graph-execution-provider.mjs";
import { canonicalGraphDigest } from "./semantic-execution-graph/normalizer.js";

const root = new URL("../../../../", import.meta.url);
const rootPath = fileURLToPath(root);
const authorityPath = new URL(
  "conformance/corpus/declared-provider-credential/host-credential-authority.v1.json", root);
const connectionString = process.env.SDA_SQLSERVER_TEST_CONNECTION;

function authority() {
  return JSON.parse(fs.readFileSync(authorityPath, "utf8"));
}

function singleProviderPlan() {
  const digest = `sha256:${"a".repeat(64)}`;
  const graph = {
    graphType: "sda-semantic-execution-graph.v1",
    graphId: "graph:consumer-sql-live",
    graphVersion: "1.0.0",
    rootCellId: "cell:provider",
    authority: { capabilityId: "consumer-sql-live", authorityDigest: digest, sourceRefs: ["fixture.json"] },
    cells: [{
      cellId: "cell:provider",
      semanticAddress: "fixture/cell:provider",
      altitude: "provider",
      parentCellId: null,
      input: { portId: "cell:provider:input", contractId: "fixture-input.v1" },
      execution: {
        kind: "invoke-port",
        authorityId: "authority:cell:provider",
        authorityDigest: digest,
        protocolRef: "cell-execution-protocol.v1",
        providerSlotId: "slot:cell:provider",
        configuration: {
          kind: "invoke-port",
          portId: "provider",
          binding: { platformCapabilityId: "fixture-provider.v1", configuration: {} }
        }
      },
      outcome: { portId: "cell:provider:outcome", contractId: "fixture-outcome.v1", variants: ["SUCCESS"] },
      sourcePointers: ["fixture.json#/cell:provider"],
      sourceAuthorityDigests: [digest],
      terminal: true
    }],
    edges: [],
    decompositions: [],
    edgeGroups: [],
    recurrenceAuthorities: [],
    requiredProviderSlots: [{
      slotId: "slot:cell:provider",
      cellId: "cell:provider",
      mechanicId: "fixture-provider.v1",
      profileConstraints: ["profile-bound"]
    }]
  };
  const canonicalDigest = canonicalGraphDigest(graph);
  const plan = {
    executionEmbodimentPlanType: "consumer-execution-embodiment-plan.v3",
    target: "node",
    canonicalGraph: graph,
    canonicalGraphDigest: canonicalDigest,
    realizationOverlay: {
      overlayType: "execution-graph-realization-overlay.v1",
      overlayId: "overlay:consumer-sql-live",
      graphId: "graph:consumer-sql-live",
      canonicalGraphDigest: canonicalDigest,
      targetId: "node",
      providerBindings: [{
        slotId: "slot:cell:provider",
        cellId: "cell:provider",
        mechanicId: "fixture-provider.v1",
        providerProfileId: "sql-server-client",
        providerProfileDigest: `sha256:${"b".repeat(64)}`,
        implementationRef: "fixture"
      }],
      physicalCells: [],
      physicalEdges: []
    }
  };
  return plan;
}

test("consumer reads from SQL Server with the vault connection string", {
  skip: connectionString === undefined || connectionString.length === 0
    ? "Set SDA_SQLSERVER_TEST_CONNECTION to a TCP-reachable SQL Server to run the live consumer wiring test."
    : false
}, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sda-node-sql-vault-"));
  try {
    const declaration = authority();
    const declared = declaration.credentials[0];
    const declaredLocator = declared.connection.storeLocator;
    const hostLocator = path.join(directory, "host", "sfx", "vault");
    const effectContext = createGovernedEffectContext({
      secretVaultKeyHandle: {
        vaultId: "node-sql-live",
        keyVersion: 1,
        keyBytes: crypto.randomBytes(32)
      },
      vaultLocatorBindings: { [declaredLocator]: hostLocator }
    });
    const storeConfiguration = {
      operation: "store",
      storeLocator: declaredLocator,
      allowedReferenceNames: [declared.credentialReference],
      maximumSecretBytes: 4096
    };
    const stored = await storeSecret(storeConfiguration, {
      referenceName: declared.credentialReference,
      secret: connectionString
    }, null, effectContext);
    assert.equal(stored.disposition, "CREDENTIAL_STORED");
    const applied = await applyCredential({
      operation: "apply",
      storeLocator: declaredLocator,
      allowedReferenceNames: [declared.credentialReference],
      referencePolicy: [{
        referenceName: declared.credentialReference,
        requestingCapabilityIds: ["consumer-sql-live"],
        endpointAuthorityDigests: ["consumer-sql-live-endpoint"],
        effectScopes: ["consumer-sql-live-effect"],
        injectionRule: { id: "consumer-sql-live-rule", headerName: "X-Consumer-Sql-Live" }
      }]
    }, {
      credentialReference: declared.credentialReference,
      invocationIdentity: "consumer-sql-live-invocation",
      requestingCapabilityId: "consumer-sql-live",
      endpointAuthorityDigest: "consumer-sql-live-endpoint",
      effectScope: "consumer-sql-live-effect"
    }, null, effectContext);
    assert.equal(applied.disposition, "CREDENTIAL_BOUND");
    const binding = effectContext.credentialBindings.get(applied.opaqueBindingId);
    assert.equal(binding.credential, connectionString);

    const providerEntry = {
      providerProfileId: "sql-server-client",
      language: "node",
      module: "mssql",
      export: "ConnectionPool",
      factory: true,
      operations: [{
        operationId: "read",
        parameters: [
          {
            name: "connectionString",
            source: "credential",
            dataSource: { objectKind: "DATA_SOURCE", namespace: "sidefx:data-sources", idPath: "dataSource" },
            connectionPath: "connection"
          },
          { name: "statement", source: "input", path: "statement" },
          { name: "input", source: "input", path: "input", encoding: "json-text" },
          { name: "resultColumn", source: "input", path: "resultColumn" }
        ],
        program: [
          {
            bind: "pool",
            invocation: "new ConnectionPool",
            arguments: [{ op: "path", from: "scope", path: "connectionString" }],
            release: { invocation: "pool.close", await: true }
          },
          { invocation: "pool.connect", await: true },
          { bind: "request", invocation: "pool.request" },
          {
            invocation: "request.input",
            arguments: [
              { op: "literal", value: "input" },
              { op: "path", from: "scope", path: "input" }
            ]
          },
          {
            bind: "result",
            invocation: "request.query",
            arguments: [{ op: "path", from: "scope", path: "statement" }],
            await: true
          },
          {
            bind: "row",
            invocation: "result.recordset.$computed.$read",
            selector: { op: "literal", value: 0 }
          },
          {
            bind: "value",
            invocation: "row.$computed.$read",
            selector: { op: "path", from: "scope", path: "resultColumn" }
          }
        ],
        result: { from: "value", encoding: "json-text" }
      }]
    };
    const sqlInput = JSON.stringify({ principalId: "565de6d4-ebcd-408b-9359-04d21dc62183" });
    const plan = singleProviderPlan();
    const result = await executeSemanticExecutionGraph(
      { rootExecutionId: "consumer-sql-live.execution", providers: [providerEntry] },
      {
        plan,
        input: {
          statement: "SELECT @input AS value",
          input: sqlInput,
          resultColumn: "value",
          dataSource: { connection: declared.connection }
        }
      },
      {
        sdaRoot: rootPath,
        resolveProviderCredential: (parameter, input) => {
          const connection = input?.dataSource?.connection;
          return connection?.credentialReference === declared.credentialReference
            && connection?.storeLocator === declared.connection.storeLocator
            ? binding.credential
            : null;
        }
      });

    assert.equal(result.disposition, "completed", JSON.stringify(result));
    assert.equal(result.outcome.principalId, "565de6d4-ebcd-408b-9359-04d21dc62183");
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
