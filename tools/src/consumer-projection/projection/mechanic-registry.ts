import fs from "node:fs";
import path from "node:path";
import type { ExecutionCell, ProviderProfileProjection, SemanticExecutionGraph } from "@sda/semantic-execution-graph-resolver";
import type { PatternRegistration } from "../../projection/model/execution-pattern.js";
import type { ConsumerProjectionTarget, JsonRecord } from "../model/consumer-workspace-facts.js";

export interface MechanicResolution {
  readonly mechanicId: string;
  readonly profileId: string;
  readonly profileModule: string;
  readonly profileExport: string;
  readonly portModule: string;
  readonly portExport: string;
  readonly factory: boolean;
  readonly effectClassification: "pure" | "effect";
  readonly invocation: string;
  readonly sourceUnit:
    | "semantic-value"
    | "declared-read"
    | "identity"
    | "event-port"
    | "contract-admission"
    | "state-projection"
    | "composition";
  readonly composition?: string;
  readonly evaluationModule?: string;
  readonly evaluationExport?: string;
  readonly implementationRef?: string;
}

const TARGET_EVENT_PORT_COMPLETIONS: Partial<Record<ConsumerProjectionTarget, readonly JsonRecord[]>> = Object.freeze({
  python: Object.freeze([
    Object.freeze({
      platformCapabilityId: "sda-authority-transformation-port.v1",
      kind: "direct",
      providerModule: "adapters/semantic_transformation_evaluator.py",
      providerExport: "evaluate",
      invocation: "transformation"
    }),
    Object.freeze({
      platformCapabilityId: "sda-external-credential-reference-binding-port.v1",
      kind: "direct",
      providerModule: "platform/governed_effect_ports.py",
      providerExport: "bind_external_credential_reference",
      invocation: "effects"
    }),
    Object.freeze({
      platformCapabilityId: "sda-governed-http-exchange-port.v1",
      kind: "direct",
      providerModule: "platform/governed_effect_ports.py",
      providerExport: "observe_governed_http_exchange",
      invocation: "effects"
    }),
    Object.freeze({
      platformCapabilityId: "sda-declarative-value-port.v1",
      kind: "composed",
      composition: "declarative-value",
      invocation: "configuration"
    })
  ])
});

function record(value: unknown, label: string): JsonRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`CAPABILITY_PROJECTION_MECHANIC_REGISTRY_INVALID_${label}`);
  }
  return value as JsonRecord;
}

function records(value: unknown, label: string): readonly JsonRecord[] {
  if (!Array.isArray(value)) throw new Error(`CAPABILITY_PROJECTION_MECHANIC_REGISTRY_INVALID_${label}`);
  return value.map((item) => record(item, label));
}

function text(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`CAPABILITY_PROJECTION_MECHANIC_REGISTRY_INVALID_${label}`);
  }
  return value;
}

function optionalText(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function hasDeclaredStatement(configuration: JsonRecord | undefined): boolean {
  if (!configuration) return false;
  const binding = configuration.binding;
  const bindingRecord = binding !== null && typeof binding === "object" && !Array.isArray(binding)
    ? binding as JsonRecord : undefined;
  const inner = bindingRecord?.configuration;
  const innerRecord = inner !== null && typeof inner === "object" && !Array.isArray(inner)
    ? inner as JsonRecord : configuration;
  return typeof innerRecord.statement === "string" && innerRecord.statement.length > 0;
}

export class MechanicRegistry {
  static load(repositoryRoot: string, target: ConsumerProjectionTarget): MechanicRegistry {
    const relativePath = `kernel/semantic-authority/consumer/${target}-mechanic-registry.authority.v1.json`;
    const absolutePath = path.join(repositoryRoot, relativePath);
    if (!fs.existsSync(absolutePath)) {
      throw new Error(`CAPABILITY_PROJECTION_MECHANIC_REGISTRY_MISSING: '${relativePath}'`);
    }
    return new MechanicRegistry(repositoryRoot, target, JSON.parse(fs.readFileSync(absolutePath, "utf8")));
  }

  readonly target: ConsumerProjectionTarget;
  readonly repositoryRoot: string;
  readonly authorityPath: string;
  readonly providerModuleRoot: string;
  readonly executionPatternRegistrations: readonly PatternRegistration[];
  private readonly moduleRoot: string;
  private readonly eventPorts: ReadonlyMap<string, JsonRecord>;
  private readonly contractAdmissions: ReadonlyMap<string, JsonRecord>;
  private readonly stateProjections: ReadonlyMap<string, JsonRecord>;
  private readonly schedulerProviders: ReadonlyMap<string, JsonRecord>;
  private readonly pureMechanics: ReadonlySet<string>;
  private readonly pureProfile: JsonRecord;
  private readonly cache = new Map<string, MechanicResolution>();
  private readonly resolutionsByProfile = new Map<string, MechanicResolution>();

  protected constructor(repositoryRoot: string, target: ConsumerProjectionTarget, registry: JsonRecord) {
    this.repositoryRoot = repositoryRoot;
    this.target = target;
    this.authorityPath = `kernel/semantic-authority/consumer/${target}-mechanic-registry.authority.v1.json`;
    this.moduleRoot = text(registry.providerModuleRoot, "PROVIDER_MODULE_ROOT");
    this.providerModuleRoot = this.moduleRoot;
    this.executionPatternRegistrations = Object.freeze(
      (Array.isArray(registry.executionPatterns) ? records(registry.executionPatterns, "EXECUTION_PATTERNS") : [])
        .map((entry) => Object.freeze({
          patternType: text(entry.patternType, "PATTERN_TYPE") as PatternRegistration["patternType"],
          providerModule: text(entry.providerModule, "PROVIDER_MODULE"),
          providerExport: text(entry.providerExport, "PROVIDER_EXPORT"),
          mode: text(entry.mode, "MODE") as PatternRegistration["mode"],
          effectClassification: text(entry.effectClassification, "EFFECT_CLASSIFICATION") as PatternRegistration["effectClassification"]
        }))
    );
    const declaredEventPorts = [...records(registry.eventPorts, "EVENT_PORTS")];
    for (const completion of TARGET_EVENT_PORT_COMPLETIONS[target] ?? []) {
      const capabilityId = text(completion.platformCapabilityId, "EVENT_PORT_ID");
      if (!declaredEventPorts.some((entry) => entry.platformCapabilityId === capabilityId)) {
        declaredEventPorts.push(completion);
      }
    }
    this.eventPorts = new Map(declaredEventPorts.map((entry) => [text(entry.platformCapabilityId, "EVENT_PORT_ID"), entry]));
    this.contractAdmissions = new Map(records(registry.contractAdmissions, "CONTRACT_ADMISSIONS").map((entry) => [text(entry.platformCapabilityId, "CONTRACT_ADMISSION_ID"), entry]));
    this.stateProjections = new Map(records(registry.stateProjections, "STATE_PROJECTIONS").map((entry) => [text(entry.platformCapabilityId, "STATE_PROJECTION_ID"), entry]));
    this.schedulerProviders = new Map(records(registry.schedulerProviders, "SCHEDULER_PROVIDERS").map((entry) => [text(entry.providerProfileId, "SCHEDULER_PROVIDER_ID"), entry]));
    const graphProfiles = records(registry.graphProviderProfiles, "GRAPH_PROVIDER_PROFILES");
    const pure = graphProfiles.find((profile) => profile.effectClassification === "pure");
    if (!pure) throw new Error(`CAPABILITY_PROJECTION_MECHANIC_REGISTRY_INVALID_PURE_PROFILE: '${target}'`);
    this.pureProfile = pure;
    const pureMechanics = new Set<string>();
    const pureAuthorityPath = path.join(repositoryRoot, text(pure.mechanicAuthorityRef, "MECHANIC_AUTHORITY_REF"));
    if (!fs.existsSync(pureAuthorityPath)) {
      throw new Error(`CAPABILITY_PROJECTION_MECHANIC_REGISTRY_MISSING: '${text(pure.mechanicAuthorityRef, "MECHANIC_AUTHORITY_REF")}'`);
    }
    const pureAuthority = record(JSON.parse(fs.readFileSync(pureAuthorityPath, "utf8")), "MECHANIC_AUTHORITY");
    for (const mechanic of records(pureAuthority.mechanics, "MECHANICS")) {
      if (mechanic.effectClassification !== "pure") continue;
      pureMechanics.add(text(mechanic.mechanicId, "MECHANIC_ID"));
    }
    this.pureMechanics = pureMechanics;
  }

  private moduleRef(moduleName: string): string {
    return `${this.moduleRoot}/${moduleName}`.replaceAll("\\", "/");
  }

  private requireModule(mechanicId: string, moduleRelative: string): string {
    if (!fs.existsSync(path.join(this.repositoryRoot, moduleRelative))) {
      throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '${mechanicId}'`);
    }
    return moduleRelative;
  }

  private schedulerModule(profileId: string, mechanicId: string): JsonRecord {
    const provider = this.schedulerProviders.get(profileId);
    if (!provider) throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '${mechanicId}'`);
    return provider;
  }

  private semanticValue(mechanicId: string): MechanicResolution {
    const scheduler = this.schedulerModule("sda-semantic-value-graph-provider.v1", mechanicId);
    const evaluationModule = this.requireModule(mechanicId, this.moduleRef(text(this.pureProfile.providerModule, "PROVIDER_MODULE")));
    return Object.freeze({
      mechanicId,
      profileId: "sda-semantic-value-graph-provider.v1",
      profileModule: this.requireModule(mechanicId, this.moduleRef(text(scheduler.providerModule, "PROVIDER_MODULE"))),
      profileExport: text(scheduler.providerExport, "PROVIDER_EXPORT"),
      portModule: "",
      portExport: "",
      factory: scheduler.factory === true,
      effectClassification: "pure" as const,
      invocation: "transformation",
      sourceUnit: "semantic-value" as const,
      evaluationModule,
      evaluationExport: text(this.pureProfile.providerExport, "PROVIDER_EXPORT")
    });
  }

  private declaredRead(mechanicId: string): MechanicResolution {
    const scheduler = this.schedulerModule("sda-declared-read-graph-provider.v1", mechanicId);
    const providerModule = this.requireModule(mechanicId, this.moduleRef(text(scheduler.providerModule, "PROVIDER_MODULE")));
    return Object.freeze({
      mechanicId,
      profileId: "sda-declared-read-graph-provider.v1",
      profileModule: providerModule,
      profileExport: text(scheduler.providerExport, "PROVIDER_EXPORT"),
      portModule: providerModule,
      portExport: text(scheduler.providerExport, "PROVIDER_EXPORT"),
      factory: scheduler.factory === true,
      effectClassification: "effect" as const,
      invocation: "configuration",
      sourceUnit: "declared-read" as const
    });
  }

  private composition(mechanicId: string, composition: string, invocation: string): MechanicResolution {
    return Object.freeze({
      mechanicId,
      profileId: mechanicId,
      profileModule: "",
      profileExport: composition,
      portModule: "",
      portExport: "",
      factory: false,
      effectClassification: "effect" as const,
      invocation,
      sourceUnit: "composition" as const,
      composition
    });
  }

  // Kernel-native composition: the scenario-invocation mechanic and the
  // invoke-binding composed ports execute inside the consumer platform, so no
  // provider module embodies them. The projected profile is the compatibility
  // profile the registry-free default projection emits
  // (`${target}:provider:${mechanicId}` / `graph-v1-compatibility-provider`),
  // which keeps a composed capability's plan identical with and without the
  // full-mechanics registry.
  private compatibility(mechanicId: string, composition: string, invocation: string): MechanicResolution {
    return Object.freeze({
      mechanicId,
      profileId: `${this.target}:provider:${mechanicId}`,
      profileModule: "",
      profileExport: "graph-v1-compatibility-provider",
      portModule: "",
      portExport: "",
      factory: false,
      effectClassification: "effect" as const,
      invocation,
      sourceUnit: "composition" as const,
      composition,
      implementationRef: "graph-v1-compatibility-provider"
    });
  }

  private directPort(mechanicId: string, entry: JsonRecord, sourceUnit: "event-port" | "state-projection" | "contract-admission"): MechanicResolution {
    const providerModule = this.requireModule(mechanicId, this.moduleRef(text(entry.providerModule, "PROVIDER_MODULE")));
    return Object.freeze({
      mechanicId,
      profileId: mechanicId,
      profileModule: providerModule,
      profileExport: text(entry.providerExport, "PROVIDER_EXPORT"),
      portModule: providerModule,
      portExport: text(entry.providerExport, "PROVIDER_EXPORT"),
      factory: entry.factory === true,
      effectClassification: "effect" as const,
      invocation: text(entry.invocation, "INVOCATION"),
      sourceUnit
    });
  }

  private effectPort(mechanicId: string, entry: JsonRecord): MechanicResolution {
    const scheduler = this.schedulerModule("sda-platform-effect-graph-provider.v1", mechanicId);
    return Object.freeze({
      mechanicId,
      profileId: "sda-platform-effect-graph-provider.v1",
      profileModule: this.requireModule(mechanicId, this.moduleRef(text(scheduler.providerModule, "PROVIDER_MODULE"))),
      profileExport: text(scheduler.providerExport, "PROVIDER_EXPORT"),
      portModule: this.requireModule(mechanicId, this.moduleRef(text(entry.providerModule, "PROVIDER_MODULE"))),
      portExport: text(entry.providerExport, "PROVIDER_EXPORT"),
      factory: entry.factory === true,
      effectClassification: "effect" as const,
      invocation: "effects",
      sourceUnit: "event-port" as const
    });
  }

  private portEntry(mechanicId: string, entry: JsonRecord, sourceUnit: "event-port" | "state-projection"): MechanicResolution {
    const kind = text(entry.kind, "KIND");
    const invocation = optionalText(entry.invocation) ?? "configuration";
    if (kind === "composed") {
      const composition = text(entry.composition, "COMPOSITION");
      if (composition === "declarative-value" || composition === "declarative-output") {
        return this.composition(mechanicId, composition, invocation);
      }
      if (composition === "invoke-binding-v1" || composition === "invoke-binding-v2") {
        return this.compatibility(mechanicId, composition, invocation);
      }
      throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '${mechanicId}'`);
    }
    if (invocation === "transformation") return this.semanticValue(mechanicId);
    if (invocation === "effects") return this.effectPort(mechanicId, entry);
    if (invocation === "configuration" || invocation === "url-context") return this.directPort(mechanicId, entry, sourceUnit);
    throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '${mechanicId}'`);
  }

  resolve(mechanicId: string, configuration?: JsonRecord): MechanicResolution {
    const declaredRead = !this.pureMechanics.has(mechanicId) && !this.eventPorts.has(mechanicId) &&
      !this.stateProjections.has(mechanicId) && !this.contractAdmissions.has(mechanicId) && hasDeclaredStatement(configuration);
    const cacheKey = `${mechanicId}\u0000${declaredRead ? "read" : "declared"}`;
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;
    let resolution: MechanicResolution;
    if (mechanicId === "identity") {
      const semanticValue = this.semanticValue(mechanicId);
      resolution = Object.freeze({ ...semanticValue, portModule: "", portExport: "", sourceUnit: "identity" as const });
    } else if (mechanicId === "invoke-scenario") {
      resolution = this.compatibility(mechanicId, "scenario-invocation", "configuration");
    } else if (this.pureMechanics.has(mechanicId)) {
      resolution = this.semanticValue(mechanicId);
    } else if (declaredRead) {
      resolution = this.declaredRead(mechanicId);
    } else if (this.eventPorts.has(mechanicId)) {
      resolution = this.portEntry(mechanicId, this.eventPorts.get(mechanicId)!, "event-port");
    } else if (this.stateProjections.has(mechanicId)) {
      resolution = this.portEntry(mechanicId, this.stateProjections.get(mechanicId)!, "state-projection");
    } else if (this.contractAdmissions.has(mechanicId)) {
      const entry = this.contractAdmissions.get(mechanicId)!;
      if (entry.kind === "composed" && entry.composition === "identity-admit") {
        resolution = this.composition(mechanicId, "identity-admit", "configuration");
      } else if (entry.kind === "direct") {
        resolution = this.directPort(mechanicId, entry, "contract-admission");
      } else {
        throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '${mechanicId}'`);
      }
    } else {
      throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '${mechanicId}'`);
    }
    this.cache.set(cacheKey, resolution);
    return resolution;
  }

  resolutionForProfile(profileId: string): MechanicResolution | undefined {
    return this.resolutionsByProfile.get(profileId);
  }

  providerProfiles(graph: SemanticExecutionGraph): readonly ProviderProfileProjection[] {
    const cellsById = new Map<string, ExecutionCell>(graph.cells.map((cell) => [cell.cellId, cell]));
    const mechanicProfiles = new Map<string, string>();
    const grouped = new Map<string, { readonly mechanicIds: Set<string>; readonly implementationRef: string }>();
    for (const slot of graph.requiredProviderSlots) {
      const cell = cellsById.get(slot.cellId);
      const resolution = this.resolve(slot.mechanicId, cell?.execution.configuration as JsonRecord | undefined);
      const existing = mechanicProfiles.get(slot.mechanicId);
      if (existing && existing !== resolution.profileId) {
        throw new Error(`PROVIDER_BINDING_DIVERGENCE: '${slot.mechanicId}'`);
      }
      mechanicProfiles.set(slot.mechanicId, resolution.profileId);
      const implementationRef = resolution.implementationRef ?? (resolution.profileModule.length > 0
        ? `${resolution.profileModule}#${resolution.profileExport}`
        : `${resolution.profileId}#${resolution.sourceUnit}`);
      const group = grouped.get(resolution.profileId);
      if (group) {
        group.mechanicIds.add(slot.mechanicId);
      } else {
        grouped.set(resolution.profileId, { mechanicIds: new Set([slot.mechanicId]), implementationRef });
      }
      this.resolutionsByProfile.set(resolution.profileId, resolution);
    }
    return Object.freeze([...grouped.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([profileId, group]) => Object.freeze({
        profileId,
        targetId: this.target,
        mechanicIds: Object.freeze([...group.mechanicIds].sort()),
        implementationRef: group.implementationRef
      })));
  }
}
