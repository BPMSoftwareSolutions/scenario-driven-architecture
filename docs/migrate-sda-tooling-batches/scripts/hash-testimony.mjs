#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function argument(name) {
  const index = process.argv.indexOf(name);
  if (index < 0 || !process.argv[index + 1]) {
    fail(`Usage: node hash-testimony.mjs --request <path> --response <path>`);
  }
  return path.resolve(process.argv[index + 1]);
}

function digest(value) {
  return `sha256:${crypto.createHash("sha256").update(value).digest("hex")}`;
}

const requestPath = argument("--request");
const responsePath = argument("--response");

if (!fs.existsSync(requestPath)) fail(`Request does not exist: ${requestPath}`);
if (!fs.existsSync(responsePath)) fail(`Response does not exist: ${responsePath}`);

const requestBytes = fs.readFileSync(requestPath);
const responseBytes = fs.readFileSync(responsePath);
let response;
try {
  response = JSON.parse(responseBytes.toString("utf8"));
} catch (error) {
  fail(`Response is not valid JSON: ${error.message}`);
}

if (response.disposition !== "MODEL_RESPONSE_OBTAINED") {
  fail(`Unexpected response disposition: ${response.disposition ?? "missing"}`);
}
if (response.resolvedAuthority?.providerKind !== "gemini") {
  fail(`Expected Gemini testimony, observed: ${response.resolvedAuthority?.providerKind ?? "missing"}`);
}
if (response.proof?.attemptCount !== 1) {
  fail(`Expected exactly one attempt, observed: ${response.proof?.attemptCount ?? "missing"}`);
}
if (!response.result?.structuredValue || typeof response.result.structuredValue !== "object") {
  fail("Response has no structured candidate value.");
}

process.stdout.write(`${JSON.stringify({
  requestFileHash: digest(requestBytes),
  responseFileHash: digest(responseBytes),
  candidateHash: digest(JSON.stringify(response.result.structuredValue)),
  providerKind: response.resolvedAuthority.providerKind,
  resolvedModel: response.resolvedAuthority.resolvedModel,
  invocationId: response.invocationId,
  attemptCount: response.proof.attemptCount
}, null, 2)}\n`);

