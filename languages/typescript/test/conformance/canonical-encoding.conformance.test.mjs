import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  normalizeCanonicalRecord,
  readCanonicalRecord,
  writeCanonicalRecord
} from "../../runtimes/node/canonical-encoding/canonical-record.mjs";
import { encodeCe1, decodeCe1 } from "../../runtimes/node/canonical-encoding/ce1.mjs";

const corpus = JSON.parse(readFileSync(
  new URL("../../../../conformance/corpus/kernel/canonical-encoding.v1.json", import.meta.url), "utf8"));

const DECLARATIONS = { recordTypes: corpus.recordTypes, dictionaries: corpus.dictionaries };

function optionsFor(vector) {
  return { recordType: vector.recordType, ...DECLARATIONS };
}

function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  return bytes;
}

function bytesToHex(bytes) {
  return [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function inputOf(vector) {
  return vector.inputHex === undefined ? vector.input : hexToBytes(vector.inputHex);
}

function refusalFrom(work) {
  try {
    work();
  } catch (error) {
    return error;
  }
  return null;
}

function assertRefusal(work, code, label) {
  const error = refusalFrom(work);
  assert.ok(error instanceof Error, `${label}: expected refusal ${code}, but no error was thrown`);
  assert.equal(error.code, code, `${label}: ${error.message}`);
}

function assertCanonicalBytes(label, canonical, expected) {
  assert.equal(canonical, expected.canonical, `${label}: canonical text`);
  const bytes = Buffer.from(canonical, "utf8");
  assert.equal(bytes.length, expected.byteLength, `${label}: byteLength`);
  assert.equal(`sha256:${createHash("sha256").update(bytes).digest("hex")}`, expected.sha256, `${label}: sha256`);
}

function assertNormalize(vector) {
  const options = optionsFor(vector);
  const label = vector.vectorId;
  const input = inputOf(vector);
  const canonical = normalizeCanonicalRecord(input, options);
  assertCanonicalBytes(label, canonical, vector.expected);
  const value = readCanonicalRecord(input, options);
  assert.equal(bytesToHex(encodeCe1(value, options)), vector.expected.ce1Hex, `${label}: ce1Hex`);
  assert.equal(writeCanonicalRecord(decodeCe1(hexToBytes(vector.expected.ce1Hex), options)), canonical, `${label}: canonical(decode)`);
  assert.equal(normalizeCanonicalRecord(canonical, options), canonical, `${label}: canonical(canonical)`);
}

function assertRoundtrip(vector) {
  const options = optionsFor(vector);
  const label = vector.vectorId;
  const value = readCanonicalRecord(vector.canonical, options);
  assert.equal(bytesToHex(encodeCe1(value, options)), vector.expected.ce1Hex, `${label}: ce1Hex`);
  assert.equal(writeCanonicalRecord(decodeCe1(hexToBytes(vector.expected.ce1Hex), options)), vector.canonical, `${label}: canonical(decode)`);
  assert.equal(normalizeCanonicalRecord(vector.canonical, options), vector.canonical, `${label}: canonical(canonical)`);
}

function assertDecode(vector) {
  const options = optionsFor(vector);
  const label = vector.vectorId;
  const bytes = hexToBytes(vector.ce1Hex);
  if (vector.expected.failureCode !== undefined) {
    assertRefusal(() => decodeCe1(bytes, options), vector.expected.failureCode, label);
    return;
  }
  const value = decodeCe1(bytes, options);
  assert.equal(writeCanonicalRecord(value), vector.expected.canonical, `${label}: canonical(decode)`);
  assert.equal(bytesToHex(encodeCe1(value, options)), vector.expected.reencodedHex, `${label}: reencodedHex`);
}

function assertRefuse(vector) {
  const options = optionsFor(vector);
  const label = vector.vectorId;
  if (vector.stage === "normalize") {
    const input = inputOf(vector);
    assertRefusal(() => normalizeCanonicalRecord(input, options), vector.expected.failureCode, label);
    return;
  }
  assertRefusal(() => decodeCe1(hexToBytes(vector.ce1Hex), options), vector.expected.failureCode, label);
}

const FAMILY_ASSERTIONS = {
  normalize: assertNormalize,
  roundtrip: assertRoundtrip,
  decode: assertDecode,
  refuse: assertRefuse
};

test("the corpus declares the recorded vector counts", () => {
  assert.equal(corpus.vectors.length, corpus.counts.total);
  const byFamily = {};
  const byCategory = {};
  for (const vector of corpus.vectors) {
    byFamily[vector.family] = (byFamily[vector.family] ?? 0) + 1;
    byCategory[vector.category] = (byCategory[vector.category] ?? 0) + 1;
  }
  assert.deepEqual(byFamily, corpus.counts.byFamily);
  assert.deepEqual(byCategory, corpus.counts.byCategory);
});

for (const vector of corpus.vectors) {
  test(`canonical encoding vector ${vector.vectorId}`, () => {
    const assertVector = FAMILY_ASSERTIONS[vector.family];
    assert.ok(assertVector, `${vector.vectorId}: unknown family ${vector.family}`);
    assertVector(vector);
  });
}
