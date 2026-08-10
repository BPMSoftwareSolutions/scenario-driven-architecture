import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { platformMechanics } from "./admitted-consumer-platform.mjs";

test("projected capability invocation executes a separately bound capability", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sda-capability-invocation-"));
  try {
    const write = (name, value) => fs.writeFileSync(path.join(directory, name), JSON.stringify(value), "utf8");
    write("binding.json", {
      capability: "capability.json",
      query: "query.json",
      fixtures: "fixtures.json",
      mechanicalSterility: "sterility.json"
    });
    write("capability.json", {
      capabilityId: "invoked-proof",
      rootScenarioId: "return-proof",
      transitions: [],
      scenarios: [{
        scenarioId: "return-proof",
        input: { contract: { contractId: "proof.v1" } },
        event: { executionAuthorityId: "return-proof.v1" },
        outcome: { terminal: true, contract: { contractId: "proof.v1" } }
      }]
    });
    write("query.json", {
      expectedTelemetry: { scenarios: [{ scenarioId: "return-proof", steps: ["input-admitted", "authority-resolved", "event-executed", "outcome-admitted", "transition-evaluated"] }] },
      authorityGraph: {
        interfaceAuthority: {
          contractValidatorCapabilityId: "sda-fixture-contract-validator.v1",
          portBindings: [{ portId: "proof-value", platformCapabilityId: "sda-declarative-value-port.v1", configuration: { outcome: { proof: "invoked" } } }],
          projectionBindings: []
        },
        executionAuthorities: [{ id: "return-proof.v1", owningScenarioId: "return-proof", operations: [{ kind: "invoke-port", portId: "proof-value" }] }]
      }
    });
    write("fixtures.json", { fixtureType: "consumer-capability-fixtures.v1", fixtures: [] });
    write("sterility.json", { disposition: "PURE_PROJECTION_CONFORMS" });

    const result = await platformMechanics.invokeProjectedCapability("binding.json", { request: "proof" }, {
      baseUrl: pathToFileURL(path.join(directory, "host.mjs")),
      rootExecutionId: "host.execution.invoked-proof"
    });
    assert.equal(result.disposition, "terminated");
    assert.deepEqual(result.outcome, { proof: "invoked" });
    assert.equal(result.executions[0].rootExecutionId, "host.execution.invoked-proof");
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
