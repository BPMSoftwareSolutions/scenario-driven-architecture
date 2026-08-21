import fs from "node:fs";
import path from "node:path";
import { SystemClock } from "../../adapters/clock/system-clock.js";
import { NodeConsumerAssuranceEvidenceStore } from "../../adapters/consumer-projection/node-consumer-assurance-evidence-store.js";
import { NodeConsumerAssuranceRepository } from "../../adapters/consumer-projection/node-consumer-assurance-repository.js";
import { NodeConsumerPlatformToolchains } from "../../adapters/consumer-projection/node-consumer-platform-toolchains.js";
import { NodeConsumerRuntimeToolchain, NodeInspectableQueryExecutor } from "../../adapters/consumer-projection/node-consumer-runtime-toolchain.js";
import { NodeDomainIsolationRepository } from "../../adapters/consumer-projection/node-domain-isolation-repository.js";
import type { ConsumerPlatformObservation } from "../model/platform-mechanic-conformance.js";
import { FunctionContractAdmission, type ContractPredicate } from "../../adapters/contracts/function-contract-admission.js";
import { NodeScenarioKernelRunner } from "../../adapters/node-scenario-kernel/node-scenario-kernel-runner.js";
import { InMemoryExecutionObserver } from "../../adapters/telemetry/in-memory-execution-observer.js";
import { DeterminePlatformMechanicConformanceObligation } from "../../capabilities/consumer-assurance/determine-platform-mechanic-conformance/obligation.js";
import { DeterminePlatformMechanicConformanceProvider } from "../../capabilities/consumer-assurance/determine-platform-mechanic-conformance/provider.js";
import { isDeterminePlatformMechanicConformanceEvidence, isDeterminePlatformMechanicConformanceInput } from "../../capabilities/consumer-assurance/determine-platform-mechanic-conformance/model.js";
import { ProveMechanicalSterilityObligation } from "../../capabilities/consumer-assurance/prove-mechanical-sterility/obligation.js";
import { ProveMechanicalSterilityProvider } from "../../capabilities/consumer-assurance/prove-mechanical-sterility/provider.js";
import { isProveMechanicalSterilityEvidence, isProveMechanicalSterilityInput } from "../../capabilities/consumer-assurance/prove-mechanical-sterility/model.js";
import { ProveDomainIsolationObligation } from "../../capabilities/consumer-assurance/prove-domain-isolation/obligation.js";
import { ProveDomainIsolationProvider } from "../../capabilities/consumer-assurance/prove-domain-isolation/provider.js";
import { isProveDomainIsolationEvidence, isProveDomainIsolationInput } from "../../capabilities/consumer-assurance/prove-domain-isolation/model.js";
import { ProveCrossTargetProjectionEquivalenceObligation } from "../../capabilities/consumer-assurance/prove-cross-target-projection-equivalence/obligation.js";
import { ProveCrossTargetProjectionEquivalenceProvider } from "../../capabilities/consumer-assurance/prove-cross-target-projection-equivalence/provider.js";
import { isProveCrossTargetProjectionEquivalenceEvidence, isProveCrossTargetProjectionEquivalenceInput } from "../../capabilities/consumer-assurance/prove-cross-target-projection-equivalence/model.js";
import { ProveQueryClosureObligation } from "../../capabilities/consumer-assurance/prove-query-closure/obligation.js";
import { ProveQueryClosureProvider } from "../../capabilities/consumer-assurance/prove-query-closure/provider.js";
import { isProveQueryClosureEvidence, isProveQueryClosureInput } from "../../capabilities/consumer-assurance/prove-query-closure/model.js";
import { ProveExperienceClosureObligation } from "../../capabilities/consumer-assurance/prove-experience-closure/obligation.js";
import { ProveExperienceClosureProvider } from "../../capabilities/consumer-assurance/prove-experience-closure/provider.js";
import { isProveExperienceClosureEvidence, isProveExperienceClosureInput } from "../../capabilities/consumer-assurance/prove-experience-closure/model.js";
import { ProveCrossApplyUiParityObligation } from "../../capabilities/consumer-assurance/prove-cross-apply-ui-parity/obligation.js";
import { ProveCrossApplyUiParityProvider } from "../../capabilities/consumer-assurance/prove-cross-apply-ui-parity/provider.js";
import {
  isProveCrossApplyUiParityEvidence, isProveCrossApplyUiParityInput,
  type ProveCrossApplyUiParityEvidence, type ProveCrossApplyUiParityInput
} from "../../capabilities/consumer-assurance/prove-cross-apply-ui-parity/model.js";
import type { ConsumerCompilationResult } from "./consumer-capability-compiler.js";
import type { QueryObservationFact } from "../proof/query-closure-observer.js";
import type { ConsumerTargetExecutionFact } from "../proof/projection-equivalence-observer.js";
import type { ConsumerAssertion } from "../proof/assertion-evaluator.js";
import type { ConsumerProjectionTarget, JsonRecord, PlatformCapabilityCatalog } from "../model/consumer-workspace-facts.js";
import { ToolCapabilityHost } from "../../host/tool-capability-host.js";
import { loadBoundProvider } from "../../host/load-provider.js";
import type { ScenarioClosure, ScenarioV2 } from "../../model/semantic-model.js";
import type { ObligationEvaluator, ResponsibilityProvider } from "../../ports/capability-ports.js";

export interface AttributedAssurance<T> {
  readonly capabilityId: "consumer-assurance";
  readonly scenarioId: string;
  readonly obligationId: string;
  readonly conditionIds: readonly string[];
  readonly evidenceContractId: string;
  readonly providerId: string;
  readonly closure: ScenarioClosure<T>;
  readonly destination?: string;
}

function planJson(compilation: ConsumerCompilationResult, relativePath: string): JsonRecord {
  const file = compilation.plan.files.find((candidate) => candidate.relativePath === relativePath);
  if (!file) throw new Error(`Consumer projection plan has no '${relativePath}'.`);
  return JSON.parse(file.content) as JsonRecord;
}

function fixtures(compilation: ConsumerCompilationResult): readonly JsonRecord[] {
  const authority = planJson(compilation, "fixtures/fixtures.json");
  return Array.isArray(authority.fixtures) ? authority.fixtures as readonly JsonRecord[] : [];
}

function interfaceId(compilation: ConsumerCompilationResult): string {
  const graph = compilation.query.authorityGraph as JsonRecord;
  const authority = graph.interfaceAuthority as JsonRecord;
  const interfaces = Array.isArray(authority.interfaces) ? authority.interfaces as readonly JsonRecord[] : [];
  const found = interfaces.find((candidate) => candidate.kind === "cli");
  if (!found || typeof found.interfaceId !== "string") throw new Error("Consumer assurance requires a projected CLI interface.");
  return found.interfaceId;
}

export class ConsumerAssuranceService {
  private readonly evidenceStore: NodeConsumerAssuranceEvidenceStore;
  constructor(private readonly repositoryRoot: string) {
    this.evidenceStore = new NodeConsumerAssuranceEvidenceStore(repositoryRoot);
  }

  async determinePlatformMechanicConformance(
    suppliedObservations?: Readonly<Record<string, ConsumerPlatformObservation>>
  ): Promise<AttributedAssurance<unknown>> {
    const catalog = JSON.parse(fs.readFileSync(path.join(
      this.repositoryRoot, "kernel", "semantic-authority", "consumer", "sda-platform-capabilities.semantic-authority.json"
    ), "utf8")) as PlatformCapabilityCatalog;
    const observations = suppliedObservations ?? new NodeConsumerPlatformToolchains(this.repositoryRoot).observe(catalog);
    this.evidenceStore.writeRepository("artifacts/conformance/consumer-platform-observations.json", {
      observedAt: new SystemClock().now(), results: observations
    });
    const facts = new NodeConsumerAssuranceRepository(this.repositoryRoot).loadMechanicConformanceFacts(observations);
    const result = await this.execute(
      "determine-platform-mechanic-conformance", facts,
      new DeterminePlatformMechanicConformanceProvider(), new DeterminePlatformMechanicConformanceObligation(),
      [["determine-platform-mechanic-conformance-input.v1", isDeterminePlatformMechanicConformanceInput],
        ["platform-mechanic-conformance-evidence.v1", isDeterminePlatformMechanicConformanceEvidence]],
      "typescript-platform-mechanic-conformance-provider.v1"
    );
    const destination = result.closure.evidence
      ? this.evidenceStore.writeRepository("artifacts/conformance/consumer-platform-mechanic-resolutions.json", result.closure.evidence)
      : undefined;
    return destination ? { ...result, destination } : result;
  }

  async proveMechanicalSterility(compilation: ConsumerCompilationResult): Promise<AttributedAssurance<unknown>> {
    return this.execute(
      "prove-mechanical-sterility", { plan: compilation.plan },
      new ProveMechanicalSterilityProvider(), new ProveMechanicalSterilityObligation(),
      [["prove-mechanical-sterility-input.v1", isProveMechanicalSterilityInput], ["mechanical-sterility-evidence.v1", isProveMechanicalSterilityEvidence]],
      "typescript-mechanical-sterility-provider.v1"
    );
  }

  async proveDomainIsolation(): Promise<AttributedAssurance<unknown>> {
    return this.execute(
      "prove-domain-isolation", { sources: new NodeDomainIsolationRepository(this.repositoryRoot, new SystemClock()).load() },
      new ProveDomainIsolationProvider(), new ProveDomainIsolationObligation(),
      [["prove-domain-isolation-input.v1", isProveDomainIsolationInput], ["domain-isolation-evidence.v1", isProveDomainIsolationEvidence]],
      "typescript-domain-isolation-provider.v1"
    );
  }

  async proveCrossTargetEquivalence(
    workspaceRoot: string,
    compilation: ConsumerCompilationResult,
    targets: readonly ConsumerProjectionTarget[]
  ): Promise<AttributedAssurance<unknown>> {
    if (targets.length < 2) throw new Error("Equivalence observation requires at least two projection targets.");
    const runtime = new NodeConsumerRuntimeToolchain(this.repositoryRoot);
    for (const target of targets) {
      if (!runtime.available(target)) throw new Error(`Consumer runtime '${target}' is NOT_OBSERVABLE.`);
      runtime.prepare(target, workspaceRoot);
    }
    const id = interfaceId(compilation);
    const executionFacts: ConsumerTargetExecutionFact[] = [];
    for (const fixture of fixtures(compilation)) {
      for (const target of targets) {
        const query = compilation.queries[target];
        if (!query) throw new Error(`Consumer compilation has no '${target}' query.`);
        const resolution = query.mechanicResolution as JsonRecord;
        const origin = query.executableOrigin as JsonRecord;
        executionFacts.push({
          fixtureId: String(fixture.fixtureId), target,
          result: runtime.executeFixture(target, workspaceRoot, id, String(fixture.fixtureId)),
          mechanicResolution: String(resolution.disposition), executableOrigin: String(origin.disposition)
        });
      }
    }
    const result = await this.execute(
      "prove-cross-target-projection-equivalence",
      { workspaceId: path.basename(path.resolve(workspaceRoot)), capabilityId: String(compilation.capability.capabilityId), targets, executions: executionFacts },
      new ProveCrossTargetProjectionEquivalenceProvider(), new ProveCrossTargetProjectionEquivalenceObligation(),
      [["prove-cross-target-projection-equivalence-input.v1", isProveCrossTargetProjectionEquivalenceInput],
        ["cross-target-projection-equivalence-evidence.v1", isProveCrossTargetProjectionEquivalenceEvidence]],
      "typescript-cross-target-equivalence-provider.v1"
    );
    const destination = result.closure.evidence
      ? this.evidenceStore.write(workspaceRoot, "projected/equivalence/projection-equivalence.json", result.closure.evidence)
      : undefined;
    return destination ? { ...result, destination } : result;
  }

  async proveQueryClosure(
    workspaceRoot: string,
    compilation: ConsumerCompilationResult,
    catalogReference: string
  ): Promise<AttributedAssurance<unknown>> {
    const catalog = JSON.parse(fs.readFileSync(path.resolve(workspaceRoot, catalogReference), "utf8")) as JsonRecord;
    const runtime = new NodeConsumerRuntimeToolchain(this.repositoryRoot);
    const queryExecutor = new NodeInspectableQueryExecutor(this.repositoryRoot);
    const id = interfaceId(compilation);
    const observations: QueryObservationFact[] = [];
    for (const fixture of fixtures(compilation)) {
      const expected = fixture.expected as JsonRecord;
      const expectations = Array.isArray(expected.queryAssertions) ? expected.queryAssertions as readonly JsonRecord[] : [];
      if (expectations.length === 0) continue;
      const execution = runtime.execute("node", workspaceRoot, id, fixture.input);
      for (const expectation of expectations) {
        observations.push({
          queryId: String(expectation.queryId),
          fixtureId: String(fixture.fixtureId),
          params: expectation.params as JsonRecord,
          result: await queryExecutor.execute(catalog, execution.outcome, String(expectation.queryId), expectation.params as JsonRecord),
          assertions: expectation.resultAssertions as readonly ConsumerAssertion[]
        });
      }
    }
    const result = await this.execute(
      "prove-query-closure", { catalog, observations }, new ProveQueryClosureProvider(), new ProveQueryClosureObligation(),
      [["prove-query-closure-input.v1", isProveQueryClosureInput], ["query-closure-evidence.v1", isProveQueryClosureEvidence]],
      "typescript-query-closure-provider.v1"
    );
    const destination = result.closure.evidence
      ? this.evidenceStore.write(workspaceRoot, "projected/query/query-catalog-conformance.json", result.closure.evidence)
      : undefined;
    return destination ? { ...result, destination } : result;
  }

  async proveExperienceClosure(
    workspaceRoot: string,
    compilation: ConsumerCompilationResult
  ): Promise<AttributedAssurance<unknown>> {
    const runtime = new NodeConsumerRuntimeToolchain(this.repositoryRoot);
    const id = interfaceId(compilation);
    const fixtureValues = fixtures(compilation);
    const results = Object.fromEntries(fixtureValues.map((fixture) => [
      String(fixture.fixtureId), runtime.execute("node", workspaceRoot, id, fixture.input)
    ]));
    const result = await this.execute(
      "prove-experience-closure", { capability: compilation.capability, fixtures: fixtureValues, results },
      new ProveExperienceClosureProvider(), new ProveExperienceClosureObligation(),
      [["prove-experience-closure-input.v1", isProveExperienceClosureInput], ["experience-closure-evidence.v1", isProveExperienceClosureEvidence]],
      "typescript-experience-closure-provider.v1"
    );
    const destination = result.closure.evidence
      ? this.evidenceStore.write(workspaceRoot, "projected/experience/experience-closure.json", result.closure.evidence)
      : undefined;
    return destination ? { ...result, destination } : result;
  }

  async proveCrossApplyUiParity(
    workspaceRoot: string,
    input: ProveCrossApplyUiParityInput
  ): Promise<AttributedAssurance<ProveCrossApplyUiParityEvidence>> {
    const result = await this.execute(
      "prove-cross-apply-ui-parity", input,
      new ProveCrossApplyUiParityProvider(), new ProveCrossApplyUiParityObligation(),
      [["prove-cross-apply-ui-parity-input.v1", isProveCrossApplyUiParityInput],
        ["consumer-ui-parity-evidence.v1", isProveCrossApplyUiParityEvidence]],
      "typescript-cross-apply-ui-parity-provider.v1"
    );
    const destination = result.closure.evidence
      ? this.evidenceStore.write(workspaceRoot, "projected/ui-parity/ui-parity-evidence.json", result.closure.evidence)
      : undefined;
    return destination ? { ...result, destination } : result;
  }

  private async execute<TInput, TEvidence>(
    scenarioId: string,
    input: TInput,
    provider: ResponsibilityProvider<TInput, TEvidence>,
    obligation: ObligationEvaluator<TEvidence>,
    predicates: readonly (readonly [string, ContractPredicate])[],
    providerId: string
  ): Promise<AttributedAssurance<TEvidence>> {
    const scenario = this.scenario(scenarioId);
    const boundProvider = await loadBoundProvider(
      this.repositoryRoot, "consumer-assurance", provider
    );
    const closure = await new ToolCapabilityHost(
      new NodeScenarioKernelRunner(this.repositoryRoot),
      new FunctionContractAdmission(new Map(predicates)),
      new InMemoryExecutionObserver()
    ).executeScenario({ scenario, input, provider: boundProvider, obligation, executionId: `consumer-assurance-${scenarioId}` });
    return Object.freeze({
      capabilityId: "consumer-assurance",
      scenarioId,
      obligationId: scenario.outcome.obligation.obligationId,
      conditionIds: scenario.outcome.obligation.observableConditions.map((condition) => condition.conditionId),
      evidenceContractId: scenario.outcome.evidence.contract.contractId,
      providerId,
      closure
    });
  }

  private scenario(scenarioId: string): ScenarioV2 {
    const capability = JSON.parse(fs.readFileSync(path.join(
      this.repositoryRoot, "capabilities", "sda-tooling", "consumer-assurance", "capability.json"
    ), "utf8")) as { readonly scenarios: readonly ScenarioV2[] };
    const found = capability.scenarios.find((candidate) => candidate.scenarioId === scenarioId);
    if (!found) throw new Error(`Consumer assurance authority does not declare '${scenarioId}'.`);
    return found;
  }
}
