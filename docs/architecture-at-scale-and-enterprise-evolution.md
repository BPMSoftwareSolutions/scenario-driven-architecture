# Scenario-Driven Architecture at scale

## Architecture review and enterprise evolution strategy

**Review date:** 2026-08-09  
**Repository baseline:** `534805d` (`main`)  
**Scope:** canonical authority, projection, five language embodiments, consumer platform, conformance, runtime scale, security, operability, and enterprise ecosystem evolution

## Implementation status — 2026-08-09

This repository now contains an executable enterprise reference path for the architectural boundaries in this review:

- immutable capability bundles use declared RFC 8785 canonicalization, SHA-256 content addresses, provenance/evidence references, and Ed25519 signing/verification;
- tenant-, subject-, environment-, region-, purpose-, idempotency-, and bundle-scoped execution requests are canonical authority;
- an outer orchestration layer deduplicates admission, resolves bound providers, retries failed attempts, quarantines exhaustion, and preserves orchestration testimony without changing the five-step kernel;
- orchestration events cover policy denial, dispatch, attempts, retry, timeout, cancellation, throttling, compensation, waits, artifacts, approvals, duplicate suppression, and quarantine;
- physical execution policy, provider profiles, policy decisions, and environment release admissions have versioned schemas;
- named release-gate composition is executable and tested separately from kernel conformance;
- reference adapters prove the circuit in process, while ports keep registry, repository, policy, provider, telemetry, broker, and durable-store implementations replaceable.

This is not a claim of production-distributed scale. The checked-in runtime adapters are deterministic reference implementations, not a deployed broker/database/workflow engine, multi-region control plane, or SLO certification. Those external provider profiles and workload-class proofs remain the Phase 2–5 deployment work described below.

## Executive assessment

Scenario-Driven Architecture (SDA) has a distinctive and valuable foundation: business capability meaning is expressed once as language-neutral authority, while C#, Node/TypeScript, Python, Java, and Go embody the same small execution law. The repository goes beyond ordinary code generation by attempting to prove semantic shape, execution behavior, origin, telemetry lineage, consumer mechanical sterility, and platform-mechanic closure.

That foundation can support an enterprise capability platform, not merely a polyglot library. At maturity, SDA can compile governed capability authority into signed, observable deployment bundles; deliver the same capability through API, message, CLI, MCP, agent, SDK, or UI interfaces; and route physical work to the runtime best suited to it without moving domain meaning into that runtime.

The present repository is a strong semantic and conformance prototype, but it is not yet a production-distributed platform. Its current proof establishes a five-step in-process execution vector against five fixtures and a local consumer circuit. It does not establish horizontal throughput, durable recovery, broker delivery semantics, multi-tenancy, production identity, authorization, distributed state, regional failover, or SLO attainment.

The recommended strategy is therefore:

1. Preserve the canonical kernel and its strict authority boundaries.
2. Fix projection and evidence integrity before adding platform surface area.
3. Treat one scenario execution as a small, deterministic attempt inside a durable outer execution system.
4. Separate universal semantic conformance from opt-in runtime capability profiles.
5. Use the languages asymmetrically according to their ecosystem strengths.
6. Add enterprise capabilities as admitted ports and profiles, never as hidden consumer code or new kernel semantics.

The target is a governed polyglot control plane plus specialized execution data planes—not five independently growing application frameworks.

## Assessment at a glance

| Dimension | Current position | Enterprise potential | Main condition |
| --- | --- | --- | --- |
| Semantic portability | Strong | Very high | Keep authority canonical and versioned |
| Cross-language kernel equivalence | Promising | High | Make generation and CI hermetic |
| Consumer application projection | Real for C#, Node, Python | High | Add genuine end-to-end profiles and clarify Java/Go status |
| Organizational scale | Strong concept | Very high | Add registry, ownership, compatibility, and policy workflows |
| Runtime horizontal scale | Not demonstrated | High | Externalize state; add queues, idempotency, backpressure, and load tests |
| Durable/long-running execution | Not implemented | High | Put a durable orchestration boundary around the kernel |
| Security and multi-tenancy | Largely absent | High | Add identity, policy, isolation, secrets, and audit authority |
| Operability | Execution testimony exists | High | Export it through OpenTelemetry and define SLOs |
| Supply-chain assurance | Digests are modeled in places | High | Create signed, reproducible authority and runtime bundles |
| Multi-region continuity | Not implemented | Possible | Define consistency, residency, RPO/RTO, and failover models |

## What exists today

### Canonical authority

The language-neutral kernel defines:

- `Scenario = Input + Event + Outcome`;
- a five-step execution vector: admit input, resolve authority, execute authority, admit outcome, resolve disposition;
- governed transitions between scenario outcomes and inputs;
- JSON Schema 2020-12 documents for capabilities, scenarios, execution testimony, consumer authority, platform capabilities, and conformance evidence;
- semantic laws that cannot be expressed structurally in JSON Schema;
- shared fixtures and expectations outside every language implementation.

The key authority is distributed across:

- [`kernel/specification/scenario-kernel.specification.json`](../kernel/specification/scenario-kernel.specification.json)
- [`kernel/contracts/execution/scenario-kernel-execution-vector.json`](../kernel/contracts/execution/scenario-kernel-execution-vector.json)
- [`kernel/contracts/execution/scenario-kernel-data-authority.json`](../kernel/contracts/execution/scenario-kernel-data-authority.json)
- [`kernel/schemas/`](../kernel/schemas/)
- [`kernel/semantic-authority/`](../kernel/semantic-authority/)

The repository currently contains 40 JSON schemas, all declaring the 2020-12 dialect. The prose in `kernel/README.md` that still says draft-07 is stale.

### Language embodiments

All five language manifests are active with `status: IMPLEMENTING`:

| Language | Kernel embodiment | Structural projector | Execution-vector projector | Full consumer application projector |
| --- | --- | --- | --- | --- |
| C# | Yes | Yes | Yes | Yes |
| Node/TypeScript | Yes | Yes | Yes | Yes |
| Python | Yes | Yes | Yes | Yes |
| Java | Yes | Yes | Yes | No |
| Go | Yes | Yes | Yes | No |

This distinction matters. Java and Go have catalog entries for the mandatory consumer mechanics, but the consumer compiler has application projectors only for C#, Node, and Python. The cross-runtime consumer-equivalence test also proves exactly those three targets. “Mechanic profile complete” is therefore not the same fact as “the unchanged consumer authority is projected and runs end to end.”

### Consumer compiler and platform

The consumer layer can currently:

- parse annotated Gherkin;
- compose canonical capability and scenario graphs;
- resolve declared physical mechanics against an admitted platform catalog;
- emit C#, Node, and Python application seams;
- execute a multi-scenario graph;
- evaluate a bounded transformation expression language;
- validate a bounded JSON Schema vocabulary;
- record execution observations;
- deliver JSON through CLI-like interfaces;
- materialize local filesystem artifacts atomically;
- prove one generic consumer fixture across three projected runtimes.

The prohibition on handwritten consumer mechanics is unusually strict. That is an asset when the platform catalog is rich enough: infrastructure behavior is centralized, conformance-tested, and replaceable. It becomes a liability if missing platform mechanics cause teams to encode more and more behavior into an increasingly general transformation DSL. The expression language must remain governed, bounded, costed, and observable.

### Current execution flow

```mermaid
flowchart LR
    A["Canonical capability authority"] --> B["Consumer compiler"]
    B --> C["Projected application seam"]
    C --> D["Admitted consumer platform"]
    D --> E["Scenario Kernel"]
    E --> F["Admit input"]
    F --> G["Resolve event authority"]
    G --> H["Execute event authority"]
    H --> I["Admit outcome"]
    I --> J["Resolve disposition"]
    J --> K["Outcome and execution testimony"]
    E -. "ports" .-> L["Contract validator"]
    E -. "ports" .-> M["Authority resolver"]
    E -. "ports" .-> N["Semantic executor"]
    E -. "ports" .-> O["Execution observer"]
```

This flow is deliberately small and should stay small.

## What the architecture can achieve

### 1. A governed capability compiler

SDA can turn intent, contracts, scenario graphs, transformations, fixtures, interface declarations, and experience conditions into an immutable capability bundle. That bundle can be validated, signed, promoted, deployed, observed, and rolled back as a unit.

This is stronger than generating DTOs or service scaffolding. The architecture can make executable meaning and its evidence travel together.

### 2. Polyglot execution without polyglot semantic drift

One capability can delegate work to different language runtimes while retaining the same scenario identity, contracts, dispositions, and lineage. A Java stream processor, Python model worker, Go operator, Node interface, and C# enterprise service can participate in one governed scenario graph without independently redefining the business flow.

### 3. Multi-interface delivery from one authority

The existing interface vocabulary already anticipates semantic, CLI, HTTP, SDK, UI, MCP, agent, message, and RPC bindings. With admitted delivery profiles, a capability could be exposed through several interfaces while preserving one underlying execution circuit and one set of evidence.

OpenAPI should describe synchronous HTTP interfaces, AsyncAPI should describe broker channels and operations, and CloudEvents should provide the common event envelope. These specifications belong at the interface and transport projection layers, not in the kernel. The [AsyncAPI model](https://www.asyncapi.com/docs/concepts/asyncapi-document/structure) includes channels, operations, messages, security schemes, and correlation identifiers; [CloudEvents](https://cloudevents.io/) provides a common event-description format and SDKs for all five repository languages.

### 4. Regulated and auditable workflows

The distinction between canonical authority, projected code, admitted platform mechanics, and execution testimony is well suited to regulated domains. With signed bundles, immutable audit storage, policy decisions, data classification, and operator approvals, SDA can answer:

- What authority was intended?
- Which exact authority digest executed?
- Which runtime and provider performed each physical mechanic?
- Which input and outcome contracts were enforced?
- Which subject and tenant initiated the work?
- Which policy decisions allowed or denied it?
- Did the observed execution close over the expected scenario circuit?

### 5. An internal enterprise capability marketplace

The platform capability catalog can evolve into a registry of reusable, versioned providers: schema admission, durable workflow, message delivery, model inference, document extraction, payments, identity verification, artifact storage, external observation, policy evaluation, and more. Teams select capabilities by declared requirements and policy; they do not copy integration logic.

### 6. Controlled AI and agent workflows

Python execution authorities can host model inference, retrieval, data science, and evaluation. Node can supply MCP and real-time interaction surfaces. C# or Java can enforce enterprise integration and transaction boundaries. The kernel can surround probabilistic work with deterministic input admission, policy, output admission, evidence collection, and human review.

The architecture should not pretend that model output is deterministic. Instead, model identifier, model version, prompt/template digest, retrieval corpus digest, tool calls, safety-policy result, evaluation score, and approval result should become execution evidence.

### 7. Progressive modernization of legacy estates

Existing Java and .NET systems can be wrapped as admitted execution authorities rather than rewritten. New Go infrastructure and Python AI services can join through the same contracts. The canonical scenario graph becomes the modernization seam, allowing physical providers to change without moving the capability's meaning.

## What “at scale” must mean

Scale is not one property. SDA needs separately proven claims.

### Semantic scale

How many capabilities, scenarios, contracts, versions, providers, and teams can the authority model govern without ambiguity or drift?

The present architecture is well positioned here, but it needs registry, ownership, search, dependency graphs, compatibility checks, deprecation policy, and promotion workflows.

### Runtime scale

How many executions per second, concurrent long-running executions, messages, artifacts, and external calls can the platform handle at a target latency and error budget?

The repository does not currently answer this. No benchmark, workload model, queue, external state store, or autoscaling deployment exists.

### Failure scale

Can work recover correctly from duplicated messages, partial failures, process death, network partitions, provider throttling, expired credentials, timeouts, regional outages, and operator mistakes?

The current in-process loop and in-memory observers cannot provide that guarantee.

### Organizational scale

Can many teams evolve authority and platform providers without a central team becoming a bottleneck or weakening governance?

This requires federated ownership, policy-as-code, review tiers, compatibility automation, and self-service templates.

### Evidence scale

Can execution testimony be retained, queried, sampled, redacted, and correlated economically without putting high-cardinality identifiers into metrics?

Execution IDs belong in traces and logs, not metric labels. Metrics should aggregate over bounded attributes such as capability, scenario, disposition, provider, region, and contract version. OpenTelemetry explicitly enforces metric-cardinality limits and provides APIs across all five languages; its [current language status](https://opentelemetry.io/docs/languages/) should be checked per signal because traces, metrics, and logs do not have identical maturity in every SDK.

## Language strategy: exploit asymmetry

The canonical kernel should remain equivalent across all admitted embodiments. Enterprise adapters and workload roles should not be forced into symmetry.

| Language | Best SDA roles | Ecosystem leverage | Avoid making it |
| --- | --- | --- | --- |
| C# / .NET | Control-plane services, enterprise APIs, identity-heavy integrations, durable hosts, Microsoft estate adapters | .NET 10 is an active LTS release through November 2028; Aspire can model and observe multi-language distributed applications | The hidden semantic source just because it is the reference implementation |
| Java | High-throughput integration services, event streaming, regulated back-office systems, JVM estate adapters | Spring/Quarkus, Kafka ecosystem, mature diagnostics, and Java 21+ virtual threads for high-throughput blocking-style services | A second control plane with Java-specific business meaning |
| Node / TypeScript | Projection tooling, API/BFF, webhooks, MCP/agent interfaces, real-time and I/O-heavy delivery | Fast iteration, type-rich generation, broad web protocol ecosystem, native async I/O | A CPU-heavy transformation or model-compute worker on the event loop |
| Python | AI/ML, data processing, document intelligence, experimentation, evaluation, specialized semantic executors | PyTorch and the scientific/AI ecosystem; direct access to GPU and model tooling | The universal low-latency transaction host or an untyped policy escape hatch |
| Go | Kubernetes operator, edge gateway, high-concurrency network adapter, lightweight worker, platform agent | Goroutines, small operational surface, strong cloud-native tooling, container-aware runtime behavior | A feature-rich domain application framework that duplicates Java/.NET ecosystems |

### C# / .NET

The repository already uses .NET 10. That aligns with the official [.NET support policy](https://dotnet.microsoft.com/en-us/platform/support/policy/dotnet-core), which lists .NET 10 as an active LTS release. C# is the natural first control-plane host because it is the reference embodiment and has strong enterprise identity, API, cloud, and integration libraries.

[Aspire](https://learn.microsoft.com/en-us/dotnet/aspire/get-started/aspire-overview) is relevant for developer orchestration and topology because it now models multi-language workloads, databases, queues, caches, and containers. It is not the production runtime and should not become canonical authority.

Recommended profiles:

- `sda-control-plane-host`
- `sda-enterprise-api-host`
- `sda-identity-policy-adapter`
- `sda-durable-workflow-client`
- `sda-microsoft-ecosystem-connectors`

### Java

Java should own stream-heavy and enterprise-integration workloads where the JVM ecosystem is already an organizational asset. [Virtual threads](https://openjdk.org/jeps/444) make a thread-per-request style viable for many high-throughput I/O workloads, while current Spring Boot remains compatible with modern JDKs and provides a large production ecosystem. Quarkus is an alternative when startup and memory profile justify native-image constraints.

Recommended profiles:

- `sda-stream-processing-worker`
- `sda-jvm-enterprise-connector`
- `sda-high-throughput-api-host`
- `sda-transactional-outbox-provider`

The present Java project is dependency-free and intentionally small. Enterprise use should add dependencies in separate adapter modules rather than importing Spring or Kafka into the kernel embodiment.

### Node / TypeScript

Node is already the projection-tool implementation and the most complete interface platform in the repository, including an external HTTPS observation port and query CLI. It is well suited to I/O concurrency and interface delivery. CPU-bound transformations should be delegated to workers or other services; Node's own documentation distinguishes process clustering from worker threads for parallel work.

The current environment and type dependency target Node 20. Node 20 reached end of life on 2026-03-24; the official [Node release table](https://nodejs.org/en/about/previous-releases) recommends production use of supported LTS lines. Move the build and runtime matrix to Node 24 LTS or another supported organizational baseline immediately.

Recommended profiles:

- `sda-projection-toolchain`
- `sda-http-webhook-gateway`
- `sda-mcp-agent-interface`
- `sda-realtime-interface`
- `sda-web-bff`

### Python

Python should be the preferred host for AI, statistical, document, and data-science mechanics. [PyTorch](https://docs.pytorch.org/docs/stable/) supplies CPU/GPU tensor and distributed capabilities, while the broader Python ecosystem shortens the path from exploration to governed execution authority.

Keep Python boundaries strongly typed and schema-admitted. Scale CPU and GPU work using separate processes, containers, queues, and accelerator-aware schedulers rather than assuming one async interpreter process is the scaling unit.

Recommended profiles:

- `sda-ai-inference-worker`
- `sda-document-intelligence-worker`
- `sda-data-quality-worker`
- `sda-model-evaluation-worker`
- `sda-retrieval-provider`

### Go

Go is the natural platform-agent and Kubernetes-operator language. The [Kubernetes operator pattern](https://kubernetes.io/docs/concepts/extend-kubernetes/operator/) is a direct match for reconciling declared SDA deployments to actual runtime resources. Go's concurrency model and container-aware `GOMAXPROCS` behavior make it attractive for lightweight network and queue workers; the [Go container-runtime guidance](https://go.dev/blog/container-aware-gomaxprocs) explains the tail-latency motivation.

Recommended profiles:

- `sda-kubernetes-operator`
- `sda-execution-dispatcher`
- `sda-edge-gateway`
- `sda-high-concurrency-adapter`
- `sda-platform-agent`

## Target enterprise architecture

The target separates authoring and admission from runtime execution.

```mermaid
flowchart TB
    subgraph CP["SDA control plane"]
        A["Authority authoring and review"]
        B["Schema and compatibility registry"]
        C["Compiler and projectors"]
        D["Conformance and policy admission"]
        E["Signed capability bundle registry"]
        F["Deployment and rollout controller"]
        A --> B --> C --> D --> E --> F
    end

    subgraph DP["SDA execution data plane"]
        G["API / message / MCP / CLI gateways"]
        H["Execution dispatcher"]
        I["Durable scenario orchestrator"]
        J["C# enterprise workers"]
        K["Java stream and integration workers"]
        L["Node interface workers"]
        M["Python AI and data workers"]
        N["Go platform and edge workers"]
        O["Execution state and idempotency store"]
        P["Artifact and evidence store"]
        Q["Event broker"]
        G --> H --> I
        I --> Q
        Q --> J
        Q --> K
        Q --> L
        Q --> M
        Q --> N
        I <--> O
        J --> P
        K --> P
        L --> P
        M --> P
        N --> P
    end

    E --> G
    F --> DP
    DP --> R["OpenTelemetry collectors"]
    DP --> S["Policy decision point"]
    DP --> T["Workload identity and secrets"]
```

### Control plane responsibilities

The control plane should:

- assign stable ownership to capabilities, contracts, schemas, and providers;
- compile source authority into an immutable bundle;
- calculate canonical digests;
- validate semantic laws and compatibility;
- resolve required platform mechanics by deployment environment;
- run cross-language and profile conformance;
- evaluate organizational policy;
- attach provenance, SBOMs, signatures, and approvals;
- promote bundles through environments;
- support canary, rollback, and deprecation;
- publish searchable documentation and dependency graphs.

It should not execute domain workloads or become a synchronous dependency of every scenario step. Runtime gateways should operate from cached, immutable admitted bundles.

### Data plane responsibilities

The data plane should:

- authenticate callers and workloads;
- authorize capability, scenario, provider, and data access;
- create or deduplicate execution requests;
- dispatch by admitted provider profile, tenant, region, and workload class;
- persist execution state and checkpoints;
- apply timeout, retry, backoff, circuit-breaker, and compensation authority;
- enforce input and outcome contracts;
- maintain parent/root lineage across asynchronous boundaries;
- materialize artifacts safely;
- emit correlated traces, metrics, logs, and audit events;
- resume work after process or infrastructure failure.

## The enterprise execution model

### Keep the kernel atomic

Do not split the five kernel steps into five independently deployed microservices. The network, storage, and coordination cost would overwhelm the value of such a small semantic circuit and introduce failure modes between every semantic step.

Treat the kernel as an in-process library inside a worker. One kernel invocation is one **scenario attempt**. A durable outer orchestrator coordinates attempts and transitions.

### Add an execution envelope outside the kernel

The core `Scenario` law should remain small. Enterprise concerns belong in a versioned outer envelope, for example:

```json
{
  "envelopeType": "sda-execution-request.v1",
  "executionId": "...",
  "rootExecutionId": "...",
  "parentExecutionId": null,
  "capabilityId": "...",
  "capabilityBundleDigest": "sha256:...",
  "kernelSpecification": "scenario-kernel.v1",
  "scenarioId": "...",
  "tenantId": "...",
  "subject": { "type": "workload", "id": "..." },
  "idempotencyKey": "...",
  "deadline": "...",
  "dataClassification": ["internal"],
  "traceContext": { "traceparent": "...", "tracestate": "..." },
  "inputContract": { "id": "...", "version": "...", "digest": "sha256:..." },
  "input": {}
}
```

This avoids polluting canonical scenario meaning with deployment, tenancy, or transport concepts while making every production execution self-describing.

### Durable state machine

A production execution record needs states beyond the four scenario dispositions. Recommended control-plane states include:

```text
REQUESTED → ADMITTED → DISPATCHED → RUNNING
          → WAITING_RETRY
          → WAITING_EXTERNAL
          → WAITING_APPROVAL
          → COMPENSATING
          → SUCCEEDED | REJECTED | FAILED | CANCELLED | TIMED_OUT
```

These are orchestration states, not replacements for kernel dispositions.

A durable workflow engine can supply crash recovery for long-running work. Temporal, for example, documents resumption after process, network, and infrastructure failures in its [durable execution model](https://docs.temporal.io/). SDA should define a `durable-orchestration` platform profile so Temporal, cloud workflow services, or another engine can be admitted without making one product canonical.

### Delivery semantics

Assume at-least-once delivery at network and broker boundaries. Require:

- a stable execution ID and idempotency key;
- an inbox/deduplication record before side effects;
- an outbox or transactional event publication boundary;
- provider-specific idempotency tokens for external APIs;
- replay-safe artifact writes;
- deterministic retry classification;
- poison-message quarantine and operator replay;
- bounded attempts and a terminal failure policy.

Do not claim universal exactly-once execution. Kafka's own [design documentation](https://kafka.apache.org/41/design/design/) explains that transactional producer/consumer coordination can provide exactly-once processing in a Kafka boundary, but external side effects still require cooperation from the destination. SDA should promise **effectively-once business effects where explicitly proven**, not exactly-once transport everywhere.

### Retry and compensation authority

Retry is currently forbidden in projected seams and correctly belongs in the platform. Add canonical physical policy authority with fields such as:

- maximum attempts;
- initial and maximum delay;
- backoff and jitter strategy;
- retryable failure codes;
- per-attempt and total deadlines;
- circuit-breaker policy;
- rate-limit classification;
- compensation scenario reference;
- manual-intervention escalation.

This authority is operational, not business meaning. A business decision such as “refund after failed fulfillment” remains a scenario. A transport retry after `503` remains platform policy.

### Backpressure and autoscaling

Scale worker pools from the work signal that drives saturation: queue depth, oldest-message age, active executions, external-provider concurrency, GPU utilization, or latency—not CPU alone. Kubernetes HPA supports resource, custom, external, and multiple metrics through `autoscaling/v2`; see the official [Horizontal Pod Autoscaling documentation](https://kubernetes.io/docs/concepts/workloads/autoscaling/horizontal-pod-autoscale/).

Every provider profile should declare:

- concurrency model;
- maximum in-flight work per replica;
- queue partition key;
- ordering requirement;
- resource class (CPU, memory, GPU, I/O);
- autoscaling signal and target;
- drain and shutdown behavior;
- maximum payload and artifact size.

## Contracts, schemas, and compatibility

### Advertise real schema support

The canonical schema family uses JSON Schema 2020-12, whose current published specification is documented at [json-schema.org](https://json-schema.org/draft/2020-12). Runtime contract adapters currently implement bounded subsets:

- Node platform validation supports only a small object/string vocabulary;
- Java supports `type`, `required`, `properties`, `additionalProperties`, `minLength`, and `items`;
- Go implements a similarly bounded subset;
- C# and Python support a larger but still incomplete vocabulary.

Failing closed on unsupported keywords is correct. Calling these adapters “JSON Schema 2020-12 validators” without a vocabulary qualifier would be misleading.

Choose one of two enterprise approaches:

1. Use mature full-dialect validators in every full consumer host; or
2. Publish an explicit `sda-contract-vocabulary.v1` meta-schema and conformance suite, then reject contracts outside that vocabulary before projection.

The second option gives better cross-language determinism. Add full JSON Schema only where a profile explicitly requires it.

### Canonicalization

Property sorting alone is not a complete cross-language canonicalization specification. Number formatting, Unicode, negative zero, and duplicate-key handling can change digests. Adopt a named standard such as [RFC 8785 JSON Canonicalization Scheme](https://www.rfc-editor.org/info/rfc8785/), or define and test an equally precise SDA canonical form.

Every digest should state:

- canonicalization algorithm and version;
- hash algorithm;
- media type;
- included and excluded fields;
- whether referenced documents are embedded or independently hashed.

### Compatibility policy

The intended workspace shape mentions `compatibility-policy.json`, but no such authority exists. Add automated classifications:

- backward compatible;
- forward compatible;
- fully compatible;
- breaking;
- behaviorally changed without structural break;
- security-policy incompatible.

Compatibility must cover more than schemas:

- scenario and transition graph changes;
- disposition changes;
- transformation authority changes;
- provider requirement changes;
- telemetry contract changes;
- interface changes;
- retention and data-classification changes.

Breaking changes require a new major authority version and side-by-side rollout. A deployment must pin a complete bundle digest; “latest” cannot be an execution-time authority.

### Transport projections

Use different projections for different needs:

- JSON Schema 2020-12 for canonical documents and external JSON contracts;
- OpenAPI for synchronous HTTP delivery;
- AsyncAPI plus CloudEvents for messages and events;
- Protocol Buffers/gRPC for high-throughput internal RPC where justified.

gRPC officially supports all five repository languages and is designed for polyglot, low-latency systems; see the [supported languages](https://grpc.io/docs/languages/) and [gRPC architecture overview](https://grpc.io/about/). A Protobuf projection must prove round-trip equivalence to canonical authority. Protobuf must not become a competing semantic source.

## Security, privacy, and governance

### Identity

Use OIDC/OAuth for people and client applications. Use platform workload identity for services. In heterogeneous or multi-cloud environments, SPIFFE provides standardized, short-lived workload identities and a stable [Workload API](https://spiffe.io/docs/latest/spiffe-specs/spiffe_workload_api/).

Execution evidence should record the authenticated subject and workload identity, but not bearer credentials.

### Authorization and policy

Add a policy-decision port at:

- bundle admission;
- deployment promotion;
- interface invocation;
- scenario admission;
- provider resolution;
- artifact read/write;
- operator replay and compensation.

Policy inputs include tenant, subject, capability, scenario, provider, environment, region, data classification, purpose, and time. OPA is a reasonable implementation candidate because it separates policy decisions from enforcement and evaluates structured data; see the [OPA documentation](https://www.openpolicyagent.org/docs). OPA should be one admitted provider, not the definition of SDA policy.

### Multi-tenancy

Tenant context must be immutable across one root execution and propagated to every child, artifact, message, trace, and audit event. Enforce:

- tenant-scoped authorization;
- tenant-aware partitioning and quotas;
- data and encryption-key isolation;
- per-tenant concurrency and cost limits;
- tenant-aware artifact paths that cannot be caller-controlled;
- configurable regional residency;
- deletion and legal-hold workflows.

Do not put raw tenant IDs into globally visible metric labels when that creates cardinality or privacy risk.

### Secrets

Canonical authority may refer to a secret by logical name and required capability; it must never carry secret material. Workers resolve secrets at execution time through workload identity, use short-lived credentials where possible, and redact all secret-bearing fields from evidence.

### Supply chain

An admitted bundle should contain or reference:

- source revision;
- authority and schema digests;
- projector version and digest;
- toolchain image digests;
- generated artifact digests;
- dependency lockfiles and SBOMs;
- conformance results;
- policy decision and approvals;
- container image digest;
- signature and provenance.

Sign both OCI images and authority bundles. Sigstore Cosign supports identity-based signing, verification, and attestations; see its [signing](https://docs.sigstore.dev/cosign/signing/signing_with_containers/) and [verification](https://docs.sigstore.dev/cosign/verifying/verify/) documentation.

## Observability and evidence

### Preserve execution testimony

The mandatory observer port is one of the repository's strongest choices. Expand it rather than replacing it with ordinary logs.

Recommended mapping:

| SDA identity | OpenTelemetry representation |
| --- | --- |
| Root execution | Trace |
| Scenario execution attempt | Span |
| Five kernel steps | Child spans or structured span events |
| Provider call | Client/producer/consumer span |
| Scenario disposition | Span status plus bounded attribute |
| Authority bundle digest | Resource or span attribute |
| Artifact reference | Span event/link, not content |

OpenTelemetry is vendor-neutral and supplies traces, metrics, and logs through a common collector architecture; see its [documentation](https://opentelemetry.io/docs/). Keep the SDA observation schema as canonical execution evidence and provide an OTel exporter adapter.

### Extend the observation taxonomy

The current status vocabulary contains `observed`, `admission-rejected`, and `execution-failed`. Enterprise execution also needs versioned evidence for:

- authority-resolution failure;
- policy denial;
- cancellation;
- timeout;
- retry scheduled and attempt number;
- provider throttling;
- compensation started/completed/failed;
- external wait and resume;
- duplicate suppressed;
- artifact materialized;
- approval requested/decided.

Not all belong in the five-step observation schema. Use an outer orchestration-event schema and retain the kernel observation as the inner proof.

### Minimum metrics

Bounded operational metrics should include:

- execution request, completion, rejection, failure, timeout, and cancellation counts;
- scenario and provider duration histograms;
- active and waiting executions;
- queue depth and oldest-message age;
- retries, exhausted retries, deduplications, and compensations;
- contract rejections by contract version and reason code;
- execution-closure defects;
- policy denials;
- artifact bytes and materialization failures;
- provider saturation and circuit state;
- bundle admission and rollout failures.

### Suggested initial SLOs

These are starting targets to validate with product requirements, not claims about the current repository:

| Service | Suggested initial objective |
| --- | --- |
| Execution admission API | 99.95% availability; p95 under 150 ms excluding payload upload |
| Dispatch from admitted request | 99% under 2 seconds for normal priority |
| Execution evidence durability | 99.999% accepted evidence retained after acknowledgement |
| Duplicate business effects | Fewer than 1 per 10 million idempotent operations, with zero tolerated for financial ledgers |
| Bundle admission | Deterministic result for identical inputs across supported build platforms |
| Recovery | RPO 0 for acknowledged execution state; initial RTO under 30 minutes per region |

## Conformance must evolve into named gates

Do not overload `ADMITTED` with every possible quality. Publish separate facts and a final environment-specific release decision.

| Gate | What it proves |
| --- | --- |
| `KERNEL_CONFORMANT` | Canonical types, five-step behavior, authority use, and inner execution closure |
| `PROJECTION_CONFORMANT` | Generated structural and execution artifacts reproduce the authority |
| `CONSUMER_HOST_CONFORMANT` | An unchanged consumer bundle projects and executes end to end in that language |
| `PROFILE_CONFORMANT:<profile>` | A specialized provider supplies the declared mechanics and NFRs |
| `COMPATIBILITY_ACCEPTED` | Authority changes satisfy the declared evolution policy |
| `SECURITY_ACCEPTED` | Identity, policy, secrets, isolation, dependency, and image controls pass |
| `OPERABILITY_ACCEPTED` | Health, telemetry, runbooks, alerting, and rollback are proven |
| `SCALE_ACCEPTED:<class>` | A named workload model meets latency, throughput, saturation, and recovery targets |
| `DR_ACCEPTED:<region-set>` | Failover meets declared RPO/RTO and data-residency constraints |
| `RELEASE_ADMITTED:<environment>` | Required gates for that environment are current and signed |

This permits a Python AI worker to be kernel- and AI-profile conformant without pretending it is a full HTTP control-plane host. It also permits C#, Node, and Python to remain full consumer hosts while Java and Go specialize until full consumer projectors genuinely exist.

### Hermetic evidence

Conformance cannot depend on whichever tools happen to be on a developer's `PATH`. Build a pinned CI matrix or toolchain container containing:

- .NET SDK 10;
- Node 24 LTS and locked npm dependencies;
- a supported Python and locked build/test dependencies;
- an explicitly selected JDK and Maven version;
- Go 1.26.x;
- projector tooling;
- OS/architecture metadata.

Every report must include source commit, dirty-worktree flag, toolchain versions, platform, authority input digest, projector digest, start/end time, and test result. Absolute local paths must not be part of portable evidence.

## Current findings

### F1 — Structural projection is broken against current authority (`release blocker`)

`npm run test:projection` fails before conformance evaluation because `capability.schema.json` now references `promised-experience.schema.json`, but the C# structural projector has no registered projected type for it. The current checked-in authority therefore cannot be regenerated successfully across the advertised target set.

This is the highest-priority defect because regenerability is a core architectural claim.

### F2 — The verification surface is fragmented and non-hermetic (`high`)

The root `npm test` command runs kernel tests only. It does not run structural projection, execution projection, consumer projection, or all language-native checks. There is no checked-in CI workflow or containerized toolchain.

On the review machine:

- `npm test` passed 53 tests and skipped 2 Java checks because no JDK was on `PATH`;
- structural projection failed on the promised-experience type;
- execution projection passed behavior for C#, Node, Go, and Python, but Java could not run and Python failed strict type checking with 11 errors;
- execution closure passed C#, Node, and Python and failed Java solely because `javac` was unavailable;
- the consumer-platform observation passed C#, Go, Node, and Python and could not prove Java.

A commit message or README table cannot replace a current, hermetic release gate.

### F3 — Documentation and checked-in reports make conflicting availability claims (`high`)

At the reviewed baseline, the README said all five kernels were `ADMITTED` and all five consumer platforms were `COMPLETE`, while the checked-in per-language reports marked only Go and Node admitted. This review corrects that top-level table to report implementation scope instead of unsupported universal availability. The reports remain environment snapshots generated under different local toolchain availability. The Node README still says `DECLARED`, even though its binding is `IMPLEMENTING` and its runtime passes current behavioral tests. Kernel prose says draft-07 while all 40 schemas declare 2020-12.

Availability must be generated from current signed CI evidence or omitted from hand-authored prose.

### F4 — Consumer parity is broader in the catalog than in end-to-end proof (`high`)

The consumer compiler emits C#, Node, and Python applications. Java and Go have platform mechanic providers but no consumer application projectors. The cross-runtime equivalence test explicitly covers three runtimes.

Introduce the separate `CONSUMER_HOST_CONFORMANT` gate and either build Java/Go projectors or stop presenting platform-mechanic resolution as equivalent to unchanged consumer projection.

### F5 — Runtime providers are local process adapters (`high`)

Authority maps, execution observations, and scenario traversal are in memory. Durable materialization means an atomic local filesystem rename. There is no execution database, object store, broker, workflow engine, distributed lock, idempotency store, outbox, or dead-letter/replay mechanism.

This is appropriate for a proof but sets the current runtime scale ceiling at one process/filesystem failure domain.

### F6 — Enterprise identity, authorization, tenancy, and secrets are absent (`high`)

The canonical execution and observation schemas carry lineage but not authenticated subject, tenant, policy decision, workload identity, purpose, data classification, or environment. The one external HTTP adapter uses HTTPS and an allowed-host check, which is useful SSRF reduction but not an enterprise security model.

### F7 — Failure and cancellation semantics are incomplete (`high`)

The conformance corpus explicitly records `RESOLUTION_FAILURE_DISPOSITION_UNSPECIFIED`. Authority resolution errors propagate without a scenario disposition or step observation. Cancellation is deliberately propagated and not represented by the current expectation shape. Timeout, throttling, retry, duplicate, and compensation semantics are also undefined.

Resolve this at the canonical law and outer orchestration levels before distributed execution.

### F8 — Contract and canonicalization equivalence is narrower than the schema branding suggests (`medium`)

Runtime validators implement different bounded JSON Schema vocabularies. Canonical JSON implementations differ by language and are not tied to a named canonicalization standard. These differences will affect cross-language digests, signatures, cache keys, and contract behavior on complex schemas.

### F9 — Version and provenance fields are optional or unpopulated (`medium`)

Language manifests do not populate `implementationVersion` or `implementationDigest`. There is no complete capability-bundle version, compatibility authority, provider dependency constraint, or signed release manifest. The specification instance identifies `scenario-kernel.v1`, while the execution vector separately embeds `1.0.0`; the version relationship needs one policy.

### F10 — The proof corpus is too small for production claims (`medium`)

Five kernel vectors and one generic two-scenario consumer capability prove the basic law, not scale or ecosystem behavior. Missing suites include concurrency, fuzz/property testing, schema vocabulary, large documents, deep graphs, cycles, retries, cancellation, corrupt artifacts, duplicate messages, partial provider failures, security policy, tenancy, and rolling-version compatibility.

### F11 — The transformation DSL needs governance (`medium`)

The semantic transformation vocabulary already includes maps, filters, conditionals, formatting, hashing, parsing, variables, and collection operations. It is approaching a general programming language. Add static type checking, cost limits, maximum depth/cardinality, deterministic semantics, versioning, and security review. Domain algorithms that need unbounded computation belong in admitted execution authorities, not increasingly clever JSON expressions.

## Evolution roadmap

### Phase 0 — Restore trustworthy truth (0–30 days)

Deliver:

- fix `promised-experience` structural projection for all five targets;
- fix Python strict typing;
- run Java with a pinned JDK;
- move Node to a supported LTS baseline;
- add one `test:all` command that runs schema, governance, structural projection, execution projection, execution closure, consumer projection, and all native suites;
- add a five-language CI matrix with locked toolchains and caches;
- prevent generated tests from deleting checked-in targets when one toolchain is unavailable;
- regenerate reports only in CI and attach toolchain/provenance metadata;
- derive the README status table from current evidence;
- correct stale Node and JSON Schema documentation;
- decide whether Java/Go are full consumer hosts or specialized profiles.

Exit criteria:

- a clean checkout passes `test:all` in the reference CI image;
- a second independent run produces the same generated source digests;
- all advertised status claims point to current evidence;
- no required gate is skipped.

### Phase 1 — Versioned capability bundles (30–90 days)

Deliver:

- `sda-capability-bundle.v1` with embedded/reference digests;
- compatibility and deprecation authority;
- RFC 8785 or an equally precise canonicalization contract;
- an explicit supported contract vocabulary and cross-language suite;
- typed error/problem authority with stable reason codes;
- execution-request and orchestration-event envelopes;
- provider profiles and environment constraints;
- ownership, lifecycle, and data-classification metadata;
- OCI packaging, SBOM, provenance, and signatures;
- registry APIs for search, resolve, promote, revoke, and rollback.

Exit criteria:

- executions pin one immutable bundle digest;
- breaking changes are rejected or versioned automatically;
- bundles verify offline from signatures and included evidence;
- identical authority produces identical canonical digests in all five languages.

### Phase 2 — Production single-region runtime (60–180 days)

Deliver:

- durable execution-state store;
- idempotency/inbox and outbox mechanics;
- broker-backed dispatch with CloudEvents envelopes;
- durable orchestration provider profile;
- object-storage artifact provider;
- retry, deadline, circuit-breaker, and compensation authority;
- OIDC/workload identity, policy-decision, secrets, and tenant context;
- OpenTelemetry exporters and SLO dashboards;
- health, readiness, graceful drain, replay, quarantine, and operator tooling;
- Kubernetes deployment profiles and queue-driven autoscaling.

Start with two full hosts—C# and Node or C# and Java—plus Python and Go specialized workers. Add full-host targets only where product demand justifies their maintenance cost.

Exit criteria:

- acknowledged work survives worker and node loss;
- duplicate delivery does not duplicate proven idempotent effects;
- a provider outage exercises retry, circuit, quarantine, and replay runbooks;
- tenant isolation and policy decisions are tested end to end;
- the target workload meets its initial SLO under a 2x safety margin.

### Phase 3 — Ecosystem specialization (90–270 days)

Deliver:

- C# enterprise API, identity, and Microsoft integration packs;
- Java Kafka/streaming, database, and enterprise connector packs;
- Node HTTP/webhook/MCP/realtime interface packs;
- Python AI/model/retrieval/evaluation packs;
- Go Kubernetes operator, dispatcher, and edge packs;
- gRPC and AsyncAPI projectors with round-trip conformance;
- capability-profile certification kits for third-party providers.

Exit criteria:

- a realistic enterprise capability crosses at least three specialized language providers while preserving bundle, contract, tenant, trace, and execution lineage;
- no domain decision exists in an infrastructure adapter;
- each profile has load, failure, security, and upgrade evidence.

### Phase 4 — Scale and resilience certification (180–360 days)

Define named workload classes, for example:

- `INTERACTIVE_SMALL`: small JSON, sub-second, synchronous;
- `ASYNC_STANDARD`: seconds/minutes, queued, retryable;
- `ARTIFACT_HEAVY`: large documents and object storage;
- `AI_ACCELERATED`: GPU, expensive, quota-controlled;
- `STREAM_HIGH_RATE`: partitioned event flow;
- `LONG_RUNNING`: hours/days with external waits and approvals.

For each class, publish:

- payload and graph limits;
- throughput and concurrency target;
- p50/p95/p99 latency;
- saturation point;
- cost per 1,000 executions;
- failure/recovery behavior;
- scaling lag;
- evidence volume;
- supported provider profiles.

Run steady-state, burst, soak, chaos, rolling-upgrade, broker-loss, database-failover, and dependency-throttling tests. A scale claim is valid only for the workload class and version actually tested.

### Phase 5 — Multi-region and federation (after single-region maturity)

Deliver:

- home-region and residency authority;
- globally unique, sortable execution identifiers;
- replicated bundle and policy registries;
- region-local dispatch and evidence buffering;
- explicit active/passive or active/active execution policy;
- conflict and duplicate suppression across failover;
- federated workload trust;
- tested RPO/RTO and regional evacuation.

Do not begin with active/active execution for every capability. Many enterprise workflows are better served by deterministic home-region routing plus tested failover.

## Recommended architecture decisions

Record the following ADRs before implementing Phase 1 and Phase 2:

1. Kernel boundary versus enterprise execution envelope.
2. Meaning of kernel, projection, host, profile, scale, and release admission.
3. Capability-bundle format, canonicalization, hashing, and signing.
4. Authority and schema compatibility policy.
5. Durable orchestration provider abstraction.
6. At-least-once delivery, idempotency, inbox, and outbox standard.
7. Retry, timeout, cancellation, and compensation semantics.
8. Identity, tenant propagation, policy, and secret references.
9. OpenTelemetry mapping and evidence-retention policy.
10. Full consumer host versus specialized worker language profiles.
11. Transformation DSL scope, type system, cost model, and sandbox.
12. Multi-region consistency and residency model.

## Guardrails

- Do not turn the kernel into a workflow engine.
- Do not deploy the five kernel steps as separate services.
- Do not make C#, Java, Node, Python, or Go the semantic authority.
- Do not require every enterprise connector in all five languages.
- Do not equate a catalog entry with an end-to-end production proof.
- Do not claim exactly-once effects without destination-specific evidence.
- Do not allow projected seams to accumulate retries, policy, serialization, or routing.
- Do not allow the transformation DSL to become an unbounded application language.
- Do not put mutable endpoints, credentials, or “latest” references into immutable authority.
- Do not publish availability status from a developer workstation snapshot.
- Do not put execution IDs, user IDs, or unbounded tenant IDs into metric labels.
- Do not scale before defining the workload and success criteria.

## Recommended north-star demonstration

Build one realistic capability that proves the complete direction:

1. A user invokes an HTTP or MCP interface through Node.
2. The gateway authenticates the subject and creates a tenant-scoped execution request.
3. A C# control-plane host admits the signed capability bundle and policy.
4. A durable orchestrator dispatches document intelligence to Python.
5. A Java worker consumes a stream or performs a transactional enterprise integration.
6. A Go platform worker materializes or reconciles a cloud resource.
7. Outcomes return through admitted contracts and transitions.
8. Artifacts land in object storage with content digests and lineage.
9. OpenTelemetry shows one root trace across every runtime.
10. Killing any worker causes safe resumption without duplicating proven side effects.
11. The same bundle is replayed in a conformance environment and produces equivalent admitted outcomes where the authority is deterministic.

This demonstration would make the architecture's value tangible: one governed capability, five specialized ecosystems, no duplicated domain authority, durable execution, and inspectable proof.

## Conclusion

SDA's strongest idea is not “write the same kernel in five languages.” It is that business capability meaning, runtime mechanics, and proof can be separated and governed independently.

At enterprise scale, the canonical authority becomes a control-plane asset; projected seams become replaceable bindings; language runtimes become specialized providers; and execution testimony becomes operational and audit evidence. The existing repository already contains the beginnings of all four concepts.

The immediate priority is truth: restore deterministic projection, hermetic conformance, and accurate status reporting. The next priority is durability: an outer execution envelope, persistent state, idempotent dispatch, identity, policy, and OpenTelemetry. Once those are in place, the five-language architecture can evolve into a credible enterprise capability platform without sacrificing the small kernel law that makes it coherent.

## Primary external references

- [JSON Schema Draft 2020-12](https://json-schema.org/draft/2020-12)
- [RFC 8785 — JSON Canonicalization Scheme](https://www.rfc-editor.org/info/rfc8785/)
- [CloudEvents](https://cloudevents.io/)
- [AsyncAPI event-driven architecture concepts](https://www.asyncapi.com/docs/tutorials/getting-started/event-driven-architectures)
- [gRPC supported languages](https://grpc.io/docs/languages/)
- [OpenTelemetry language APIs and SDK status](https://opentelemetry.io/docs/languages/)
- [Kubernetes Horizontal Pod Autoscaling](https://kubernetes.io/docs/concepts/workloads/autoscaling/horizontal-pod-autoscale/)
- [Kubernetes operator pattern](https://kubernetes.io/docs/concepts/extend-kubernetes/operator/)
- [Temporal durable execution documentation](https://docs.temporal.io/)
- [Apache Kafka processing semantics](https://kafka.apache.org/41/design/design/)
- [Open Policy Agent](https://www.openpolicyagent.org/docs)
- [SPIFFE Workload API](https://spiffe.io/docs/latest/spiffe-specs/spiffe_workload_api/)
- [Sigstore Cosign documentation](https://docs.sigstore.dev/cosign/)
- [.NET support policy](https://dotnet.microsoft.com/en-us/platform/support/policy/dotnet-core)
- [Aspire overview](https://learn.microsoft.com/en-us/dotnet/aspire/get-started/aspire-overview)
- [Node.js release schedule](https://nodejs.org/en/about/previous-releases)
- [JEP 444 — Virtual Threads](https://openjdk.org/jeps/444)
- [PyTorch documentation](https://docs.pytorch.org/docs/stable/)
- [Go container-aware runtime behavior](https://go.dev/blog/container-aware-gomaxprocs)
