# SDA as an API and polyglot SDK projection

**Status:** Research recommendation for team review  
**Date:** 2026-08-11  
**Repository snapshot:** `ca989aa3b553154ec06728b9f6d1c8cdda066555`  
**Scope:** A public SDA execution API, its contract-to-SDK projection into C#, TypeScript/Node, Python, Java, and Go, and the path to a separately exposed SDA control-plane API.

## Decision in one page

SDA can become an API without moving semantic authority into HTTP or duplicating the kernel in five web frameworks.

The recommended design is:

1. Keep capability, scenario, responsibility, contract, obligation, experience, provider, and observation authority canonical and transport-neutral.
2. Add a versioned **SDA interface authority** that binds API operations to scenarios and contracts.
3. Compile that authority into a target-neutral **API operation graph**.
4. Project the operation graph to a pinned OpenAPI 3.1.2 description.
5. Generate client SDKs for C#, TypeScript, Python, Java, and Go from the projected description.
6. Put authentication, transport, serialization, and retry plumbing in small admitted, language-specific SDK runtime packages. Generated operation/model code depends on those runtimes; it does not redefine SDA behavior.
7. Implement one reference HTTP host first. The host translates authenticated wire requests into the existing canonical `ExecutionRequest` and delegates to `DurableExecutionOrchestrator`.
8. Prove the description, host, and every SDK independently with named conformance gates and a shared wire corpus.

Do **not** begin by generating five independent servers. Five servers create five security, lifecycle, persistence, and operational implementations. They are a materially larger product than five generated clients, and they create the exact semantic-drift risk SDA is designed to prevent.

The first API should be the asynchronous execution API. A control-plane API for bundle validation, compilation, projection, conformance, promotion, and revocation should be a second surface with separate authorization and availability characteristics.

## What “turn SDA into an API” can mean

There are three distinct API products. Treating them as one contract would produce an unstable and overprivileged surface.

| Product | Consumer | Purpose | Recommended first release |
| --- | --- | --- | --- |
| Execution-plane API | Applications and services | Submit work, inspect execution state, read admitted outcome/evidence, request cancellation | Yes |
| Capability-specific APIs | Business consumers | Call friendly, typed operations projected from one capability's interface authority | After the generic execution API |
| Control-plane API | Maintainers, CI, release automation | Validate authority, compile/sign bundles, run conformance, project artifacts, promote/revoke releases | Separately, after the execution API contract stabilizes |

“Project the API in multiple languages” should initially mean **project client SDKs and their DTOs**, not independently project the entire server, durable store, identity stack, and operator surface into every language.

## Current repository assessment

### What already exists

The repository is not starting from zero.

- The kernel contains 72 JSON Schema 2020-12 documents, including the canonical [execution request](../kernel/schemas/execution-request.schema.json), [capability](../kernel/schemas/capability.v2.schema.json), [scenario](../kernel/schemas/scenario.v2.schema.json), and [interface binding](../kernel/schemas/interface-binding.schema.json) contracts.
- The eight executable tooling capabilities in the [tooling catalog](../capabilities/sda-tooling/catalog.json) are supported by 80 capability-level contract schemas.
- The [ToolCapabilityHost](../tools/src/host/tool-capability-host.ts) is already a typed in-process application boundary for executing governed tooling scenarios.
- The structural projection pipeline already has a target-neutral type graph and renderers for C#, Node/TypeScript, Python, Java, and Go.
- The execution-vector projection pipeline already renders and tests the kernel circuit in all five languages.
- The enterprise layer already contains:
  - deterministic, content-addressed, signable [capability bundles](../tools/src/enterprise/control-plane/capability-bundle.ts);
  - separately named [release gates](../tools/src/enterprise/control-plane/release-admission.ts);
  - an [execution request, record, and orchestration-event model](../tools/src/enterprise/data-plane/model.ts);
  - ports for bundle resolution, invocation policy, execution persistence, and provider resolution in [data-plane ports](../tools/src/enterprise/data-plane/ports.ts); and
  - a [durable execution orchestrator](../tools/src/enterprise/data-plane/durable-execution-orchestrator.ts) that implements bundle/scenario pinning, policy decisions, idempotency, leasing/fencing, attempts, retries, quarantine, provider/evaluator resolution, and execution lineage.
- The UI parity tooling contains a small [HTTP server](../tools/src/ui-parity/application/ui-parity-server.ts) and native clients already call `/__sda/api/fixture`, `/execute`, `/query`, and `/evidence` routes. This proves an HTTP adapter can drive projected clients, but that server is test/UI infrastructure rather than a public production contract.

The isolated enterprise-runtime and structural/execution projection suites passed 21 of 21 tests on this snapshot.

### What is missing

The missing layer is specifically the public interface projection and its product envelope.

1. **No public operation authority.** `interface-binding.schema.json` binds an interface ID and kind to scenario IDs, but it does not define operation ID, HTTP method, path, interaction pattern, request/response mapping, status codes, authorization scopes, idempotency behavior, pagination, or problem types.
2. **No API intermediate representation.** The existing canonical type graph models document shapes. It does not model API operations, parameters, headers, security, responses, or callbacks.
3. **No generated OpenAPI description.** The architecture documents recommend OpenAPI, but no OpenAPI projector or checked conformance artifact exists.
4. **No production HTTP host.** The UI parity server has no public authentication/authorization model, request-size limits, durable backing services, standardized problems, compatibility contract, or production deployment profile.
5. **No SDK projection/publication pipeline.** There are no generated API clients, package manifests, package registries, SDK compatibility gates, or cross-language wire vectors.
6. **Only three full consumer application projectors.** The consumer compiler explicitly supports Node, C#, and Python in [ConsumerCapabilityCompiler](../tools/src/consumer-projection/application/consumer-capability-compiler.ts). Java and Go have kernel, structural, execution, and mandatory platform-mechanic coverage, but not full application projectors. This does not block five-language SDK clients.
7. **The current structural IR is intentionally narrow.** [JsonSchemaTypeGraphBuilder](../tools/src/projection/ir/json-schema-type-graph-builder.ts) rejects cycles, supports only specific `oneOf` patterns, and does not carry the complete validation vocabulary into target types. It is a good foundation, but API projection needs an explicit supported-schema profile and negative conformance tests.
8. **The public SDK would otherwise be weakly typed.** The canonical `execution-request.input` is `{}` and the TypeScript model uses `unknown`. A useful capability-specific SDK must resolve each scenario's input and evidence contract references and generate those concrete models. Merely generating a client for the generic execution envelope would still leave `input` and `outcome` untyped.

### Contract inconsistencies to resolve first

- [Interface binding](../kernel/schemas/interface-binding.schema.json) uses kind `http`; [consumer interface authority](../kernel/schemas/consumer-interface-authority.schema.json) uses kind `api`. Choose one canonical vocabulary and provide an explicit migration.
- The canonical enterprise `ExecutionRequest` requires subject, tenant, environment, region, request time, and execution ID. A public client must **not** be allowed to assert all of those values. The gateway must derive authenticated subject/workload identity, tenant, environment, region, timestamps, tracing context, and normally the execution ID from trusted platform context.
- Kernel, interface, capability-bundle, API-description, and SDK package versions are different identities. They need an explicit compatibility relationship instead of one overloaded version string.

### Current verification state

`npm run test:all` is not green on this snapshot. It stops in `test:tools` after 24 of 25 top-level tests pass:

- workspace placement reports three `K006C` findings because Android Compose, JavaFX, and SwiftUI files under `languages/*/conformance/semantic-implementation.json` do not use `scenario-kernel-implementation-conformance.v1`; and
- generic consumer compilation reports that `examples/generic-capability/ui.authority.json` is missing the now-required `presentationProfile.intent.surfaces.document` property.

This is not evidence against the API design, but it is a release blocker. Phase 0 must restore a green reference gate so new API evidence is not built on a stale or internally inconsistent baseline.

## Recommended architecture

```mermaid
flowchart LR
    A["Canonical capability and contract authority"] --> B["Versioned interface authority"]
    B --> C["Target-neutral API operation graph"]
    C --> D["OpenAPI 3.1.2 projector"]
    D --> E["C# SDK"]
    D --> F["TypeScript SDK"]
    D --> G["Python SDK"]
    D --> H["Java SDK"]
    D --> I["Go SDK"]
    C --> J["Reference HTTP adapter"]
    J --> K["DurableExecutionOrchestrator"]
    K --> L["Scenario Kernel and admitted providers"]
    L --> M["Execution and obligation evidence"]
    M --> J
```

The arrows are projection or delegation. OpenAPI, generated SDKs, and the HTTP adapter do not become semantic authority.

### Layer 1: canonical semantic authority

Keep the existing SDA facts authoritative:

- capability and scenario identities;
- input and evidence contract references;
- responsibility and execution authority;
- obligation and observable conditions;
- promised experience;
- provider and observation bindings; and
- immutable bundle digest and release evidence.

An API operation admits entry to a scenario. It does not replace that scenario.

### Layer 2: interface authority

Add a transport-neutral-enough operation authority with an HTTP profile. The shape below is illustrative, not a proposed final schema:

```json
{
  "interfaceAuthorityType": "sda-http-interface-authority.v1",
  "apiId": "sda-execution",
  "apiVersion": "1.0.0",
  "operations": [
    {
      "operationId": "submitExecution",
      "scenarioId": "submit-governed-execution",
      "method": "POST",
      "path": "/v1/executions",
      "interaction": "asynchronous",
      "inputContractId": "execution-submission.v1",
      "resultContractId": "execution-resource.v1",
      "requiredScopes": ["sda.execution.submit"],
      "idempotency": "required"
    }
  ]
}
```

Every operation must carry source pointers back to capability, scenario, input contract, outcome/evidence contract, obligation, and experience. The OpenAPI projection should expose those identities through stable `x-sda-*` extensions so generated artifacts and runtime evidence remain attributable.

This authority belongs in an interface/projection boundary, not in the five-step kernel. Adding a top-level `interfaces/` authority tree is reasonable, but it must be accompanied by workspace placement and ownership rules. The tooling capability that compiles it should live under `capabilities/sda-tooling/api-interface-projection/`.

### Layer 3: API operation graph

Build an API IR before rendering OpenAPI. At minimum it needs:

- API and operation identity/version;
- source lineage;
- scenario binding;
- method, path, parameters, and headers;
- resolved request and response type roots;
- synchronous/asynchronous interaction profile;
- success, rejection, policy-denial, conflict, timeout, and server-failure responses;
- security requirements/scopes;
- idempotency and conditional-request behavior;
- media types and size/profile limits; and
- deprecation and compatibility metadata.

The IR should resolve and validate all schema references before any language-specific or OpenAPI-specific policy is applied, following the same pattern as the current canonical type graph.

### Layer 4: OpenAPI projection

Use OpenAPI as a **derived transport description**, not a second hand-authored model.

The latest published OpenAPI specification is 3.2.0, and it uses JSON Schema 2020-12 semantics. However, broad code-generation support still lags: OpenAPI Generator 7.24.0 is the current stable release as of this review and describes OpenAPI 3.1 support as beta. Pin **OpenAPI 3.1.2** for the first SDA API profile, because it retains the JSON Schema 2020-12 alignment SDA needs while avoiding an immediate dependency on 3.2-only tooling. Revisit 3.2 only after the full five-language matrix passes. See the [OpenAPI 3.2 specification](https://spec.openapis.org/oas/v3.2.0.html) and [OpenAPI Generator compatibility statement](https://github.com/OpenAPITools/openapi-generator/blob/master/README.md#11---compatibility).

Define `sda-openapi-sdk-profile.v1`, a deliberately bounded intersection of JSON Schema/OpenAPI features proven by all selected generators. Unsupported keywords or shapes must fail projection with a source pointer; they must never be silently dropped or widened.

### Layer 5: generated SDKs

Use a pinned OpenAPI Generator image and explicit target profiles for:

| SDA target | Initial generator | Required proof |
| --- | --- | --- |
| C# | `csharp`, fixed HTTP library and `net10.0` target | restore/build, nullable behavior, cancellation, problem mapping |
| TypeScript/Node | `typescript-fetch` | `tsc --noEmit`, ESM packaging, browser and Node fetch behavior |
| Python | `python`, fixed `httpx` or `urllib3` profile | Python 3.11 build/type/test, sync/async policy |
| Java | `java`, one fixed library such as Java HTTP client/OkHttp | JDK 21 compile/test, time/number/nullability mapping |
| Go | `go` | `go test`, pointer/zero-value and additional-property behavior |

The official generator pages currently label the [C#](https://openapi-generator.tech/docs/generators/csharp/), [TypeScript Fetch](https://openapi-generator.tech/docs/generators/typescript-fetch/), [Python](https://openapi-generator.tech/docs/generators/python/), [Java](https://openapi-generator.tech/docs/generators/java/), and [Go](https://openapi-generator.tech/docs/generators/go/) client generators stable. “Stable” does not mean feature-equivalent: their published matrices differ on nulls, unions, composition, security schemes, and additional properties. SDA's conformance matrix, not the generator label, must decide admission.

Each language should have a small, hand-maintained **admitted SDK runtime** for transport configuration, credential acquisition, tracing, user-agent, cancellation, and standardized problem translation. The runtime is generic platform machinery. Operation classes and domain DTOs are projected. This gives users a stable, idiomatic entry point without hand-copying semantic operations into five languages.

The alternative, Kiota, has a thoughtful target-neutral code model and stable C#, Go, and Python support, but its current `kiota info` documentation lists Java as preview and TypeScript as experimental. It is a reasonable future comparison or a per-ecosystem choice, but not the strongest uniform five-language baseline today. See [Kiota language information](https://learn.microsoft.com/en-us/openapi/kiota/using#language-information) and [Kiota's design](https://learn.microsoft.com/en-us/openapi/kiota/design).

### Layer 6: one reference host

The first host can be Node/TypeScript because the application services and orchestrator already live there. A C# production host is also consistent with the repository's enterprise architecture, but choosing it first would require a remote or projected binding to the current TypeScript control/data-plane services.

For the shortest credible path, implement the Node host first and treat the host as an admitted interface provider. Add another host only when a concrete deployment profile requires it.

The adapter's responsibilities are bounded:

1. authenticate the person or workload;
2. derive tenant, subject, environment, region, time, trace context, and execution identity from trusted context;
3. enforce request size, media type, rate, and deadline limits;
4. validate the public submission contract;
5. construct the canonical `ExecutionRequest`;
6. call `DurableExecutionOrchestrator.submit`;
7. map repository state and evidence to public resources; and
8. map expected failures to stable problem types.

It must not decide capability meaning, provider meaning, obligation satisfaction, or experience realization.

## Initial execution API

Prefer an asynchronous resource model because SDA already models durable attempts, retries, and quarantine.

| Method and path | Purpose | Initial result |
| --- | --- | --- |
| `POST /v1/executions` | Admit a new execution | `202 Accepted`, `Location`, execution resource; same idempotency key returns the original resource |
| `GET /v1/executions/{executionId}` | Read tenant-authorized status, disposition, and admitted result reference | `200` or `404` without cross-tenant disclosure |
| `GET /v1/executions/{executionId}/events` | Read paginated outer orchestration testimony | `200`; consider a separate permission from result access |
| `GET /v1/executions/{executionId}/evidence` | Read admitted kernel/obligation evidence or references | `200`; redact/classify independently |
| `POST /v1/executions/{executionId}/cancellation` | Request cancellation | Defer until cancellation is represented in orchestration authority and repository state |

Do not expose `processNext` as a public endpoint. It is a worker/dispatcher mechanic.

Use RFC 9457 `application/problem+json` with stable SDA reason codes for interface failures. RFC 9457 is designed for machine-readable HTTP failures and explicitly discourages exposing implementation debugging details; see [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.html).

### Public submission versus canonical request

The public submission DTO should contain only caller-controlled intent, for example:

- capability/scenario or a capability-specific operation;
- immutable bundle digest or an admitted release alias resolved by the server;
- input;
- purpose when policy allows the caller to assert it;
- optional deadline within server policy; and
- an idempotency key, preferably in a required header.

It should not trust caller-supplied subject, issuer, workload identity, tenant, deployment environment, region, request timestamp, or trace lineage. The gateway constructs those canonical fields after authentication and routing.

## Capability-specific API projection

Once the generic execution resource is stable, the same API IR can emit friendly operations such as:

```text
POST /v1/resume-tailoring/executions
POST /v1/claims/{claimId}/damage-classifications
```

These routes still bind to canonical scenario IDs. The projector resolves concrete input and outcome/evidence schemas, generates idiomatic SDK method signatures, and delegates to the same execution service. No business decision belongs in the route template or generated SDK.

This is where SDA's API projection becomes more valuable than a generic `unknown` payload client.

## Conformance and release gates

Add separate gates rather than folding API quality into `KERNEL_CONFORMANT` or a generic `ADMITTED` label.

| Gate | Claim |
| --- | --- |
| `INTERFACE_AUTHORITY_CONFORMANT` | Operation authority is complete, schema-admitted, scenario-bound, and unambiguous |
| `API_PROJECTION_CONFORMANT` | The OpenAPI document is deterministic, valid, source-attributable, and equivalent to the operation graph |
| `SDK_PROJECTION_CONFORMANT:<language>` | The generated SDK compiles, packages, and preserves the selected wire/profile semantics |
| `API_HOST_CONFORMANT:<host-profile>` | A real host implements every operation and response against the shared corpus |
| `WIRE_EQUIVALENCE_CONFORMANT:<language>` | SDK requests and host responses round-trip without contract or semantic drift |
| `API_COMPATIBILITY_ACCEPTED` | Description and semantic changes satisfy version/deprecation policy |
| `API_SECURITY_ACCEPTED` | Identity, tenant isolation, authorization, limits, error redaction, and dependency review pass |
| `SDK_SUPPLY_CHAIN_ACCEPTED:<language>` | Generator, runtime, dependencies, package bytes, SBOM, provenance, and signatures are admitted |

### Shared wire corpus

Every language must run the same cases against a real reference host or deterministic protocol fixture:

- accepted submission;
- reused idempotency key with identical and conflicting input;
- invalid input and invalid outcome;
- unknown bundle, capability, and scenario;
- policy denial;
- completed, rejected, failed, retry-pending, quarantined, and duplicate states;
- typed RFC 9457 problems;
- tenant isolation and unauthorized evidence access;
- deadline and client cancellation propagation;
- missing, null, empty, zero, large integer/decimal, Unicode, date-time, enum, map, and additional-property behavior;
- unknown enum values during compatible server evolution;
- trace and correlation propagation;
- pagination; and
- deterministic serialization where a digest depends on bytes.

Compile success alone is insufficient. Each target must execute requests against the host and compare canonicalized wire observations.

### Deterministic SDK manifest

Publish an evidence manifest beside every SDK:

```text
api authority digest
API operation graph digest
OpenAPI document digest
projector source revision/digest
OpenAPI Generator image digest and configuration digest
SDK runtime version/digest
target language/toolchain version
generated source digest
package digest
wire-conformance evidence digest
```

## Versioning and compatibility

Track these identities separately:

| Identity | Changes when |
| --- | --- |
| Kernel specification version | The five-step kernel semantics change |
| Capability/bundle version and digest | Governed capability authority or admitted bindings/evidence change |
| Interface authority version | Public operation semantics or surface changes |
| OpenAPI document version/digest | The derived HTTP description changes |
| SDK package version | Public SDK source/binary/runtime dependency changes |
| Host profile/version | Host implementation or supported operational contract changes |

Compatibility checks must cover more than an OpenAPI diff:

- operation/path/method changes;
- request and response schema compatibility;
- scenario binding changes;
- changed disposition or problem mapping;
- changed authorization scope or data classification;
- sync/async changes;
- idempotency changes;
- obligation/evidence changes; and
- changed default, null, enum, numeric, date-time, or additional-property behavior in any SDK.

A capability bundle digest should be returned in execution resources and evidence, but it is not the public API version.

## Security and operational requirements

The public host needs capabilities that the UI parity server intentionally does not provide:

- OIDC/OAuth for users and client applications; workload identity for services;
- immutable tenant context and authorization on every execution, event, and evidence read;
- invocation policy before scenario admission;
- bounded body size, nesting depth, decompression ratio, and schema-validation cost;
- rate, concurrency, and cost quotas;
- server-generated execution IDs and safe idempotency scoping;
- stable redacted problem details with no stack traces or local paths;
- allowlisted schema/reference resolution with no arbitrary remote `$ref` fetching;
- durable execution, evidence, and bundle registries rather than the current in-memory adapters;
- readiness, drain, timeout, retry, and backpressure behavior;
- OpenTelemetry export while retaining SDA evidence as the canonical testimony; and
- trusted, pinned code-generation inputs. The OpenAPI specification itself warns that descriptions can reference external resources and that generators process potentially dangerous inputs.

Generated SDK security-scheme support is uneven across target generators. Authentication should therefore be mediated by the admitted SDK runtime/facade and verified with real token/header tests rather than inferred from generated types.

## Technology choices considered

| Option | Fit | Recommendation |
| --- | --- | --- |
| SDA interface authority → OpenAPI 3.1.2 → generated SDKs | Preserves SDA as source, aligns with JSON Schema 2020-12, broad client ecosystem | Use first, with a restricted/proven profile |
| Handwrite five SDKs | Maximum idiomatic control, maximum drift and maintenance | Reject as the default |
| Generate five servers from OpenAPI | Creates five operational products and does not supply durable semantics automatically | Defer; add a host only for a real profile |
| Make OpenAPI canonical | Loses obligations, experiences, provider authority, bundle/evidence law | Reject |
| Make TypeSpec/another API IDL canonical | Adds a second semantic model and conversion authority | Do not use as source of truth; a derived emitter could be evaluated later |
| Protobuf/gRPC | Excellent generated client/server support across all five languages and suitable for high-throughput internal RPC | Add later as another projection, not as the public/source contract. gRPC officially supports [C#, Go, Java, Node, and Python](https://grpc.io/docs/languages/) |
| AsyncAPI + CloudEvents | Correct fit for broker/message projections and execution event delivery | Add after the HTTP execution contract. AsyncAPI 3.0 separates [channels, operations, and messages](https://www.asyncapi.com/docs/reference/specification/v3.0.0); CloudEvents provides a common event envelope and SDKs for all five targets ([CloudEvents](https://cloudevents.io/)) |
| GraphQL | Useful for selected query/read models, weak fit for durable command admission and canonical execution semantics | Not the first execution API |

## Proposed repository shape

```text
interfaces/
  sda-execution/
    sda-execution.interface-authority.json
    openapi-profile.json
    contracts/

capabilities/sda-tooling/api-interface-projection/
  capability.json
  provider-bindings.json
  observation-bindings.json
  contracts/

tools/src/api-projection/
  authority/
  ir/
  application/
  providers/openapi/
  providers/sdk/
  proof/

tools/src/interfaces/api-projection/
  run.ts

tools/src/enterprise/interfaces/http/
  execution-api-adapter.ts
  problem-mapper.ts
  authenticated-request-context.ts

conformance/corpus/api/
conformance/expectations/api/

languages/csharp/sdk-runtime/
languages/typescript/sdk-runtime/
languages/python/sdk-runtime/
languages/java/sdk-runtime/
languages/go/sdk-runtime/

artifacts/interfaces/sda-execution/<version>/openapi.json
artifacts/sdks/<language>/<api-version>/
```

Generated packages do not need to be committed permanently if reproducible builds and an artifact registry are authoritative. If generated sources are committed for reviewability, their boundaries and replacement rules must be explicit.

## Delivery plan and estimate

Estimates assume two engineers familiar with the repository, one of whom can own API/security design, plus part-time platform/security review. They are engineering estimates, not delivery commitments.

### Phase 0 — restore the reference truth

**Estimate:** 1 engineer-week

- fix the three workspace placement findings;
- update the generic UI authority or its migration;
- make `npm run test:all` green in the pinned matrix;
- pin supported Node and Python baselines suitable for the SDK toolchain; and
- record the baseline source/toolchain digests.

**Exit:** the reference gate passes from a clean checkout.

### Phase 1 — interface authority and API IR

**Estimate:** 3–5 engineer-weeks

- settle `http` versus `api` vocabulary;
- define operation authority, execution-submission/resource/problem contracts, and compatibility rules;
- implement authority admission and contract resolution;
- build the target-neutral operation graph with source lineage; and
- add deterministic and negative tests.

**Exit:** a realistic capability and the generic execution surface produce one complete, target-neutral API graph.

### Phase 2 — OpenAPI projection and reference host

**Estimate:** 4–6 engineer-weeks

- implement the OpenAPI 3.1.2 projector and bounded schema profile;
- add OpenAPI validation and equivalence evidence;
- implement the authenticated Node HTTP adapter;
- define RFC 9457 problem mappings;
- expose submit/get/events/evidence over current in-memory ports for conformance; and
- add end-to-end host tests.

**Exit:** a real client can submit and inspect an execution through the orchestrator with correct identity, tenant, bundle, scenario, and trace lineage.

### Phase 3 — five SDK projections

**Estimate:** 5–8 engineer-weeks

- pin generator image and one configuration per language;
- create admitted SDK runtimes/facades;
- generate, compile, package, and execute all five clients;
- build the shared wire corpus and per-language observations;
- add package metadata, SBOM, provenance, and digest manifests; and
- test one additive and one breaking API evolution.

**Exit:** all five packages pass `SDK_PROJECTION_CONFORMANT` and `WIRE_EQUIVALENCE_CONFORMANT` for the same API description.

### Phase 4 — production backing services and release

**Estimate:** 6–10 engineer-weeks, highly environment-dependent

- replace in-memory execution and bundle registries with durable providers;
- integrate enterprise identity, tenant policy, secrets, quotas, and audit controls;
- add deployment, readiness/drain, telemetry, dashboards, alerts, load/failure tests, and runbooks;
- add compatibility enforcement and package publication; and
- satisfy the security and supply-chain gates.

**Exit:** the execution API meets an explicitly named workload profile and SLO in a target environment.

### Overall range

- **Reviewable vertical-slice prototype:** 6–9 engineer-weeks.
- **Five-language SDK MVP with shared wire proof:** 13–20 engineer-weeks.
- **Production candidate with durable providers and enterprise controls:** 19–30 engineer-weeks.
- **Separate control-plane API:** add approximately 4–7 engineer-weeks for its first useful surface, because projection/conformance operations need asynchronous jobs, artifact handling, stronger maintainer authorization, and promotion/revocation workflows.
- **Five independently productionized server hosts:** not included; expect a substantial additional implementation and permanent maintenance burden. It should be justified by specific deployment profiles rather than treated as a projection checkbox.

## Principal risks

| Risk | Consequence | Mitigation |
| --- | --- | --- |
| OpenAPI 3.1 generator support is still uneven | Silent type widening or target drift | Restrict the profile, pin by digest, fail unsupported shapes, run real wire tests |
| `input: {}` remains generic | SDKs compile but deliver little type value | Resolve capability-specific input/evidence contracts into operation models |
| Public requests reuse the internal execution envelope directly | Callers can spoof trusted context | Use a separate public submission model and construct `ExecutionRequest` server-side |
| Generated client code conflicts with K016 sterility language | Governance ambiguity or false violations | Define SDK artifacts as interface-delivery projections; admit generic SDK runtimes; forbid domain decisions in generated clients |
| API and SDA versions are conflated | Unclear compatibility and rollout behavior | Maintain the separate version identities listed above |
| Five clients are mistaken for five servers | Scope and operational cost explode | Commit to one reference host first |
| In-memory adapters are mistaken for durable production behavior | Lost work/evidence after process failure | Keep the API conformance profile separate from the production durable-provider profile |
| Existing reference gate remains red | New evidence cannot be trusted as a release claim | Complete Phase 0 before admitting API artifacts |

## Recommended first vertical slice

Use one generic capability with concrete input and outcome contracts and implement only:

1. `POST /v1/executions`;
2. `GET /v1/executions/{executionId}`;
3. one RFC 9457 validation problem and one policy-denial problem;
4. an API operation graph with full SDA source lineage;
5. deterministic OpenAPI 3.1.2 output;
6. TypeScript and C# SDKs first; and
7. the same happy-path, invalid-input, duplicate, policy-denial, and failed-execution vectors through both SDKs.

Then add Python, Java, and Go without changing the authority or host. If adding a target requires an authority change, the projection boundary is wrong. If it only requires a language profile/runtime change, the architecture is working.

## Team decisions required

The team should explicitly approve these before implementation:

1. Execution API first versus control-plane API first. This report recommends execution first.
2. One reference host versus multiple hosts. This report recommends Node first and one host.
3. OpenAPI 3.1.2 bounded profile and OpenAPI Generator as the initial client generator.
4. Whether capability-specific friendly routes are in the MVP or follow the generic execution resource.
5. Public versioning, deprecation window, and package publication destinations.
6. Identity provider, tenant-source-of-truth, and durable backing-provider targets for the production profile.

## Bottom line

SDA is ready for an API **projection capability**, not for five independently authored API implementations.

The shortest architecture-preserving path is:

```text
SDA authority
  → interface authority
  → API operation graph
  → OpenAPI 3.1.2
  → five generated client SDKs

API host
  → trusted request context
  → canonical ExecutionRequest
  → existing DurableExecutionOrchestrator
  → Scenario Kernel
  → execution and experience evidence
```

That path reuses the strongest parts of the repository, keeps HTTP and SDK mechanics outside the kernel, and makes cross-language equivalence a computed claim rather than an assumption.
