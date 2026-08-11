import fs from "node:fs";
import path from "node:path";
import type {
  ApiContractDocument,
  ApiInterfaceAuthority,
  ApiSourceCapability,
  DeriveApiOperationGraphInput
} from "../../capabilities/api-interface-projection/derive-api-operation-graph/model.js";
import type { OpenApiProjectionProfile } from "../../capabilities/api-interface-projection/project-openapi-description/model.js";
import type { NodeApiReferenceHostProfile } from "../../enterprise/interfaces/http/model.js";
import type { NodeRealizationApiReferenceHostProfile } from "../../enterprise/interfaces/http/realization-api-model.js";

interface ApiContractCatalog {
  readonly catalogType: "sda-api-contract-catalog.v1";
  readonly contracts: readonly {
    readonly contractId: string;
    readonly schemaRef: string;
    readonly schemaDigest: string;
  }[];
}

interface ApiOperationGraphProjectionFixture {
  readonly fixtureType: "sda-api-operation-graph-projection-fixture.v1";
  readonly interfaceAuthorityRefs: readonly string[];
  readonly capabilityRefs: readonly string[];
  readonly contractCatalogRef: string;
}

interface OpenApiProjectionFixture {
  readonly fixtureType: "sda-openapi-projection-fixture.v1";
  readonly operationGraphFixtureRef: string;
  readonly profileRef: string;
}

export interface ConfiguredOpenApiProjection {
  readonly operationGraphInput: DeriveApiOperationGraphInput;
  readonly profile: OpenApiProjectionProfile;
}

function safeRegularFile(repositoryRoot: string, relativeRef: string): string {
  if (path.isAbsolute(relativeRef) || relativeRef.includes("\\")) {
    throw new Error(`API authority reference '${relativeRef}' is not a portable repository-relative path.`);
  }
  const segments = relativeRef.split("/");
  if (segments.some((segment) => segment.length === 0 || segment === "." || segment === "..")) {
    throw new Error(`API authority reference '${relativeRef}' escapes the repository root.`);
  }
  const resolved = path.resolve(repositoryRoot, ...segments);
  const relative = path.relative(repositoryRoot, resolved);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`API authority reference '${relativeRef}' escapes the repository root.`);
  }
  const status = fs.lstatSync(resolved);
  if (status.isSymbolicLink() || !status.isFile()) {
    throw new Error(`API authority reference '${relativeRef}' is not a regular file.`);
  }
  const realFile = fs.realpathSync(resolved);
  const realRelative = path.relative(repositoryRoot, realFile);
  if (realRelative === ".." || realRelative.startsWith(`..${path.sep}`) || path.isAbsolute(realRelative)) {
    throw new Error(`API authority reference '${relativeRef}' resolves outside the repository root.`);
  }
  return realFile;
}

function readJson(repositoryRoot: string, relativeRef: string): unknown {
  const file = safeRegularFile(repositoryRoot, relativeRef);
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`API authority JSON '${relativeRef}' could not be parsed: ${message}`);
  }
}

function freezeDeep<TValue>(value: TValue): TValue {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const member of Object.values(value as Record<string, unknown>)) freezeDeep(member);
  return Object.freeze(value);
}

export function loadApiOperationGraphFixture(options: {
  readonly repositoryRoot: string;
  readonly fixtureRef: string;
}): DeriveApiOperationGraphInput {
  const repositoryRoot = fs.realpathSync(options.repositoryRoot);
  const fixture = readJson(repositoryRoot, options.fixtureRef) as ApiOperationGraphProjectionFixture;
  if (fixture.fixtureType !== "sda-api-operation-graph-projection-fixture.v1" ||
      !Array.isArray(fixture.interfaceAuthorityRefs) || fixture.interfaceAuthorityRefs.length === 0 ||
      !Array.isArray(fixture.capabilityRefs) || fixture.capabilityRefs.length === 0 ||
      typeof fixture.contractCatalogRef !== "string") {
    throw new Error("API operation graph fixture is incomplete.");
  }
  const catalog = readJson(repositoryRoot, fixture.contractCatalogRef) as ApiContractCatalog;
  if (catalog.catalogType !== "sda-api-contract-catalog.v1" ||
      !Array.isArray(catalog.contracts) || catalog.contracts.length === 0) {
    throw new Error("API contract catalog is incomplete.");
  }
  const contracts: ApiContractDocument[] = catalog.contracts.map((entry) => {
    const schema = readJson(repositoryRoot, entry.schemaRef) as Readonly<Record<string, unknown>>;
    if (!schema || typeof schema !== "object" || typeof schema["$id"] !== "string") {
      throw new Error(`API contract '${entry.contractId}' has no schema identity.`);
    }
    return {
      contractId: entry.contractId,
      schemaRef: entry.schemaRef,
      schemaId: schema["$id"],
      schemaDigest: entry.schemaDigest,
      schema
    };
  });
  return freezeDeep({
    inputType: "sda-api-operation-graph-derivation-input.v1",
    interfaceAuthorities: fixture.interfaceAuthorityRefs.map((reference) =>
      readJson(repositoryRoot, reference) as ApiInterfaceAuthority),
    capabilities: fixture.capabilityRefs.map((reference) =>
      readJson(repositoryRoot, reference) as ApiSourceCapability),
    contracts
  });
}

export function loadOpenApiProjectionFixture(options: {
  readonly repositoryRoot: string;
  readonly fixtureRef: string;
}): ConfiguredOpenApiProjection {
  const repositoryRoot = fs.realpathSync(options.repositoryRoot);
  const fixture = readJson(repositoryRoot, options.fixtureRef) as OpenApiProjectionFixture;
  if (fixture.fixtureType !== "sda-openapi-projection-fixture.v1" ||
      typeof fixture.operationGraphFixtureRef !== "string" ||
      typeof fixture.profileRef !== "string") {
    throw new Error("OpenAPI projection fixture is incomplete.");
  }
  return freezeDeep({
    operationGraphInput: loadApiOperationGraphFixture({
      repositoryRoot,
      fixtureRef: fixture.operationGraphFixtureRef
    }),
    profile: readJson(repositoryRoot, fixture.profileRef) as OpenApiProjectionProfile
  });
}

export function loadNodeApiReferenceHostProfile(options: {
  readonly repositoryRoot: string;
  readonly profileRef?: string;
}): NodeApiReferenceHostProfile {
  const repositoryRoot = fs.realpathSync(options.repositoryRoot);
  return freezeDeep(readJson(
    repositoryRoot,
    options.profileRef ?? "interfaces/sda-api/execution-host-profile.json"
  ) as NodeApiReferenceHostProfile);
}

export function loadNodeRealizationApiReferenceHostProfile(options: {
  readonly repositoryRoot: string;
  readonly profileRef?: string;
}): NodeRealizationApiReferenceHostProfile {
  const repositoryRoot = fs.realpathSync(options.repositoryRoot);
  return freezeDeep(readJson(
    repositoryRoot,
    options.profileRef ?? "interfaces/sda-api/realization-host-profile.json"
  ) as NodeRealizationApiReferenceHostProfile);
}
