import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { resolveSchedulerProviders } from "../../src/kernel/bootstrap/mechanic-registry.mjs";
import { SDA_KERNEL_ROOT } from "../../src/kernel/bootstrap/runtime-configuration.mjs";

test("a host provider authority adds a scheduler provider without editing SDA", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sda-host-provider-authority-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, "provider.mjs"), `
export function create() {
  return async () => ({ outcomeValue: null, disposition: "completed" });
}
`);
  const authority = path.join(root, "providers.json");
  await fs.writeFile(authority, JSON.stringify({
    registryType: "host-provider-authority.v1",
    schedulerProviders: [{
      providerProfileId: "host-test-provider.v1",
      providerModuleRoot: root,
      providerModule: "provider.mjs",
      providerExport: "create",
      factory: true
    }]
  }));

  const providers = await resolveSchedulerProviders(SDA_KERNEL_ROOT, {}, authority);
  assert.equal(typeof providers["host-test-provider.v1"], "function");
  assert.equal(typeof providers["sda-platform-effect-graph-provider.v1"], "function");
});

test("a host authority cannot silently replace an SDA provider profile", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "sda-host-provider-authority-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const authority = path.join(root, "providers.json");
  await fs.writeFile(authority, JSON.stringify({
    registryType: "host-provider-authority.v1",
    schedulerProviders: [{
      providerProfileId: "sda-platform-effect-graph-provider.v1",
      providerModuleRoot: root,
      providerModule: "provider.mjs",
      providerExport: "create",
      factory: true
    }]
  }));
  await assert.rejects(() => resolveSchedulerProviders(SDA_KERNEL_ROOT, {}, authority), /PROVIDER_AUTHORITY_DUPLICATE/);
});
