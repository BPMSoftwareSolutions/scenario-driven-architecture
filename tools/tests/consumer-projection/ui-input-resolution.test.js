"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

test("digest-bound input resolution delegates opaque authority and role-bound sources to a consumer provider", async (context) => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "sda-input-resolution-"));
  context.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  const { resolveConsumerInput } = await import("../../../artifacts/tools/dist/ui-parity/application/ui-input-resolution.js");
  const { canonicalDigest } = await import("../../../artifacts/tools/dist/ui-parity/proof/canonical-ui-authority.js");
  const authority = {
    authorityType: "consumer-semantic-read-model-authority.v1",
    authorityId: "catalog-source-resolution",
    consumerMeaning: { fields: ["recordId", "displayName", "items"] }
  };
  fs.writeFileSync(path.join(workspace, "input-resolution.authority.json"), `${JSON.stringify(authority, null, 2)}\n`, "utf8");
  const operation = {
    authorityRef: "input-resolution.authority.json",
    authorityDigest: canonicalDigest(authority),
    recipeId: "import-catalog-source",
    sourceBindings: [
      { role: "selected-document", stateId: "selected-document-state" },
      { role: "source-description", stateId: "source-description-state" }
    ]
  };
  const encodedDocument = JSON.stringify({
    fileName: "catalog.txt",
    mediaType: "text/plain",
    contentBase64: Buffer.from("alpha\nbeta", "utf8").toString("base64")
  });
  let admittedRequest;
  const provider = {
    providerId: "consumer-owned-catalog-read-model.v1",
    authorityTypes: ["consumer-semantic-read-model-authority.v1"],
    async resolve(request) {
      admittedRequest = request;
      return {
        disposition: "ADMITTED",
        outputs: {
          "review-model": { recordId: "record-001", displayName: "Imported record", items: ["alpha", "beta"] }
        },
        evidence: { evidenceType: "consumer-semantic-read-model-evidence.v1", consumerOwned: true }
      };
    }
  };
  const result = await resolveConsumerInput(workspace, operation, {
    "selected-document-state": encodedDocument,
    "source-description-state": "Catalog source"
  }, provider);

  assert.equal(result.disposition, "ADMITTED");
  assert.equal(result.providerId, provider.providerId);
  assert.equal(result.outputs["review-model"].displayName, "Imported record");
  assert.deepEqual(admittedRequest.authority, authority);
  assert.equal(admittedRequest.recipeId, "import-catalog-source");
  assert.deepEqual(Object.keys(admittedRequest.sources), ["selected-document", "source-description"]);
  assert.equal(admittedRequest.sources["source-description"], "Catalog source");
  assert.equal(admittedRequest.sources["selected-document"], encodedDocument);
  assert.equal(result.evidence.consumerOwned, true);
});

test("input resolution rejects authority drift before invoking a consumer provider", async (context) => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "sda-input-resolution-drift-"));
  context.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  const { resolveConsumerInput } = await import("../../../artifacts/tools/dist/ui-parity/application/ui-input-resolution.js");
  const authority = { authorityType: "consumer-semantic-read-model-authority.v1", authorityId: "drift" };
  fs.writeFileSync(path.join(workspace, "authority.json"), JSON.stringify(authority), "utf8");
  let invoked = false;

  await assert.rejects(
    resolveConsumerInput(workspace, {
      authorityRef: "authority.json",
      authorityDigest: `sha256:${"0".repeat(64)}`,
      recipeId: "resolve-record",
      sourceBindings: []
    }, {}, {
      providerId: "must-not-run.v1",
      authorityTypes: [authority.authorityType],
      async resolve() { invoked = true; return { disposition: "ADMITTED", outputs: {} }; }
    }),
    /INPUT_RESOLUTION_AUTHORITY_DIGEST_DIVERGENCE/
  );
  assert.equal(invoked, false);
});

test("input resolution fails closed when no consumer semantic read-model provider is admitted", async (context) => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "sda-input-resolution-provider-"));
  context.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  const { resolveConsumerInput } = await import("../../../artifacts/tools/dist/ui-parity/application/ui-input-resolution.js");
  const { canonicalDigest } = await import("../../../artifacts/tools/dist/ui-parity/proof/canonical-ui-authority.js");
  const authority = { authorityType: "consumer-semantic-read-model-authority.v1", authorityId: "provider-required" };
  fs.writeFileSync(path.join(workspace, "authority.json"), JSON.stringify(authority), "utf8");

  await assert.rejects(
    resolveConsumerInput(workspace, {
      authorityRef: "authority.json",
      authorityDigest: canonicalDigest(authority),
      recipeId: "resolve-record",
      sourceBindings: [{ role: "source", stateId: "source-state" }]
    }, { "source-state": "opaque consumer source" }),
    /MISSING_CONSUMER_SEMANTIC_READ_MODEL_PROVIDER/
  );
});

test("the UI server rejects a projected source-resolution operation before runtime when its provider is missing", async (context) => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "sda-ui-server-provider-"));
  context.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  const projected = path.join(workspace, "projected");
  fs.mkdirSync(path.join(projected, "ui-parity"), { recursive: true });
  fs.mkdirSync(path.join(projected, "react", "authority"), { recursive: true });
  fs.writeFileSync(path.join(projected, "ui-parity", "targets.json"), JSON.stringify({ admittedTargets: ["react"] }), "utf8");
  fs.writeFileSync(path.join(projected, "react", "index.generated.html"), "<!doctype html>", "utf8");
  fs.writeFileSync(path.join(projected, "react", "authority", "ui-authority.react.json"), JSON.stringify({
    interactionAuthority: { operations: [{ operationId: "resolve-source", kind: "resolve-input" }] }
  }), "utf8");
  const { startUiParityServer } = await import("../../../artifacts/tools/dist/ui-parity/application/ui-parity-server.js");

  await assert.rejects(
    startUiParityServer({ repositoryRoot: path.resolve(__dirname, "../../.."), workspaceRoot: workspace }),
    /MISSING_CONSUMER_SEMANTIC_READ_MODEL_PROVIDER/
  );
});

test("a committed file value overrides stale render state during automatic input resolution", async (context) => {
  const { createUiOperationExecutor } = await import("../../../languages/browser/runtime/ui-operation-executor.mjs");
  const originalFetch = global.fetch;
  context.after(() => { global.fetch = originalFetch; });
  let request;
  global.fetch = async (_url, options) => {
    request = JSON.parse(options.body);
    return new Response(JSON.stringify({ outputs: { "review-model": { displayName: "Imported record", items: [] } } }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };
  let model = { inputs: { "selected-document-state": "" }, busy: false, status: "Ready", error: "", validation: {} };
  const updateModel = (update) => { model = update(model); };
  const state = { inputs: model.inputs };
  const executor = createUiOperationExecutor({ interaction: { validation: [] }, state, updateModel, activeRequest: { current: null } });
  const committedDocument = JSON.stringify({ fileName: "catalog.txt", mediaType: "application/test", contentBase64: "AQ==" });

  await executor.execute({
    kind: "resolve-input",
    arguments: {
      authorityRef: "input-resolution.authority.json",
      authorityDigest: `sha256:${"1".repeat(64)}`,
      recipeId: "import-selected-document",
      sourceBindings: [{ role: "selected-document", stateId: "selected-document-state" }],
      targetBindings: [{ role: "review-model", stateId: "import-review-state" }]
    }
  }, { "selected-document-state": committedDocument });

  assert.equal(request.sources["selected-document-state"], committedDocument);
  assert.match(model.inputs["import-review-state"], /Imported record/);
  assert.equal(model.status, "Sources admitted");
});

test("capability outcome bindings replace an imported document in the same preview state", async (context) => {
  const { createUiOperationExecutor } = await import("../../../languages/browser/runtime/ui-operation-executor.mjs");
  const originalFetch = global.fetch;
  context.after(() => { global.fetch = originalFetch; });
  global.fetch = async () => new Response(JSON.stringify({
    disposition: "ADMITTED",
    outcome: {
      resultModel: {
        document: { documentType: "semantic-document.v1", title: "Final document", blocks: [] }
      }
    }
  }), { status: 200, headers: { "content-type": "application/json" } });
  let model = {
    inputs: {
      "canonical-input": JSON.stringify({ source: {}, target: {} }),
      "document-preview-state": JSON.stringify({ documentType: "semantic-document.v1", title: "Imported document", blocks: [] })
    },
    busy: false, status: "Ready", error: "", validation: {}, result: null, queryResult: null, outcome: null
  };
  const updateModel = (update) => { model = update(model); };
  const state = { inputs: model.inputs };
  const executor = createUiOperationExecutor({ interaction: { validation: [] }, state, updateModel, activeRequest: { current: null } });

  await executor.execute({
    kind: "execute-capability",
    arguments: {
      inputStateId: "canonical-input",
      targetBindings: [{ path: "resultModel.document", stateId: "document-preview-state" }]
    }
  });

  assert.match(model.inputs["document-preview-state"], /Final document/);
  assert.doesNotMatch(model.inputs["document-preview-state"], /Imported document/);
  assert.equal(model.status, "Completed");
});
