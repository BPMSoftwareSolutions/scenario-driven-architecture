import fs from "node:fs";
import path from "node:path";
import { AjvSchemaAdmission } from "../../adapters/contracts/ajv-schema-admission.cjs";
import {
  FunctionContractAdmission,
  type ContractPredicate
} from "../../adapters/contracts/function-contract-admission.js";
import { loadApiOperationGraphFixture } from "../../adapters/api-interface-projection/node-api-interface-authority-loader.js";
import { NodeScenarioKernelRunner } from "../../adapters/node-scenario-kernel/node-scenario-kernel-runner.js";
import { InMemoryExecutionObserver } from "../../adapters/telemetry/in-memory-execution-observer.js";
import {
  isApiOperationGraphEvidence,
  isDeriveApiOperationGraphInput,
  type ApiOperationGraph,
  type DeriveApiOperationGraphInput
} from "../../capabilities/api-interface-projection/derive-api-operation-graph/model.js";
import { DeriveApiOperationGraphObligation } from "../../capabilities/api-interface-projection/derive-api-operation-graph/obligation.js";
import { DeriveApiOperationGraphProvider } from "../../capabilities/api-interface-projection/derive-api-operation-graph/provider.js";
import { ToolCapabilityHost } from "../../host/tool-capability-host.js";
import type { ScenarioClosure, ScenarioV2 } from "../../model/semantic-model.js";

export interface ApiOperationGraphRun {
  readonly closure: ScenarioClosure<ApiOperationGraph>;
  readonly observations: readonly unknown[];
}

function loadScenario(repositoryRoot: string): ScenarioV2 {
  const capability = JSON.parse(fs.readFileSync(path.join(
    repositoryRoot,
    "capabilities",
    "sda-tooling",
    "api-interface-projection",
    "capability.json"
  ), "utf8")) as { readonly scenarios?: readonly ScenarioV2[] };
  const scenario = capability.scenarios?.find((candidate) => candidate.scenarioId === "derive-api-operation-graph");
  if (!scenario) throw new Error("Tooling capability authority does not declare derive-api-operation-graph.");
  return scenario;
}

export async function runApiOperationGraph(options: {
  readonly repositoryRoot: string;
  readonly input: DeriveApiOperationGraphInput;
  readonly executionId?: string;
}): Promise<ApiOperationGraphRun> {
  const schemaAdmission = new AjvSchemaAdmission(path.join(
    options.repositoryRoot,
    "capabilities",
    "sda-tooling",
    "api-interface-projection",
    "contracts"
  ));
  const unresolved = schemaAdmission.unresolvedSchemaFiles();
  if (unresolved.length > 0) throw new Error(`API interface schemas did not compile: ${unresolved.join(", ")}.`);
  const inputAdmission = schemaAdmission.validate(options.input, "derive-api-operation-graph-input.schema.json");
  if (!inputAdmission.valid) {
    throw new Error(`API operation graph input admission failed: ${inputAdmission.errors
      .map((error) => `${error.instancePath} ${error.message}`).join("; ")}`);
  }
  const kernelAdmission = new AjvSchemaAdmission(path.join(options.repositoryRoot, "kernel", "schemas"));
  for (const capability of options.input.capabilities) {
    const schemaFilename = capability.capabilityType === "scenario-driven-capability.v3"
      ? "capability.v3.schema.json"
      : "capability.v2.schema.json";
    const capabilityAdmission = kernelAdmission.validate(capability, schemaFilename);
    if (!capabilityAdmission.valid) {
      throw new Error(`API source capability '${capability.capabilityId}' admission failed: ${capabilityAdmission.errors
        .map((error) => `${error.instancePath} ${error.message}`).join("; ")}`);
    }
  }
  const contracts = new FunctionContractAdmission(new Map<string, ContractPredicate>([
    ["derive-api-operation-graph-input.v1", isDeriveApiOperationGraphInput],
    ["api-operation-graph-evidence.v1", isApiOperationGraphEvidence]
  ]));
  const observer = new InMemoryExecutionObserver();
  const host = new ToolCapabilityHost(
    new NodeScenarioKernelRunner(options.repositoryRoot),
    contracts,
    observer
  );
  const closure = await host.executeScenario({
    scenario: loadScenario(options.repositoryRoot),
    input: options.input,
    provider: new DeriveApiOperationGraphProvider(),
    obligation: new DeriveApiOperationGraphObligation(),
    executionId: options.executionId ?? "derive-sda-api-operation-graph"
  });
  return { closure, observations: observer.observations };
}

export async function runConfiguredApiOperationGraph(options: {
  readonly repositoryRoot: string;
  readonly fixtureRef?: string;
  readonly executionId?: string;
}): Promise<ApiOperationGraphRun> {
  return runApiOperationGraph({
    repositoryRoot: options.repositoryRoot,
    input: loadApiOperationGraphFixture({
      repositoryRoot: options.repositoryRoot,
      fixtureRef: options.fixtureRef ?? "interfaces/sda-api/projection-fixture.json"
    }),
    ...(options.executionId ? { executionId: options.executionId } : {})
  });
}
