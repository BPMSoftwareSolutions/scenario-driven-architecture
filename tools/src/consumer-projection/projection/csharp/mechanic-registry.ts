import fs from "node:fs";
import path from "node:path";
import { MechanicRegistry, type MechanicResolution } from "../mechanic-registry.js";
import type { JsonRecord } from "../../model/consumer-workspace-facts.js";

const RUNTIME_ROOT = "languages/csharp/src/ScenarioKernel.Adapters";

const SEMANTIC_VALUE_PROVIDER = Object.freeze({
  profileModule: `${RUNTIME_ROOT}/Graph/SemanticExecutionGraphMechanicProvider.cs`,
  profileExport: "CreateMechanicProvider"
});

const EFFECT_PROVIDER = Object.freeze({
  profileModule: `${RUNTIME_ROOT}/Graph/SemanticExecutionGraphEffectProvider.cs`,
  profileExport: "CreatePlatformEffectProvider",
  portModule: `${RUNTIME_ROOT}/Graph/GovernedEffectPorts.cs`,
  portExport: "DispatchAsync"
});

function transformationPort(mechanicId: string): MechanicResolution {
  return Object.freeze({
    mechanicId,
    profileId: "sda-semantic-value-graph-provider.v1",
    profileModule: SEMANTIC_VALUE_PROVIDER.profileModule,
    profileExport: SEMANTIC_VALUE_PROVIDER.profileExport,
    portModule: `${RUNTIME_ROOT}/Consumer/SemanticTransformationEngine.cs`,
    portExport: "SemanticTransformationEngine",
    factory: true,
    effectClassification: "pure" as const,
    invocation: "transformation",
    sourceUnit: "semantic-value" as const,
    evaluationModule: `${RUNTIME_ROOT}/Consumer/SemanticTransformationEngine.cs`,
    evaluationExport: "SemanticTransformationEngine"
  });
}

function effectPort(mechanicId: string): MechanicResolution {
  return Object.freeze({
    mechanicId,
    profileId: "sda-platform-effect-graph-provider.v1",
    profileModule: EFFECT_PROVIDER.profileModule,
    profileExport: EFFECT_PROVIDER.profileExport,
    portModule: EFFECT_PROVIDER.portModule,
    portExport: EFFECT_PROVIDER.portExport,
    factory: true,
    effectClassification: "effect" as const,
    invocation: "effects",
    sourceUnit: "event-port" as const
  });
}

const PLATFORM_PORTS: Readonly<Record<string, () => MechanicResolution>> = Object.freeze({
  "sda-authority-transformation-port.v1": () => transformationPort("sda-authority-transformation-port.v1"),
  "sda-external-credential-reference-binding-port.v1": () => effectPort("sda-external-credential-reference-binding-port.v1"),
  "sda-governed-http-exchange-port.v1": () => effectPort("sda-governed-http-exchange-port.v1")
});

function text(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`CAPABILITY_PROJECTION_MECHANIC_REGISTRY_INVALID_${label}`);
  }
  return value;
}

function record(value: unknown, label: string): JsonRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`CAPABILITY_PROJECTION_MECHANIC_REGISTRY_INVALID_${label}`);
  }
  return value as JsonRecord;
}

export const CSHARP_TRANSFORMATION_PORT = "sda-authority-transformation-port.v1";
export const CSHARP_CREDENTIAL_PORT = "sda-external-credential-reference-binding-port.v1";
export const CSHARP_HTTP_EXCHANGE_PORT = "sda-governed-http-exchange-port.v1";

export class CsharpMechanicRegistry extends MechanicRegistry {
  static load(repositoryRoot: string): CsharpMechanicRegistry {
    const relativePath = "kernel/semantic-authority/consumer/csharp-mechanic-registry.authority.v1.json";
    const authorityPath = path.join(repositoryRoot, relativePath);
    if (!fs.existsSync(authorityPath)) {
      throw new Error(`CAPABILITY_PROJECTION_MECHANIC_REGISTRY_MISSING: '${relativePath}'`);
    }
    const authority = record(JSON.parse(fs.readFileSync(authorityPath, "utf8")), "MECHANIC_REGISTRY");
    for (const supplemental of [SEMANTIC_VALUE_PROVIDER.profileModule, EFFECT_PROVIDER.profileModule, EFFECT_PROVIDER.portModule]) {
      if (!fs.existsSync(path.join(repositoryRoot, supplemental))) {
        throw new Error(`CAPABILITY_PROJECTION_MECHANIC_REGISTRY_MISSING: '${supplemental}'`);
      }
    }
    const declaredRoot = text(authority.providerModuleRoot, "PROVIDER_MODULE_ROOT");
    if (declaredRoot !== RUNTIME_ROOT) {
      throw new Error(`CAPABILITY_PROJECTION_MECHANIC_REGISTRY_INVALID_PROVIDER_MODULE_ROOT: '${declaredRoot}'`);
    }
    return new CsharpMechanicRegistry(repositoryRoot, authority);
  }

  private constructor(repositoryRoot: string, authority: JsonRecord) {
    super(repositoryRoot, "csharp", authority);
  }

  override resolve(mechanicId: string, configuration?: JsonRecord): MechanicResolution {
    const supplemental = PLATFORM_PORTS[mechanicId];
    if (supplemental) return supplemental();
    return super.resolve(mechanicId, configuration);
  }
}
