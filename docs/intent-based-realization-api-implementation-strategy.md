# Intent-based realization API implementation strategy

**Status:** Phase 0 and Phase 1 complete; Phase 2 API projection and both authenticated reference hosts complete

**Date:** 2026-08-11

**Related research:** [SDA as an API and polyglot SDK projection](sda-api-and-polyglot-sdk-projection-research.md)

**Related architecture:** [Enterprise Capability Operating System reference architecture](enterprise-capability-operating-system-reference-architecture.md)

**Accepted decisions:** [Intent realization architecture decisions](decisions/README.md)

**Review disposition:** The formal review recommended approval with four additions. This revision incorporates all four: capability registration is distinct from realization, realization policy is first-class authority, causal “why running” lineage is mandatory, and Intentional Environment authority is reserved above the initial API.

## Implementation checkpoint — 2026-08-11

Phase 0 is complete: the reference gate is green, the workspace-conformance classifier is corrected, and the six boundary decisions above are accepted.

The Phase 1 reference exit is executable through the [realization-planning tooling capability](../capabilities/sda-tooling/realization-planning/capability.json). It admits closed contracts for intent authority, capability registration, realization policy, environment profile, provider-catalog snapshot, selector-backed plan request, plan, target resolution, policy decision, projection manifest, causal lineage, stage evidence, derived availability, proof, selector evidence, planning/lifecycle evidence, adapter profiles, and a file-registry manifest. The compiler produces an RFC 8785-canonical, SHA-256-addressed per-target plan from pinned inputs or stable blocking findings; it does not mutate a target.

Immutable registry ports and defensive in-memory conformance adapters resolve admitted aliases to exact digests and report stale selectors without fallback. A durable filesystem adapter now admits one closed registry manifest, restricts documents to safe regular files under its configured root, verifies selected-document and authority digests, and exposes defensive frozen snapshots. The [generic capability realization fixture](../examples/generic-capability/realization/fixture.json) pins its registration, `ON_DEMAND` policy, simulation profile, graph, provider catalog, planning snapshot, and source-authority digests; its [registry manifest](../examples/generic-capability/realization/registry-manifest.json) makes those bindings executable from disk.

The planner invokes explicit policy-decision and projector ports. Besides the bounded reference adapters, admitted configurable profiles now bind evaluator/projector identities, allowed policy vocabulary, and their governing authority digests. Each target plan pins the selected adapter-profile digests, and changed or missing profiles fail closed. The digest projector emits target-specific expected-artifact actions without materializing files, and the compiler rejects unbound port output. The [lifecycle fixture](../examples/generic-capability/realization/lifecycle-fixture.json) makes the causal-lineage, ordered-stage-evidence, immutable-proof, and post-eviction cold-availability laws executable through the same tooling capability.

The Phase 1 exit is intentionally a local reference boundary, not a claim that a cloud registry or external policy engine has been deployed. Remote registry/policy integrations can replace the ports without changing the compiler. Production host packaging, target agents, actual target projection materialization, apply/prove/evict application services, durable availability repositories, and rehydration remain in later phases as planned below.

The first Phase 2 increment resolves the `http`/`api` vocabulary split without mutating v1: `interface-binding.v2` and `capability.v3` make `api` canonical, while frozen v1 `http` authority has an explicit normalization path. Canonical [execution-resource](../capabilities/sda-api/execution-resource/capability.json) and [realization-resource](../capabilities/sda-api/realization-resource/capability.json) capabilities define eight public scenarios independently from their hosts. Their interface authority lives under the governed [interfaces boundary](../interfaces/README.md), independently from kernel and transport implementations.

The executable [API interface projection capability](../capabilities/sda-tooling/api-interface-projection/capability.json) admits two content-addressed interface authorities and thirteen closed public contracts, verifies exact capability/scenario/input/result/obligation/experience lineage, and emits one RFC 8785-canonical operation graph. Every operation carries `x-sda-*` source IDs plus capability and interface-authority digests. Duplicate routes, stale contracts, false lineage, unresolved references, path traversal, and caller attempts to submit trusted tenant/subject/environment/region/time/trace/execution identity fail closed.

The next governed scenario consumes that admitted graph, the exact thirteen contract documents, and the content-addressed [`sda-openapi-sdk-profile.v1`](../interfaces/sda-api/openapi-profile.json). It deterministically produces an in-memory OpenAPI 3.1.2 description with JSON Schema 2020-12 components, OAuth2 client-credentials scopes, `application/problem+json` failures, original parameter constraints, and exact operation/contract digests and `x-sda-*` lineage. Its equivalence evidence accounts for all eight operations, fifty-four success and failure responses, eight scope bindings, and thirteen contracts. Unsupported schema keywords identify their source contract and JSON pointer and reject projection; reordered registry input reproduces identical evidence.

The OpenAPI description deliberately declares no `servers` and is not materialized or published by this scenario. The content-addressed [execution host profile](../interfaces/sda-api/execution-host-profile.json) now pins the exact graph, OpenAPI document, internal execution-request contract, and evidence-redaction projector accepted by the Node reference host. At startup the host re-derives and verifies both projections, binds only the four admitted execution operations, and refuses a stale profile or an unbound operation.

The host accepts no caller-supplied identity or platform-routing fields. A required access-token verification port supplies issuer-, audience-, tenant-, subject-, and scope-verified claims; profile authority supplies environment, region, default purpose, classification, and ingress limits. Public submissions are contract-admitted with duplicate-member and invalid-UTF-8 rejection, bounded by byte/depth/header/time policies, and mapped server-side to `sda-execution-request.v1`. Responses are contract-admitted, RFC 9457-compatible problems are sanitized, cross-tenant reads collapse to `404`, lifecycle events omit private detail, and an explicit evidence-projection port owns redaction before content addressing.

The execution TCP conformance suite proves twenty-two happy and negative vectors across authentication, issuer/audience trust, scope separation, media/content-encoding/body/JSON limits, trusted-context spoof rejection, identical retry, conflicting idempotency reuse, tenant isolation, pagination, event sanitization, evidence redaction, trace validation, method handling, and route handling. The execution application delegates submission and reads to `DurableExecutionOrchestrator` and `ExecutionRepository`.

The content-addressed [realization host profile](../interfaces/sda-api/realization-host-profile.json) pins the same admitted graph and OpenAPI document plus the registry-backed internal request contract, scenario-hosted planner, trusted authority selector, and availability reader. The public submission deliberately cannot name a capability release or planning snapshot. The pinned selector port supplies those server-owned mechanics, after which the application contract-admits `sda-registry-backed-realization-plan-request.v1` and executes the existing deterministic planning scenario. Planned evidence is rechecked against the admitted request and plan digest before a tenant-isolated immutable resource is persisted; blocked selector or planning evidence becomes a sanitized governed rejection without target mutation.

The realization TCP conformance suite proves twenty-four vectors across authentication, scope separation, strict ingress handling, trusted-selector spoof rejection, public-to-internal request admission, content-addressed planning, identical retry, conflicting idempotency reuse, tenant-isolated plan reads, sanitized blocking findings, read-only registration projection, derived cold availability, trace validation, method handling, and route handling. The shared host re-derives graph and OpenAPI evidence at startup and contract-admits every success and problem response for either API profile. Its in-memory registries, repositories, token verifier, selector, and availability reader remain conformance fixtures rather than production providers. Production OIDC, durable plan/execution/availability persistence, remote registries, target apply/prove/evict services, operational packaging, and publication remain pending.

## Decision requested

Approve an incremental implementation of an intent-based realization API with these boundaries:

1. Governed intent and capability authority remain canonical. Natural-language description may propose authority but never becomes authority by itself.
2. The first user-facing product is a durable **realization resource**, backed by a separately secured execution API and the existing durable execution orchestrator.
3. A realization is planned before it changes a target. Production-class profiles require an immutable, admitted plan digest; low-risk simulation profiles may create and apply that plan in one request.
4. Admission, resolution, projection, realization, observation, and proof remain distinct governed stages. They are not collapsed into one opaque deployment job.
5. One Node/TypeScript reference host is implemented first. Client SDKs are projected; independent servers in five languages are not part of the initial scope.
6. The first vertical slice realizes one existing capability into a deterministic simulation target and proves experience closure end to end. The second slice applies the unchanged authority to two heterogeneous targets and proves cross-apply equivalence.
7. Capability registration, plan, and physical realization have independent lifetimes. Evicting a realization does not unregister the capability or remove its availability for later rehydration.
8. A versioned realization policy governs when physical state should exist without changing capability semantics.
9. Every active workload carries causal lineage sufficient to answer “why is this running?” from physical instance back to admitted intent and activation cause.
10. Intentional Environment is reserved as a higher authority that will compose registrations, realization policies, and environment profiles without being folded into the first realization API.

This strategy turns the “narrow and deep” idea into an implementable product without making HTTP, OpenAPI, a deployment engine, or a natural-language model the new source of meaning.

## Product promise

The API should let an authorized caller say, in effect:

> Realize this admitted intent for these targets under these constraints, then show the evidence that each target delivered the promised experience.

The platform owns the deep mechanics:

```text
description
  -> candidate intent
  -> admitted intent and capability authority
  -> target-specific immutable realization plan
  -> responsibility and provider resolution
  -> projection
  -> remote physical realization
  -> governed invocation
  -> execution and environment evidence
  -> experience proof
```

The semantic address must remain traceable through every stage:

```text
intent ID
  -> capability registration, capability ID, and bundle digest
  -> scenario and responsibility IDs
  -> environment-profile and realization-policy digests
  -> realization-plan digest
  -> provider binding and projection digests
  -> target realization, physical workload, and activation cause
  -> execution and outcome IDs
  -> obligation and experience dispositions
```

## Scope

### Initial product scope

- Submit and inspect immutable realization plans.
- Apply a plan to one or more target environment profiles.
- Resolve providers independently for each target without changing semantic authority.
- Project target-specific artifacts through admitted projectors.
- Dispatch realization to a local reference target agent, then one remote target agent.
- Invoke a realized capability through the existing execution envelope.
- Read sanitized lifecycle events, evidence, and computed experience proof.
- Request governed eviction and retain historical proof.
- Preserve capability registration after eviction and expose the resulting cold availability state.
- Pin realization-policy authority and activation cause into plan and workload lineage.
- Project an OpenAPI description and generated SDKs from SDA interface authority.

### Deliberate non-goals for the first release

- Treating free-form description or an AI response as admitted authority.
- Exposing Dockerfiles, charts, queue URLs, service accounts, driver choices, or other provider mechanics in the public intent contract.
- Building a general-purpose infrastructure-as-code replacement.
- Generating or operating five independent server implementations.
- Synchronous completion of long-running realization work.
- Multi-region federation, marketplace distribution, or disconnected-edge reconciliation in the first vertical slice.
- Letting target agents choose capability meaning, obligations, or experience criteria.
- Using `DELETE` as an unevidenced shortcut for eviction.
- Implementing the Intentional Environment reconciler or every realization-policy mode in Slice 1.

## Architectural laws

The implementation should be rejected if it violates any of these laws.

1. **Description is a proposal; admitted intent is authority.** A description can create an intent candidate. Only an admitted, versioned authority can be planned or realized.
2. **Plans are immutable snapshots.** A plan pins every semantic, profile, policy, provider, projector, and contract input that affected its result.
3. **Meaning is target-invariant.** Targets may vary in physical providers and mechanics, but not in capability, scenario, obligation, or promised experience unless the variance is explicitly admitted.
4. **Resolution is deterministic over pinned inputs.** The same authority, target profile, provider catalog snapshot, and policy snapshot must produce the same semantic plan digest. Ephemeral instance placement is recorded later as physical realization evidence.
5. **The target agent realizes; it does not reinterpret.** It receives a verified plan and artifacts, performs allowed mechanics, and returns signed or otherwise trusted testimony.
6. **Every side effect is idempotent and attributable.** Realization, invocation, retry, rollback, and eviction retain tenant, subject, intent, target, bundle, plan, and trace lineage.
7. **Evidence is part of success.** `ACTIVE` is a physical state. `PROVED` requires admitted evidence that the obligation and promised experience were satisfied.
8. **Partial fleet success is explicit.** An aggregate realization never reports success by hiding failed, blocked, unreachable, or unproved targets.
9. **Eviction removes active realization, not capability availability or history.** The realization becomes terminal, while an eligible registered capability remains available for a later activation. Authority, plans, decisions, and evidence remain according to retention policy.
10. **Physical existence has separate authority.** Realization policy governs activation, warm retention, idle disposition, rehydration, and minimum capacity without redefining capability meaning.
11. **Every active workload must explain why it exists.** Its causal lineage reaches target realization, plan, provider requirement, responsibility, scenario, capability, intent, realization policy, and activation cause.
12. **Transport is a projection.** HTTP, OpenAPI, SDKs, messages, and future MCP/RPC surfaces may expose the lifecycle, but none becomes canonical semantic authority.

## Product and plane boundaries

The universal verbs are useful semantic operations, but they should not become nine loosely related RPC endpoints.

| Semantic operation | Governed meaning | Initial public treatment |
| --- | --- | --- |
| `describe` | Convert human description into a candidate intent | Defer until admission is mature; later create an `intent-candidate` resource |
| `admit` | Decide whether authority or a plan satisfies named policies | Automatic plan stage with readable decision evidence; a maintainer API can expose explicit admission jobs later |
| `resolve` | Bind responsibilities to provider declarations under a target profile | Automatic, deterministic plan stage |
| `project` | Derive target artifacts and interfaces | Automatic plan/apply stage with artifact digests |
| `realize` | Cause admitted target state to exist | `realization` resource |
| `invoke` | Execute a scenario against a realized target | Separate execution-plane resource |
| `observe` | Read ordered lifecycle testimony | Paginated event/evidence resources |
| `prove` | Compute obligation, cross-apply, and experience dispositions | Immutable proof resource or representation |
| `evict` | Reconcile active target state away under policy | Asynchronous `eviction-request` resource |

This yields three logical planes even if the first deployment uses one gateway:

| Plane | Responsibility | Availability and authorization posture |
| --- | --- | --- |
| Realization/control plane | Plan, admit, resolve, project, realize, and evict | Privileged, lower request volume, strong change controls |
| Execution plane | Invoke admitted scenarios and read execution state | Workload-facing, high availability, tenant and purpose policy on every request |
| Evidence plane | Observe testimony and compute/read proof | Independently classified, redacted, retained, and authorized |

The runtime must operate from verified cached bundles and plans; it must not require a synchronous control-plane call for every kernel step.

### Product hierarchy and reserved boundary

The review identified three related products. Naming them now prevents the first API from absorbing responsibilities that belong above or below it.

```text
Intentional Environment authority (reserved)
  -> composes registered capabilities, realization policies, and environment profiles

Capability-on-Demand runtime
  -> decides and reconciles when admitted physical state should exist

Intent Realization API
  -> plans and applies governed intent to explicit targets

SDA platform
  -> executes scenarios, admits outcomes, preserves evidence, and proves experience
```

Only the Intent Realization API and the minimum runtime mechanics needed for its two slices are implemented initially. Intentional Environment authority is defined as a reserved composition boundary in Phase 0 and modeled after the primitive is proven.

Capability registration management is likewise a separate maintainer concern. The realization API resolves admitted registrations by immutable identity; it does not silently register, deprecate, or revoke capabilities as a side effect of planning or realization.

## Recommended public v1 surface

### Resource model

| Method and path | Purpose | Notes |
| --- | --- | --- |
| `GET /v1/capability-registrations/{registrationId}` | Read admitted registration, release, policy links, and target availability | Registration mutation remains a separate maintainer API |
| `POST /v1/realization-plans` | Admit and resolve desired state without changing a target | Returns `202`; produces an immutable plan and plan digest |
| `GET /v1/realization-plans/{planId}` | Read plan status, target resolutions, decisions, and digest | Sensitive provider detail may require a stronger permission |
| `POST /v1/realizations` | Apply an admitted plan | Production profiles require `planDigest`; simulation may allow inline intent that creates a plan atomically |
| `GET /v1/realizations/{realizationId}` | Read aggregate and per-target state | Includes pinned lineage and links, not raw infrastructure secrets |
| `GET /v1/realizations/{realizationId}/events` | Read paginated lifecycle testimony | Polling first; event streaming is a later projection |
| `GET /v1/realizations/{realizationId}/proof` | Read target and aggregate proof | Separately authorized and redacted |
| `POST /v1/realizations/{realizationId}/eviction-requests` | Request governed removal of active state | Requires a reason and idempotency key; never erases evidence |
| `POST /v1/executions` | Invoke a scenario against a realized target | Uses the execution API contract proposed in the related API research |
| `GET /v1/executions/{executionId}` | Read execution state and admitted result reference | Existing durable orchestrator is the application core |
| `GET /v1/executions/{executionId}/evidence` | Read admitted kernel and obligation evidence | Separate result and evidence permissions where required |

Use `application/problem+json` with stable SDA problem types and reason codes. Use `202 Accepted` and `Location` for asynchronous commands. Use `400` for public contract or selector-admission findings, `409` for idempotency/body conflicts or stale plans, and fail without cross-tenant resource disclosure.

The v1 evidence model must support reverse lookup from a physical workload identity to its causal realization lineage. Whether that operator capability is projected as `/lineage`, `/why-running`, a graph query, or an operations UI is deliberately left to interface design and authorization review; the underlying edges are mandatory in Slice 1.

### Why plan before apply

The plan/apply boundary provides four properties that a single opaque `POST /realizations` cannot provide safely:

- reviewable provider and policy decisions before remote side effects;
- a content digest that can be approved, signed, cached, retried, and audited;
- detection of target/profile/catalog drift between planning and application; and
- a natural place to prove cross-target semantic equivalence before rollout.

For low-risk simulation, the server may create and immediately apply a plan while still persisting the same plan object and evidence.

### Illustrative plan request

```json
{
  "realizationPlanType": "sda-realization-plan-request.v1",
  "intent": {
    "intentId": "make-document-facts-available",
    "capability": {
      "capabilityId": "document-intelligence",
      "releaseSelector": "v4"
    },
    "requiredExperienceIds": [
      "document-facts-are-available"
    ]
  },
  "realizationPolicy": {
    "policyId": "document-intelligence-on-demand",
    "version": "1.0.0"
  },
  "targets": [
    {
      "targetId": "claims-simulation-east",
      "environmentProfile": {
        "profileId": "simulation",
        "version": "3.1.0"
      },
      "constraints": {
        "region": "us-east",
        "dataClassification": "INTERNAL"
      }
    }
  ]
}
```

The gateway derives authenticated subject, tenant, allowed region, request time, trace context, and request identity from trusted platform context. It resolves every mutable selector to a digest before admission. The caller may request constraints; policy decides whether they are valid and sufficient.

### Illustrative apply request

```json
{
  "realizationRequestType": "sda-realization-request.v1",
  "planId": "plan-01k2...",
  "planDigest": "sha256:...",
  "rollout": {
    "mode": "all-at-once",
    "failurePolicy": "stop-on-first-unproved-target"
  }
}
```

An `Idempotency-Key` header is required for plan, apply, execution, and eviction commands. Reuse with the same canonical request returns the original resource. Reuse with different content returns a conflict.

## Canonical objects to add

The names below are working names; their semantic responsibilities are the important part.

### Intent candidate

An untrusted or not-yet-admitted proposal containing the original description, proposer identity, derivation testimony, proposed semantic IDs, and review state. It cannot be realized.

### Intent authority

A versioned, digestible authority binding:

- stable `intentId` and statement;
- capability identity;
- required scenario or entry-point identities where applicable;
- required obligation and experience identities;
- compatibility and deprecation policy; and
- approval/admission evidence.

For v1, add this as an authority referenced by the capability bundle rather than forcing an immediate breaking change to `capability.v2`. A future capability version may incorporate it once the model is proven.

### Capability registration

An admitted registration makes one or more immutable capability releases available for planning. It contains:

- stable registration and capability identities;
- admitted release aliases resolved to bundle digests;
- registration state: `REGISTERED`, `DEPRECATED`, or `REVOKED`;
- allowed environment/profile scopes;
- default and permitted realization-policy references;
- compatibility, ownership, discovery, and revocation metadata; and
- registration admission evidence.

Registration is not physical installation. A registered capability can have zero active realizations. Eviction terminates a realization but leaves an eligible registration available. Deprecation may block new consumers after a policy window without destroying evidence. Revocation blocks new plans and activations; policy separately decides whether existing active realizations must be evicted.

### Realization policy authority

A versioned, digestible policy governs **when and for how long physical realization should exist**, independently of what the capability means. Avoid one overloaded mode enum; model the orthogonal decisions explicitly:

```json
{
  "realizationPolicyType": "sda-realization-policy.v1",
  "policyId": "document-intelligence-on-demand",
  "activation": {
    "mode": "ON_DEMAND"
  },
  "retention": {
    "warmFor": "PT30M",
    "idleDisposition": "EVICT"
  },
  "capacity": {
    "minimumWarmInstances": 0,
    "scaleToZero": true
  },
  "rehydration": {
    "mode": "AUTOMATIC"
  },
  "placement": {
    "mode": "PROFILE_RESOLVED"
  }
}
```

The bounded v1 vocabulary should leave room for `ALWAYS_WARM`, `ON_DEMAND`, `EVENT_DRIVEN`, and `SCHEDULED` activation; timed or pressure-based retention; `EVICT` or `HIBERNATE` idle disposition; automatic or approval-required rehydration; minimum warm capacity; scale-to-zero; and remote-only placement. Phase 1 admits the authority model. Slice 1 needs only the minimum `ON_DEMAND`/explicit-activation and eviction behavior; other modes are added only with executable conformance scenarios.

Every plan pins the selected policy digest. Every physical activation records an activation cause such as an apply request, execution demand, event, schedule, always-warm reconciliation, operator intervention, or rehydration.

### Environment profile authority

A versioned and digestible profile describing permitted physical variance:

- environment class such as simulation, integration, staging, production, disaster recovery, or edge;
- region, residency, classification, network, identity, secret, and egress constraints;
- supported runtime and workload mechanics;
- permitted provider classes and simulator substitutions;
- SLO, scale, availability, and recovery requirements;
- artifact, telemetry, and evidence requirements;
- connectivity and reconciliation expectations; and
- policy references.

Aliases such as `simulation` or `production-east` are resolved to immutable profile digests during planning.

### Intentional Environment authority (reserved)

This future authority describes the intended capability availability of a person, role, machine, fleet, simulation, or named environment. It composes, by immutable reference:

- capability registrations;
- realization policies and scope overrides;
- environment profiles and target selectors;
- availability, cost, security, and evidence policies; and
- compatibility and composition decisions.

It does not duplicate capability, scenario, or provider meaning. A future Intentional Environment reconciler will expand the composition into realization plans and policy-driven activations. Phase 0 reserves the ownership and boundary; Slice 1 does not implement this authority or reconciler.

### Realization plan

An immutable, content-addressed snapshot containing:

- intent, capability registration, capability bundle, realization policy, interface authority, and contract digests;
- target environment-profile digests;
- policy and provider-catalog snapshot digests;
- target-specific scenario/responsibility graph;
- selected provider declarations and admitted substitutions;
- target-specific projection actions and expected artifact digests;
- rollout dependencies and compensation/eviction strategy;
- required gates and evidence expectations;
- admitted variance and unresolved findings; and
- deterministic plan digest and provenance.

The plan selects semantic providers and required mechanics. A scheduler may select ephemeral replicas, nodes, endpoints, or device instances during application; those physical decisions become realization evidence rather than changing the plan's meaning.

### Independent lifetimes and cold availability

Capability registration, plan, and realization must not share one status machine:

```text
CAPABILITY REGISTRATION
REGISTERED -> DEPRECATED -> REVOKED

PLAN
REQUESTED -> PLANNING -> ADMITTED
                    \-> BLOCKED
ADMITTED -> STALE | SUPERSEDED | REVOKED

REALIZATION
REQUESTED -> APPLYING -> ACTIVE -> PROVING -> PROVED
                 |          |         |
                 +-------> BLOCKED <--+
                 +-------> FAILED
ACTIVE/PROVED -> EVICTING -> EVICTED
```

`COLD` is a derived availability state for a registered capability, target scope, and realization policy when no eligible active realization exists. It is not a hidden running instance and does not mutate a historical `EVICTED` realization back to life. Rehydration creates a newly fenced target realization with its own activation cause and a causal link to the prior realization or reusable admitted plan.

### Realization and target realization

The parent realization is a fleet aggregate. Each target is an independently fenced child with its own status, attempts, provider instances, projection artifacts, evidence, and proof. This prevents one successful target from masking another failed target.

Recommended aggregate statuses are intentionally small:

```text
REQUESTED -> APPLYING -> ACTIVE -> PROVING -> PROVED
                 |          |         |
                 +-------> BLOCKED <--+
                 +-------> FAILED

ACTIVE/PROVED -> EVICTING -> EVICTED
```

Detailed admission, resolution, projection, dispatch, retry, rollback, and proof outcomes live in ordered stage results and events rather than creating an unmanageable top-level status enum.

### Realization proof

An immutable proof binds:

- plan and realized artifact digests;
- target-agent identity and target profile digest;
- provider binding and physical instance testimony;
- canonical corpus executions and closures;
- obligation and experience dispositions;
- admitted variance findings;
- cross-target equivalence disposition;
- evaluator identities, policy versions, timestamps, and evidence digests; and
- aggregate disposition with explicit incomplete or unobservable targets.

`ACTIVE` does not imply `PROVED`. A proof can be `SATISFIED`, `NOT_SATISFIED`, or `NOT_OBSERVABLE` without rewriting the underlying testimony.

### Causal realization lineage and “why running” proof

Every admitted physical workload must record enough immutable identity to traverse:

```text
physical workload or process
  -> target realization
  -> parent realization
  -> realization plan and policy
  -> provider binding and requirement
  -> responsibility
  -> scenario
  -> capability registration and bundle
  -> intent
```

The lineage also records the activation cause, actor or workload identity, target profile, policy decision, start time, lease/fencing identity, and any remaining warm-retention window. A workload without a complete chain is not conforming and must not contribute to a `PROVED` disposition.

## Component architecture

```mermaid
flowchart LR
    C["Authorized caller or projected SDK"] --> G["Reference API host"]
    G --> A["Authority and profile registries"]
    G --> CR["Capability registrations"]
    G --> RP["Realization policies"]
    G --> P["Realization planning service"]
    P --> R["Responsibility and provider resolver"]
    P --> X["Projection planner and projectors"]
    P --> D["Admission and policy decisions"]
    P --> S["Immutable plan store"]
    G --> O["Durable realization orchestrator"]
    RP --> O
    O --> T["Target-agent port"]
    T --> L["Local simulation agent"]
    T --> M["Remote realization agent"]
    O --> E["Existing durable execution orchestrator"]
    E --> K["Scenario Kernel and admitted providers"]
    L --> V["Evidence spine"]
    M --> V
    K --> V
    V --> Q["Proof builder"]
    Q --> G
```

### Reuse from the repository

| Existing asset | Reuse |
| --- | --- |
| Capability bundles | Immutable capability/provider/observation input and lineage |
| Release admission | Pattern for named, freshness-bound, trusted gate decisions |
| `DurableExecutionOrchestrator` | Governed invocation, idempotency, leasing/fencing, retry, quarantine, and execution closure |
| Projection IRs and providers | Pattern and implementation substrate for target-neutral planning followed by provider rendering |
| `ToolCapabilityHost` | In-process capability boundary for new planning/proof tooling scenarios |
| Conformance corpus and evidence publication | Shared vectors, observations, and computed release claims |
| In-memory registries/repositories | Conformance fixtures only, not production providers |

### New application components

1. **Authority registry ports** for intent, capability registration, environment profile, realization policy, provider declaration, policy snapshot, and interface authority lookup by immutable digest.
2. **Realization planning service** that validates the request, resolves all aliases, creates per-target graphs, and produces a deterministic plan.
3. **Provider resolution engine** that explains every selection and returns findings instead of silently falling back.
4. **Projection coordinator** that invokes admitted projectors, stages artifacts transactionally, and records digests and provenance.
5. **Durable realization orchestrator** that owns child-target state, idempotency, leases/fencing, rollout, retries, compensation, and eviction.
6. **Target-agent port and protocol** that applies only signed/admitted plans, reports readiness and physical state, and returns trusted testimony.
7. **Evidence repository, causal-lineage index, and proof builder** that preserve immutable events, answer why-running queries, and compute target and aggregate dispositions.
8. **Reference HTTP adapter** that authenticates, derives trusted context, enforces limits, maps problems, and delegates to application services.
9. **API projection capability** that compiles SDA interface authority to an API operation graph, OpenAPI 3.1.2, and generated SDKs.
10. **Capability availability projection** that derives `COLD`, active, and proved availability from registration, policy, target realizations, and evidence without merging their lifecycles.

## First two vertical slices

### Slice 1: one deterministic simulation target

Use the existing generic example capability with concrete input/evidence contracts. Add an admitted intent authority, capability registration, `ON_DEMAND` realization policy, and simulation environment profile.

The demonstration must:

1. show that the capability is `REGISTERED` and initially `COLD` for the target;
2. submit a realization plan request;
3. pin authority, registration, environment, realization-policy, catalog, policy, and projector digests;
4. resolve one deterministic simulator provider;
5. project a runnable target artifact;
6. apply it through the local target-agent port with an explicit activation cause;
7. invoke one scenario through the public execution API;
8. execute the canonical corpus;
9. produce an experience and causal-lineage proof;
10. answer why the physical simulator workload is running;
11. evict active state while preserving registration, plan, and proof;
12. show the registered capability returned to `COLD`; and
13. rehydrate it as a new target realization without changing capability meaning.

Required negative cases are invalid or revoked registration, invalid realization policy, invalid authority, stale plan, unsupported target mechanic, policy denial, conflicting idempotency reuse, provider failure, incomplete causal lineage, unobservable evidence, and failed eviction.

### Slice 2: unchanged authority across heterogeneous targets

Apply the same intent and capability bundle to:

- the deterministic simulation target; and
- one separately hosted target using a different admitted provider profile.

The target profiles and providers may differ. The scenario, obligation, required experience, and canonical corpus remain unchanged. The aggregate proof must identify every admitted variance and compute cross-target experience equivalence. Adding the second target must not require editing capability meaning or the public API contract.

## Delivery plan

Estimates are engineering effort, not calendar commitments. They assume two engineers familiar with the repository, with part-time security/platform review. Work can overlap only after the semantic contracts and lifecycle laws are ratified.

### Phase 0 — restore trustworthy truth and ratify boundaries

**Estimate:** 1 engineer-week

- Resolve the current three `K006C` workspace findings for Android Compose, JavaFX, and SwiftUI implementation metadata.
- Make `npm run test:all` pass from a clean checkout and record source/toolchain digests.
- Ratify the laws, plane boundaries, public resource model, and intent/environment ownership.
- Record independent capability-registration, plan, realization, and derived-availability lifetimes.
- Reserve the Intentional Environment authority and ownership boundary without implementing it.
- Record ADRs for plan-before-apply, realization-policy authority, mandatory causal lineage, one reference host, OpenAPI as projection, and target-agent authority limits.
- Define the initial risk profile and first simulation target.

**Exit:** the repository reference gate is green, and the team has approved the semantic decisions that would otherwise cause rework.

### Phase 1 — authority and deterministic planning core

**Estimate:** 3–5 engineer-weeks

- Add schemas and capability contracts for intent authority, capability registration, realization policy, environment profile, plan request, plan, target resolution, causal lineage, availability, stage evidence, and proof.
- Add workspace ownership and placement rules before adding new top-level authority trees.
- Implement immutable registry ports, in-memory conformance adapters, and one durable closed-manifest filesystem adapter.
- Implement registration/release and alias-to-digest resolution, realization-policy selection, and canonical plan hashing.
- Implement scenario/responsibility graph composition per target.
- Implement explainable provider selection with no silent fallback.
- Bind configurable policy-decision and projector profiles to pinned authority and record their digests in the plan.
- Add compatibility, negative, determinism, and stale-input tests.

**Exit:** one registered capability and selected realization policy produce a schema-admitted, byte-deterministic, per-target plan or explicit governed findings without changing a target.

### Phase 2 — API projection substrate and authenticated reference boundaries

**Estimate:** 4–6 engineer-weeks

- Resolve the existing `http` versus `api` vocabulary inconsistency.
- Add realization and execution interface authority.
- Build the target-neutral API operation graph with `x-sda-*` lineage.
- Project deterministic OpenAPI 3.1.2 under a bounded schema profile.
- Implement the Node reference host, authenticated request context, request limits, and RFC 9457 problem mapping.
- Expose read-only capability registration and derived availability without adding registration mutation to the realization API.
- Expose the generic execution resource over `DurableExecutionOrchestrator` using a public submission DTO that cannot spoof tenant, subject, region, time, or trace lineage.
- Add interface, host, and wire-conformance tests.

**Checkpoint:** the canonical API vocabulary, realization/execution interface authority, public DTO contracts, deterministic operation graph, bounded OpenAPI 3.1.2 projection, and both authenticated API reference hosts are executable. Execution and realization wire boundaries are conforming; production identity, durability, remote-registry, target-agent, apply/prove/evict, packaging, SDK materialization, and publication adapters remain pending.

**Exit:** a real HTTP client can plan work and submit/read a governed execution through stable contracts while the existing orchestrator remains the application core.

### Phase 3 — single-target realization and proof

**Estimate:** 4–6 engineer-weeks

- Implement the durable parent/child realization repository and orchestrator.
- Implement local target-agent, projection, apply, readiness, retry, compensation, and eviction adapters.
- Implement the minimum `ON_DEMAND` policy behavior, explicit activation causes, cold availability projection, and rehydration as a new fenced realization.
- Bind realization to execution and canonical corpus invocation.
- Implement stage testimony, causal-lineage indexing, why-running proof, proof construction, and redacted event/proof reads.
- Run Slice 1 end to end, including the negative cases.
- Add crash/restart, lease expiry, fencing, duplicate suppression, and orphan reconciliation tests.

**Exit:** the simulation north-star demo is repeatable from a clean checkout, returns proof that traces every active workload to intent and activation cause, and shows that eviction returns the still-registered capability to cold availability.

### Phase 4 — remote cross-apply and fleet behavior

**Estimate:** 5–8 engineer-weeks

- Define and admit the target-agent protocol and trust model.
- Add signed plan/artifact verification, target identity, heartbeats, status reconciliation, and evidence return.
- Implement one real remote target adapter.
- Add bounded fan-out, rollout policy, partial-failure handling, replay, and fleet aggregation.
- Run Slice 2 and compute cross-target equivalence.
- Add unreachable, partitioned, stale-agent, compromised-artifact, and partially evicted target vectors.

**Exit:** unchanged intent is realized on two heterogeneous targets, and every divergence is either admitted platform variance or a named conformance finding.

### Phase 5 — projected SDKs and capability-specific interfaces

**Estimate:** 5–8 engineer-weeks

- Generate TypeScript and C# clients first, then Python, Java, and Go without changing authority.
- Add small admitted language-specific runtimes for credentials, tracing, cancellation, retry policy, and problem mapping.
- Run one shared wire corpus through all clients and the real host.
- Publish deterministic SDK manifests, SBOMs, provenance, and package digests.
- Project one friendly capability-specific operation that delegates to the same realization/execution services.
- Prove one additive and one breaking interface evolution.

**Exit:** all five SDKs compile, package, execute the shared corpus, and preserve the same semantic lineage and wire behavior.

### Phase 6 — production pilot hardening

**Estimate:** 6–10+ engineer-weeks, environment-dependent

- Replace in-memory registries and repositories with durable admitted providers.
- Integrate enterprise identity, tenant policy, secrets, quotas, artifact storage, and trusted signing.
- Add deployment, readiness/drain, backup/restore, telemetry, dashboards, alerts, and runbooks.
- Add load, longevity, failure-injection, recovery, and supply-chain tests.
- Set and prove a named workload profile and SLO.
- Add compatibility enforcement, controlled promotion, rollback, revocation, and package publication.
- Implement additional admitted realization-policy modes only with lifecycle, recovery, and causal-lineage conformance scenarios.

**Exit:** the API and target runtime satisfy named security, operability, scale, recovery, and release gates for one production pilot.

### Planning range

| Outcome | Cumulative effort |
| --- | --- |
| Reviewable deterministic plan prototype | 4–6 engineer-weeks |
| Single-target intent-to-proof vertical slice | 12–18 engineer-weeks |
| Remote two-target cross-apply proof | 17–26 engineer-weeks |
| Five-language SDK and cross-apply MVP | 22–34 engineer-weeks |
| Production pilot candidate | 28–44+ engineer-weeks |

These ranges exclude a general marketplace, multi-region federation, disconnected-edge reconciliation, and independently productionized server hosts.

## Work breakdown and ownership seams

| Workstream | Primary output | Natural owner |
| --- | --- | --- |
| Semantic authority | Intent/registration/policy/profile/plan/proof contracts, Intentional Environment boundary, and compatibility laws | SDA architecture and capability governance |
| Planning and resolution | Deterministic graph, provider decisions, plan digest | Control-plane/runtime team |
| Projection | API, artifact, and target projectors with conformance evidence | Projection/tooling team |
| Realization runtime | Durable state, policy activation, availability, rollout, target-agent protocol, reconciliation, rehydration, and eviction | Platform/runtime team |
| Execution | Public submission mapping and durable scenario execution | Runtime/API team |
| Evidence and proof | Evidence store, redaction, causal-lineage index, why-running queries, evaluators, and target/aggregate proof | Assurance/observability team |
| API and SDK | Interface authority, host, OpenAPI, wire corpus, packages | API/developer-experience team |
| Security and operations | Identity, tenancy, policy, signing, limits, SLOs, recovery | Security/platform operations |

Each workstream must deliver authority, implementation, negative tests, observations, and a named admission claim. Code alone is not completion.

## Conformance and release gates

Do not overload `ADMITTED` or `KERNEL_CONFORMANT`. Add separately evidenced gates.

| Gate | Claim |
| --- | --- |
| `INTENT_AUTHORITY_CONFORMANT` | Intent is admitted, stable, capability-bound, and experience-complete |
| `CAPABILITY_REGISTRATION_CONFORMANT` | Registration, releases, lifecycle, ownership, and revocation behavior are admitted and independent of realization |
| `REALIZATION_POLICY_CONFORMANT:<policy>` | Activation, retention, capacity, rehydration, and placement authority is complete, bounded, and digest-pinned |
| `ENVIRONMENT_PROFILE_CONFORMANT:<profile>` | Profile is complete, compatible, policy-admitted, and digest-pinned |
| `REALIZATION_PLAN_CONFORMANT` | Plan is deterministic, complete, source-attributable, and free of unresolved findings |
| `PROVIDER_RESOLUTION_CONFORMANT:<target>` | Every responsibility resolves to exactly one admitted provider or explicitly admitted strategy |
| `PROJECTION_CONFORMANT:<target>` | Artifacts are deterministic, admitted, and equivalent to the plan |
| `TARGET_AGENT_CONFORMANT:<profile>` | Agent verifies authority, applies only permitted mechanics, reconciles safely, and emits trusted testimony |
| `REALIZATION_CONFORMANT:<target>` | Physical state matches the admitted plan and profile |
| `CAUSAL_LINEAGE_CONFORMANT:<target>` | Every active workload traces without gaps to target realization, plan, policy, responsibility, scenario, capability, intent, and activation cause |
| `EXPERIENCE_PROVED:<target>` | Canonical execution evidence satisfies the obligation and promised experience |
| `CROSS_APPLY_CONFORMANT:<target-set>` | Admitted target variance preserves required semantic and experience equivalence |
| `API_PROJECTION_CONFORMANT` | OpenAPI is deterministic, valid, and equivalent to interface authority |
| `API_HOST_CONFORMANT:<profile>` | Host implements identity, limits, resource lifecycle, and problem semantics |
| `WIRE_EQUIVALENCE_CONFORMANT:<language>` | SDK and host preserve the shared wire and semantic corpus |
| `REALIZATION_SECURITY_ACCEPTED` | Tenant isolation, authorization, signing, secret handling, redaction, and supply chain pass |
| `REALIZATION_OPERABILITY_ACCEPTED:<profile>` | SLO, backpressure, recovery, reconciliation, and eviction behavior pass |

Gate evidence must include subject digest, evaluator identity, policy version, disposition, reason codes, observation time, validity/freshness, evidence reference, and evidence digest.

## Verification strategy

### Contract and authority tests

- Valid, invalid, incomplete, conflicting, deprecated, revoked, and unsupported intent/registration/realization-policy/profile instances.
- Every reference resolved from an allowlisted immutable source; no arbitrary remote `$ref` fetching.
- Authority aliases resolved to digests before planning.
- Additive and breaking compatibility vectors.
- Registration state changes never silently mutate historical plan or realization evidence.

### Planning tests

- Byte-identical output for identical pinned inputs.
- Plan digest changes for every material authority, policy, provider, profile, or projector change.
- Registry loading rejects stale documents, invalid self-digests, path traversal, ambiguous aliases, and unadmitted values.
- Configured policy-decision and projector profile selectors resolve exactly or fail without fallback.
- Stable explanation for provider selection and rejection.
- No target-language or provider vocabulary in canonical intent.
- No silent fallback when mechanics or evidence capabilities are missing.
- Realization-policy changes alter the plan digest but never capability meaning.

### Lifecycle and failure tests

- Idempotent plan, apply, execute, retry, and eviction behavior.
- Optimistic versioning, leases, fencing, crash recovery, and duplicate suppression.
- Stale plan, revoked bundle, expired evidence, target drift, and concurrent mutation.
- Provider failure, projection failure, partial apply, failed compensation, unreachable agent, and unobservable proof.
- Aggregate state that accurately represents mixed target outcomes.
- Eviction leaves the capability registered, derives cold availability, and never resurrects the terminal realization record.
- Rehydration creates a new fenced realization with a causal link and activation cause.
- Every active physical workload resolves a complete why-running chain; missing edges fail conformance.

### Security tests

- Caller cannot assert or override trusted tenant, subject, environment, region, time, or trace context.
- Cross-tenant reads are indistinguishable from unknown resources where required.
- Scope separation for plan detail, apply, invocation, evidence, and eviction.
- Bounded payload size, nesting, decompression, schema cost, rate, concurrency, and artifact size.
- Redacted problems and evidence with no stack traces, paths, credentials, or unauthorized provider configuration.
- Signed bundle, plan, artifact, and target-agent identity verification.

### Cross-apply proof

Run one canonical corpus against every target. Compare semantic identities, admitted inputs/outcomes, obligation disposition, required experience, and explicitly admitted variance. Compiling or reaching `ACTIVE` is not cross-apply proof.

## Key risks and controls

| Risk | Consequence | Control |
| --- | --- | --- |
| Nine verbs become nine RPC endpoints | Coupled, chatty, unstable API | Expose durable resources; keep lifecycle stages explicit in plans/events/evidence |
| Description becomes authority | Prompt drift or unauthorized semantic mutation | Store it as a candidate with derivation testimony and require admission |
| Environment profiles become bags of strings | Provider-specific leakage and nondeterministic resolution | Versioned schemas, digests, bounded vocabularies, policy snapshots, negative tests |
| Dynamic provider capacity breaks deterministic plans | Identical intent produces unexplained differences | Separate semantic provider selection from ephemeral instance placement evidence |
| Target agent grows into a second control plane | Meaning and policy diverge at the edge | Agent verifies and applies plans; central/federated authority owns resolution and admission |
| `ACTIVE` is mistaken for success | Deployed mechanics fail the promised experience | Require a separate proof stage and `EXPERIENCE_PROVED` gate |
| Registration and realization lifetimes collapse | Eviction looks like uninstallation and capability-on-demand becomes unsafe | Separate status machines and derive cold availability without mutating history |
| Realization policy leaks into capability meaning | Physical optimization changes portable semantics | Separate digestible authority pinned by plans and evaluated by the runtime |
| Physical workloads lack causal lineage | Operators cannot explain, govern, or safely evict running state | Make why-running lineage an admission gate, not an optional observability feature |
| Realization API absorbs environment composition | The first API becomes an unbounded operating-environment manager | Reserve Intentional Environment authority as a higher composition layer |
| Fleet aggregation hides partial failure | False enterprise-level success | First-class child realizations and explicit aggregate policy/disposition |
| Public DTO reuses internal `ExecutionRequest` | Caller spoofs trusted context | Map a smaller public contract to the canonical request server-side |
| API or OpenAPI becomes canonical | SDA meaning is reduced to transport shapes | Project from interface authority and retain `x-sda-*` lineage and digests |
| In-memory adapters are treated as production-ready | Work or evidence is lost | Label as conformance providers and require durable-provider gates for production |
| Scope expands to Kubernetes/federation too early | Long platform build before semantic proof | Simulation first, one remote adapter second, production substrate only after Slice 2 |

## Team decisions to settle before Phase 1

The recommended choice is listed first.

1. **Intent identity:** add explicit `intent-authority.v1` referenced by the bundle; alternatively use capability identity and purpose temporarily.
2. **Capability registration:** use an independent `REGISTERED -> DEPRECATED -> REVOKED` lifecycle and keep registration mutation out of the realization API.
3. **Realization policy:** admit orthogonal activation, retention, capacity, rehydration, and placement fields rather than one overloaded mode enum.
4. **Slice 1 policy scope:** implement `ON_DEMAND`/explicit activation, cold availability, eviction, and rehydration first; admit other modes only with executable scenarios.
5. **Cold and rehydration semantics:** derive `COLD` from registration, policy, target, and absence of an active realization; create a new realization identity on rehydration rather than reopening an evicted record.
6. **Intentional Environment:** reserve a higher composition authority now and defer its schema and reconciler until after cross-apply closes.
7. **Causal lineage:** make the complete why-running chain a realization admission requirement; choose the operator-facing query projection during API authorization design.
8. **Apply safety:** require an immutable plan digest for production-class profiles; alternatively allow direct inline realization everywhere.
9. **First public product:** realization API backed by an execution API foundation; alternatively release the generic execution API as a separate product first.
10. **First host:** one Node/TypeScript host; alternatively choose C# and accept a new binding to the existing TypeScript application core.
11. **First targets:** deterministic local simulation followed by one remote container/namespace target; select the actual second environment during Phase 0.
12. **Provider selection:** deterministic policy over a pinned provider-catalog snapshot; define which capacity facts may remain apply-time placement concerns.
13. **Fleet semantics:** default to `stop-on-first-unproved-target` for the pilot; define whether later profiles permit best-effort or quorum dispositions.
14. **Proof timing:** automatically run the canonical corpus after realization for the pilot; define when production uses sampling, continuous proof, or an explicit proof request.
15. **Artifact and plan trust:** select signing authority, artifact registry, and target-agent trust root for the remote slice.
16. **Durable production providers:** select execution/realization store, evidence store, bundle/profile/registration registry, identity provider, policy engine, and secret provider before Phase 6.
17. **SDK order:** TypeScript and C# first, then Python, Java, and Go from unchanged authority.
18. **Compatibility policy:** approve API versioning, capability/registration/policy/interface/profile evolution, deprecation window, and evidence retention.

## Definition of done for the first reviewable product

The single-target vertical slice is done only when the team can demonstrate all of the following from a clean checkout:

- one admitted intent and capability authority is submitted without provider-specific mechanics;
- the capability is independently registered and cold before realization;
- one immutable plan pins all material inputs and reproduces byte-for-byte;
- the plan pins the selected realization-policy digest without changing capability meaning;
- one simulation profile resolves a deterministic provider and projection;
- the target agent realizes the plan idempotently and reports physical testimony;
- every active physical workload can answer why it is running through a gap-free causal chain to intent and activation cause;
- a scenario is invoked through the public execution boundary;
- the canonical corpus closes with admitted outcome and obligation evidence;
- the proof traces from intent ID to experience disposition;
- stale, invalid, denied, failed, and unobservable cases fail closed with stable reasons;
- eviction removes active state but retains registration, authority, plan, and proof history;
- post-eviction availability is cold, and rehydration creates a new fenced realization without semantic changes;
- the API description is projected from interface authority; and
- the repository reference gate and all new realization gates pass.

The architecture is ready for the remote cross-apply slice when that demonstration requires no handwritten semantic logic in the HTTP adapter, target agent, generated artifacts, or consumer SDK.

## Suggested team review sequence

1. Confirm the product boundary and non-goals.
2. Ratify the twelve architectural laws.
3. Approve the independent lifetimes, realization policy, why-running lineage, and reserved Intentional Environment boundary.
4. Decide the intent authority and plan/apply contracts.
5. Walk the single-target vertical slice and its failure cases.
6. Confirm component ownership and the first remote target.
7. Approve phase exits and named conformance gates.
8. Re-estimate with named engineers and selected production technologies.

## Recommended outcome

Proceed with the realization API as a resource-oriented control-plane capability, but implement it on top of the execution API and interface-projection foundation already recommended by the repository research.

The smallest credible path is:

```text
admitted intent
  -> registered capability plus realization policy
  -> immutable realization plan
  -> one simulation target
  -> governed execution
  -> experience and why-running proof
  -> eviction to cold availability with retained history
  -> rehydration as a new realization
```

Then cross-apply the unchanged authority to one remote target. Capability-on-demand and a future Intentional Environment become compositions of that proven primitive, not responsibilities smuggled into the first API. Only after that proof should the project broaden into five SDKs, production Kubernetes realization, fleet-scale rollout, description-based authoring, federation, or a marketplace.
