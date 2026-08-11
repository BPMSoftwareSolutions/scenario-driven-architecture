"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const REPOSITORY_ROOT = path.resolve(__dirname, "../../..");
const CONTRACT_ROOT = path.join(
  REPOSITORY_ROOT,
  "capabilities",
  "sda-platform",
  "source-observation",
  "contracts"
);

test("the reference text provider emits schema-admitted observation and digest-only evidence", async () => {
  const { AjvSchemaAdmission } = require("../../../artifacts/tools/dist/adapters/contracts/ajv-schema-admission.cjs");
  const { NodeTextSourceObservationProvider } = await import(
    "../../../artifacts/tools/dist/adapters/consumer-projection/node-text-source-observation-provider.js"
  );
  const admission = new AjvSchemaAdmission(CONTRACT_ROOT);
  const sourceEnvelope = {
    fileName: "source.txt",
    mediaType: "text/plain",
    contentBase64: Buffer.from("alpha\nbeta", "utf8").toString("base64")
  };
  assert.equal(
    admission.validate(sourceEnvelope, "ui-file-source-envelope.v1.schema.json").valid,
    true
  );

  const provider = new NodeTextSourceObservationProvider();
  assert.deepEqual(provider.admit(JSON.stringify(sourceEnvelope)), {
    disposition: "SUPPORTED",
    sourceType: "ui-file-source-envelope.v1",
    mediaType: "text/plain"
  });
  const resolution = await provider.observe({
    sourceRole: "selected-document",
    sourceValue: JSON.stringify(sourceEnvelope)
  });

  assert.equal(
    admission.validate(resolution.observation, "consumer-source-observation.v1.schema.json").valid,
    true
  );
  assert.equal(
    admission.validate(resolution.evidence, "consumer-source-observation-evidence.v1.schema.json").valid,
    true
  );
  assert.equal(resolution.observation.text, "alpha\nbeta");
  assert.equal(Object.prototype.hasOwnProperty.call(resolution.evidence, "text"), false);
  assert.equal(resolution.observation.contentDigest, resolution.evidence.contentDigest);
});

test("the reference provider distinguishes ordinary values, malformed envelopes, and unsupported media", async () => {
  const { NodeTextSourceObservationProvider } = await import(
    "../../../artifacts/tools/dist/adapters/consumer-projection/node-text-source-observation-provider.js"
  );
  const provider = new NodeTextSourceObservationProvider();

  assert.deepEqual(provider.admit("ordinary text value"), { disposition: "NOT_APPLICABLE" });
  assert.equal(provider.admit(JSON.stringify({ fileName: "missing-fields" })).code, "SOURCE_OBSERVATION_ENVELOPE_INVALID");
  assert.equal(provider.admit(JSON.stringify({
    fileName: "source.txt",
    mediaType: "text/plain",
    contentBase64: "",
    undeclared: true
  })).code, "SOURCE_OBSERVATION_ENVELOPE_INVALID");
  assert.equal(provider.admit(JSON.stringify({
    fileName: "source.bin",
    mediaType: "application/octet-stream",
    contentBase64: Buffer.from([0, 1]).toString("base64")
  })).code, "SOURCE_OBSERVATION_MEDIA_TYPE_NOT_SUPPORTED");
});

test("the reference provider admits an empty UTF-8 text file", async () => {
  const { AjvSchemaAdmission } = require("../../../artifacts/tools/dist/adapters/contracts/ajv-schema-admission.cjs");
  const { NodeTextSourceObservationProvider } = await import(
    "../../../artifacts/tools/dist/adapters/consumer-projection/node-text-source-observation-provider.js"
  );
  const sourceEnvelope = {
    fileName: "empty.txt",
    mediaType: "text/plain",
    contentBase64: ""
  };
  const admission = new AjvSchemaAdmission(CONTRACT_ROOT);
  assert.equal(admission.validate(sourceEnvelope, "ui-file-source-envelope.v1.schema.json").valid, true);

  const resolution = await new NodeTextSourceObservationProvider().observe({
    sourceRole: "selected-document",
    sourceValue: JSON.stringify(sourceEnvelope)
  });
  assert.equal(resolution.observation.byteLength, 0);
  assert.equal(resolution.observation.text, "");
  assert.equal(resolution.observation.contentDigest, "sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
});
