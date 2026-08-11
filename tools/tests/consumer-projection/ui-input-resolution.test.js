"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

test("digest-bound input resolution turns ordinary sources into reviewable semantic records", async (context) => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "sda-input-resolution-"));
  context.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  const { resolveConsumerInput } = await import("../../../artifacts/tools/dist/ui-parity/application/ui-input-resolution.js");
  const { canonicalDigest } = await import("../../../artifacts/tools/dist/ui-parity/proof/canonical-ui-authority.js");
  const authority = {
    authorityType: "consumer-input-resolution-authority.v1",
    authorityId: "test-input-resolution",
    profiles: [
      {
        profileId: "candidate-evidence",
        sectionHeadings: ["PROFESSIONAL EXPERIENCE"],
        experienceSectionHeadings: ["PROFESSIONAL EXPERIENCE"],
        skillVocabulary: ["React", "Java"],
        styleRoles: { section: [], company: [], role: [], bullet: [] }
      },
      {
        profileId: "target-opportunity",
        requirementSectionHeadings: ["Requirements"],
        skillVocabulary: ["React", "Java"]
      }
    ],
    recipes: [{
      recipeId: "import-sources",
      steps: [
        { primitive: "extract-evidence-document", sourceRole: "candidate-document", profileId: "candidate-evidence", targetRole: "candidate-review" },
        { primitive: "project-evidence-document", sourceRole: "candidate-review", targetRole: "candidate-preview" },
        { primitive: "extract-requirement-source", urlSourceRole: "opportunity-url", textSourceRole: "opportunity-description", profileId: "target-opportunity", targetRole: "opportunity-review" }
      ],
      outputs: [
        { outputRole: "candidate-review", fromRole: "candidate-review" },
        { outputRole: "candidate-preview", fromRole: "candidate-preview" },
        { outputRole: "opportunity-review", fromRole: "opportunity-review" }
      ]
    }]
  };
  fs.writeFileSync(path.join(workspace, "input-resolution.authority.json"), `${JSON.stringify(authority, null, 2)}\n`, "utf8");
  const operation = {
    authorityRef: "input-resolution.authority.json",
    authorityDigest: canonicalDigest(authority),
    recipeId: "import-sources",
    sourceBindings: [
      { role: "candidate-document", stateId: "candidate-document-state" },
      { role: "opportunity-url", stateId: "opportunity-url-state" },
      { role: "opportunity-description", stateId: "opportunity-description-state" }
    ]
  };
  const evidenceDocument = [
    "Jordan Candidate",
    "Principal Engineer",
    "PROFESSIONAL EXPERIENCE",
    "Example Systems",
    "Platform Architect 2021 - Present",
    "· Built React and Java delivery platforms with governed evidence."
  ].join("\n");
  const opportunity = [
    "Position: Principal Platform Engineer",
    "Company: Target Systems",
    "Requirements:",
    "- Lead React platform architecture.",
    "- Establish Java delivery standards.",
    "- Build accessible user experiences across native frameworks."
  ].join("\n");
  const result = await resolveConsumerInput(workspace, operation, {
    "candidate-document-state": JSON.stringify({
      fileName: "candidate.txt",
      mediaType: "text/plain",
      contentBase64: Buffer.from(evidenceDocument, "utf8").toString("base64")
    }),
    "opportunity-url-state": "",
    "opportunity-description-state": opportunity
  });

  assert.equal(result.disposition, "ADMITTED");
  assert.equal(result.outputs["candidate-review"].candidate.name, "Jordan Candidate");
  assert.equal(result.outputs["candidate-review"].experiences.length, 1);
  assert.deepEqual(result.outputs["candidate-review"].experiences[0].skills, ["React", "Java"]);
  assert.equal(result.outputs["candidate-preview"].documentType, "semantic-document.v1");
  assert.equal(result.outputs["candidate-preview"].blocks[0].primary, "Jordan Candidate");
  assert.match(JSON.stringify(result.outputs["candidate-preview"]), /Built React and Java delivery platforms/);
  assert.equal(result.outputs["opportunity-review"].title, "Principal Platform Engineer");
  assert.equal(result.outputs["opportunity-review"].organization, "Target Systems");
  assert.equal(result.outputs["opportunity-review"].requirements.length, 3);
});

test("input resolution rejects authority drift before executing a recipe", async (context) => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "sda-input-resolution-drift-"));
  context.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  const { resolveConsumerInput } = await import("../../../artifacts/tools/dist/ui-parity/application/ui-input-resolution.js");
  const authority = { authorityType: "consumer-input-resolution-authority.v1", authorityId: "drift", profiles: [], recipes: [] };
  fs.writeFileSync(path.join(workspace, "authority.json"), JSON.stringify(authority), "utf8");

  await assert.rejects(
    resolveConsumerInput(workspace, {
      authorityRef: "authority.json",
      authorityDigest: `sha256:${"0".repeat(64)}`,
      recipeId: "missing",
      sourceBindings: []
    }, {}),
    /INPUT_RESOLUTION_AUTHORITY_DIGEST_DIVERGENCE/
  );
});

test("a committed file value overrides stale render state during automatic input resolution", async (context) => {
  const { createUiOperationExecutor } = await import("../../../languages/browser/runtime/ui-operation-executor.mjs");
  const originalFetch = global.fetch;
  context.after(() => { global.fetch = originalFetch; });
  let request;
  global.fetch = async (_url, options) => {
    request = JSON.parse(options.body);
    return new Response(JSON.stringify({ outputs: { "candidate-review": { candidate: { name: "Jordan Candidate" }, experiences: [] } } }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };
  let model = { inputs: { "candidate-document-state": "" }, busy: false, status: "Ready", error: "", validation: {} };
  const updateModel = (update) => { model = update(model); };
  const state = { inputs: model.inputs };
  const executor = createUiOperationExecutor({ interaction: { validation: [] }, state, updateModel, activeRequest: { current: null } });
  const committedDocument = JSON.stringify({ fileName: "candidate.docx", mediaType: "application/test", contentBase64: "AQ==" });

  await executor.execute({
    kind: "resolve-input",
    arguments: {
      authorityRef: "input-resolution.authority.json",
      authorityDigest: `sha256:${"1".repeat(64)}`,
      recipeId: "import-candidate-document",
      sourceBindings: [{ role: "candidate-document", stateId: "candidate-document-state" }],
      targetBindings: [{ role: "candidate-review", stateId: "candidate-import-review-state" }]
    }
  }, { "candidate-document-state": committedDocument });

  assert.equal(request.sources["candidate-document-state"], committedDocument);
  assert.match(model.inputs["candidate-import-review-state"], /Jordan Candidate/);
  assert.equal(model.status, "Sources admitted");
});

test("capability outcome bindings replace the imported document in the same preview state", async (context) => {
  const { createUiOperationExecutor } = await import("../../../languages/browser/runtime/ui-operation-executor.mjs");
  const originalFetch = global.fetch;
  context.after(() => { global.fetch = originalFetch; });
  global.fetch = async () => new Response(JSON.stringify({
    disposition: "ADMITTED",
    outcome: {
      resultModel: {
        document: { documentType: "semantic-document.v1", title: "Tailored document", blocks: [] }
      }
    }
  }), { status: 200, headers: { "content-type": "application/json" } });
  let model = {
    inputs: {
      "canonical-input": JSON.stringify({ candidateProfile: {}, targetOpportunity: {} }),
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

  assert.match(model.inputs["document-preview-state"], /Tailored document/);
  assert.doesNotMatch(model.inputs["document-preview-state"], /Imported document/);
  assert.equal(model.status, "Completed");
});
