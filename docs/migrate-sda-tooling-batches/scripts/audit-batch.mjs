#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";

function readJson(file, label) {
  if (!fs.existsSync(file)) throw new Error(`${label} does not exist: ${file}`);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function parseArguments() {
  const args = process.argv.slice(2);
  const harnessIndex = args.indexOf("--harness");
  if (harnessIndex < 0 || !args[harnessIndex + 1]) {
    throw new Error("Usage: node audit-batch.mjs --harness <agentic-harness-root> <capability-id> [<capability-id> ...]");
  }
  const harnessRoot = path.resolve(args[harnessIndex + 1]);
  args.splice(harnessIndex, 2);
  const capabilityIds = [...new Set(args.filter((value) => !value.startsWith("--")))];
  if (capabilityIds.length === 0) throw new Error("Provide at least one capability ID.");
  if (capabilityIds.length > 5) throw new Error("Controlled batches may contain at most five capabilities.");
  return { harnessRoot, capabilityIds };
}

function check(condition, message, failures) {
  if (!condition) failures.push(message);
}

function auditCapability({ capabilityId, harnessRoot, sdaRoot, inventory, authority }) {
  const failures = [];
  const inventoryEntry = inventory.entries?.find((entry) => entry.capabilityId === capabilityId);
  const migration = authority.capabilities?.find((entry) => entry.capabilityId === capabilityId);
  check(Boolean(inventoryEntry), "missing inventory entry", failures);
  check(inventoryEntry?.state === "PROMOTED", `inventory state is ${inventoryEntry?.state ?? "missing"}`, failures);
  check(Boolean(migration), "missing migration authority entry", failures);

  const evidencePath = path.join(harnessRoot, "artifacts", "tooling-migration", capabilityId, "latest.evidence.json");
  let evidence;
  try {
    evidence = readJson(evidencePath, "Promotion evidence");
  } catch (error) {
    failures.push(error.message);
  }

  const testimony = evidence?.verification?.authoringTestimony;
  check(evidence?.disposition === "PROMOTED", `promotion disposition is ${evidence?.disposition ?? "missing"}`, failures);
  check(evidence?.verification?.disposition === "VERIFIED", `verification disposition is ${evidence?.verification?.disposition ?? "missing"}`, failures);
  check(evidence?.verification?.capabilityId === capabilityId, "verification capability identity mismatch", failures);
  check(evidence?.promotion?.gate?.exitCode === 0, `full gate exit code is ${evidence?.promotion?.gate?.exitCode ?? "missing"}`, failures);
  check(testimony?.disposition === "BOUND", `authoring testimony is ${testimony?.disposition ?? "missing"}`, failures);
  check(testimony?.providerKind === "gemini", `authoring provider is ${testimony?.providerKind ?? "missing"}`, failures);
  check(testimony?.attemptCount === 1, `authoring attempt count is ${testimony?.attemptCount ?? "missing"}`, failures);
  check(Boolean(testimony?.resolvedModel), "resolved authoring model is missing", failures);
  check(migration?.authoringTestimony?.requestFileHash === testimony?.requestFileHash, "request file hash mismatch", failures);
  check(migration?.authoringTestimony?.responseFileHash === testimony?.responseFileHash, "response file hash mismatch", failures);
  check(migration?.authoringTestimony?.candidateHash === testimony?.candidateHash, "structured candidate hash mismatch", failures);

  let activeBinding;
  if (migration?.bindingAuthorityRef) {
    try {
      const bindingAuthority = readJson(path.join(sdaRoot, migration.bindingAuthorityRef), "Provider binding authority");
      activeBinding = bindingAuthority.bindings?.find((binding) => binding.responsibilityId === migration.responsibilityId);
    } catch (error) {
      failures.push(error.message);
    }
  }
  check(Boolean(activeBinding), "active responsibility binding is missing", failures);
  check(activeBinding?.providerId === migration?.replacement?.providerId, "active provider does not match replacement authority", failures);
  check(activeBinding?.implementationRef === migration?.replacement?.implementationRef, "active implementation does not match replacement authority", failures);
  check(activeBinding?.protocol === "projected-consumer-runtime-v2", `active protocol is ${activeBinding?.protocol ?? "missing"}`, failures);

  return {
    capabilityId,
    disposition: failures.length === 0 ? "AUDIT_PASSED" : "AUDIT_FAILED",
    providerId: activeBinding?.providerId ?? null,
    gateDurationMilliseconds: evidence?.promotion?.gate?.durationMilliseconds ?? null,
    authoringModel: testimony?.resolvedModel ?? null,
    failures
  };
}

try {
  const { harnessRoot, capabilityIds } = parseArguments();
  const authority = readJson(path.join(harnessRoot, "conveyor", "tooling-migration.authority.json"), "Migration authority");
  const inventory = readJson(path.join(harnessRoot, "artifacts", "tooling-migration", "inventory.json"), "Migration inventory");
  const sdaRoot = path.resolve(harnessRoot, authority.sdaRepository);
  const capabilities = capabilityIds.map((capabilityId) => auditCapability({ capabilityId, harnessRoot, sdaRoot, inventory, authority }));
  const result = {
    auditType: "controlled-sda-tooling-batch-audit.v1",
    disposition: capabilities.every((entry) => entry.disposition === "AUDIT_PASSED") ? "AUDIT_PASSED" : "AUDIT_FAILED",
    batchSize: capabilities.length,
    capabilities
  };
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (result.disposition !== "AUDIT_PASSED") process.exitCode = 1;
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
