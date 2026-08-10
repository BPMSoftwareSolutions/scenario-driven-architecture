# Enterprise Capability Operating System

## Scenario-Driven Architecture above Kubernetes

**Reference architecture, governance model, and enterprise evolution strategy**

**Status:** Proposed vision and reference architecture, version 0.1  
**Date:** 2026-08-10  
**Repository baseline:** `74af99f78594dcb556603981f31ec19c1be6dfa2` (`main`)  
**Audience:** Enterprise architecture, product and business architecture, platform engineering, security, risk, audit, data and AI governance, and provider teams

> **North-star statement**  
> An enterprise expresses capabilities as governed promises. SDA determines and proves how responsibility closes those promises. Kubernetes continuously maintains the physical provider ecosystem capable of realizing them.

---

## Executive summary

The proposed enterprise capability operating system separates business meaning from physical realization without disconnecting them. Business intent is authored once as governed Scenario-Driven Architecture (SDA) authority: capabilities, scenarios, responsibilities, contracts, obligations, promised experiences, interface intent, and evidence requirements. The SDA control plane compiles and admits that authority as an immutable, content-addressed, signed capability bundle. The execution plane binds each responsibility to an admitted provider, governs an execution from request through outcome admission, and evaluates whether the relevant obligation and promised experience actually closed. Kubernetes remains the physical reconciliation substrate that schedules and maintains provider workloads.

The separation is deliberate:

- SDA knows why a workload exists, what responsibility it may perform, which authority governs it, what outcome is admissible, and whether the promised experience became true.
- Kubernetes knows how to keep the selected provider operational: placement, replicas, Jobs, Services, scaling, health, identity attachment, network policy, storage and queue bindings, and resource lifecycle.
- Providers know how to perform bounded mechanics. They do not own the capability's meaning and cannot self-admit their outputs as enterprise truth.

The result is not another application framework on Kubernetes. It is a governed semantic control plane above a provider execution ecosystem. Teams stop rebuilding application-local copies of identity, idempotency, messaging, retries, telemetry, storage, model invocation, and policy integration. They author capabilities and compose admitted providers. Providers can be implemented in the runtime best suited to the work - Python for AI and data, Java for streaming and enterprise integration, C# for enterprise services and control-plane hosts, Node for interaction and agent interfaces, and Go for Kubernetes and platform mechanics - without any runtime becoming the semantic authority.

The concept is technically credible because its surrounding mechanisms are established. Kubernetes custom resources plus controllers provide declarative APIs and reconciliation; Crossplane demonstrates composition of Kubernetes resources behind custom platform APIs; Dapr exposes reusable application mechanics; Temporal supplies durable execution; SPIFFE supplies portable workload identity; OPA supplies policy decisions over structured data; OCI, SLSA, and Sigstore supply content addressing, provenance, signing, and verification; OpenTelemetry supplies correlated operational signals; and NIST's AI Risk Management Framework supplies a lifecycle model for governing, mapping, measuring, and managing AI risk. None of these mechanisms, individually, governs the chain from business promise to admitted outcome and realized experience. SDA's distinctive contribution is that semantic chain and its evidence-bearing promotion law.

This paper recommends proceeding as an enterprise reference architecture and proving it through one demanding, bounded pilot: damaged-equipment claim resolution. The pilot should cross several specialized providers, survive worker loss, reject a physically successful but semantically nonconforming outcome, replace one provider without changing capability authority, and answer a query from promised experience back to exact bundle, provider, cluster execution, and evidence. Production claims should remain gated until single-region durability, security, evidence completeness, provider conformance, and workload-class SLOs are demonstrated.

## Decision requested

Adopt the enterprise capability operating system as the SDA north-star architecture, subject to the following decisions:

1. Business capability authority remains outside Kubernetes and is distributed to environments as immutable signed bundles.
2. Kubernetes resources represent provider realization and release references, not business meaning or execution evidence.
3. Provider output is testimony. It becomes an enterprise outcome only after independent contract and policy admission.
4. Experience realization is derived only from admitted outcome evidence and explicit obligation evaluation; infrastructure success is necessary evidence in many flows but is never sufficient proof of business fulfillment.
5. The program begins with a single-region north-star pilot and named conformance gates. Multi-region active/active execution is deferred until replay, idempotency, evidence, residency, and failover are proven.

## Scope and non-claims

This reference architecture defines the enterprise separation of concerns, governed object model, execution and evidence laws, Kubernetes integration contract, security model, operating model, and phased evolution strategy.

It does not claim that:

- Gherkin alone is executable business authority. Gherkin is the human-readable scenario surface; governed contracts, semantic identifiers, obligations, policies, evidence definitions, and compatibility rules complete the authority.
- Kubernetes understands or should store business transactions, customer data, model prompts, result artifacts, or the evidence ledger. Kubernetes explicitly cautions against using custom resources as application, end-user, or monitoring data stores [R2].
- a broker or workflow engine provides universal exactly-once business effects. The execution model assumes at-least-once boundaries and requires destination-specific idempotency evidence.
- probabilistic AI output becomes deterministic because governance surrounds it. Deterministic admission rules can govern probabilistic testimony; they cannot eliminate model uncertainty.
- one centralized team must author every capability or operate every provider. Governance is federated; authority formats and admission laws are common.
- the existing repository is a production-distributed platform. It contains an executable reference path, not deployed durable stores, brokers, multi-region control planes, or certified SLOs.

## Research conclusion and architectural position

The proposed system occupies a layer above several established platforms. Its purpose is not to compete with them but to make their use accountable to business authority.

| Adjacent mechanism | What it governs well | What remains outside its native meaning | SDA relationship |
| --- | --- | --- | --- |
| Kubernetes | Desired and current state of cluster resources; scheduling, health, scaling, and lifecycle [R1][R3] | Business obligation, outcome admissibility, and promised experience | Physical reconciliation substrate |
| Crossplane | Custom platform APIs that compose Kubernetes and managed resources [R4] | End-to-end business promise and execution evidence | Optional infrastructure composition provider |
| Dapr | Reusable application mechanics such as invocation, pub/sub, state, secrets, and workflow [R5] | Canonical business authority and experience closure | Candidate execution-mechanics provider set |
| Temporal or another durable engine | Crash-resilient workflow progress and history [R6] | Enterprise definition of admissible outcome and fulfilled promise | Admitted durable-orchestration profile |
| Backstage or another catalog | Discoverability, metadata, lifecycle, dependencies, and ownership [R7] | Runtime outcome admission and obligation closure | Registry user experience and metadata projection |
| SLSA, OCI, and Sigstore | Artifact identity, provenance, distribution, signatures, and verification [R15][R16][R17] | Semantic correctness and business fulfillment | Bundle and provider supply-chain substrate |
| OpenTelemetry | Traces, metrics, logs, baggage, and semantic conventions [R10] | Canonical audit truth about obligations and experiences | Operational export of SDA evidence, not its authority |
| NIST AI RMF | AI risk governance, context, measurement, and management [R20][R21] | A runtime promotion law from model output to admitted business outcome | Governance crosswalk and assurance input |

The differentiating claim is therefore precise: **SDA governs semantic responsibility and evidence-bearing promotion from intent to realized experience, while established platforms govern the physical, protocol, policy, identity, orchestration, and observability mechanics underneath it.**

## Repository baseline and present evidence

The current repository already implements important parts of the target separation:

- 59 JSON Schema documents define kernel, authority, conformance, consumer, provider, execution, orchestration, policy, and release concepts.
- `sda-capability-bundle.v1` is compiled with declared RFC 8785 canonicalization, SHA-256 content addressing, provenance and evidence references, and Ed25519 signing and verification.
- `sda-execution-request.v1` pins bundle, capability, scenario, tenant, subject, environment, region, purpose, idempotency, classification, and input.
- a reference outer orchestrator admits or deduplicates requests, resolves providers, retries failed attempts, quarantines exhaustion, and preserves orchestration events around the atomic scenario kernel.
- provider profile, physical execution policy, policy decision, orchestration event, and release-admission schemas exist.
- named release gates are composed separately from kernel conformance.
- C#, Java, Node, Python, and Go remain distinct language embodiments and provider ecosystems under shared authority.

On the 2026-08-10 baseline, `tools/tests/enterprise-execution-platform.test.js` passed three tests covering deterministic signed bundles, named release admission, and tenant/bundle-preserving deduplication and retry. The repository-wide `npm run test:all` did not complete on the review workstation because the Windows command path passed `tools/tests/*.test.js` literally to Node rather than expanding the glob. That is a release-harness portability defect. It does not invalidate the separately passing enterprise reference test, but it prevents a claim that the aggregate gate is currently hermetic across the supported workstation environments.

The current adapters are in-process and in-memory. The word `Durable` in the reference orchestrator names the intended port boundary, not a demonstrated durable deployment. A production program must replace reference registries, repositories, policies, providers, brokers, artifact stores, and evidence sinks with admitted implementations and prove recovery behavior.

## Design principles

### Author intent once

Capability meaning is authored in one governed authority graph. HTTP routes, messages, MCP tools, SDKs, projected types, workflow definitions, Kubernetes resources, and telemetry are projections or bindings. None becomes a competing semantic source.

### Preserve level boundaries

Nothing may skip from intent directly to infrastructure or from provider output directly to fulfilled experience. Every transition has an explicit authority, identity, disposition, and evidence requirement.

### Separate semantic authority from physical policy

"Issue the approved remedy" is semantic responsibility. Retry after an HTTP 503, select a GPU pool, scale from queue depth, or drain a worker before shutdown is physical policy. The former belongs to the capability bundle; the latter belongs to admitted execution and provider profiles.

### Treat providers as replaceable claimants

A provider claims that it can perform a responsibility and that a particular execution produced certain evidence. Conformance, release admission, and outcome admission decide whether those claims are trusted in a given environment.

### Keep the kernel atomic

The small scenario law remains in-process inside a worker attempt. Durable orchestration, idempotency, waiting, compensation, approvals, and retries form an outer envelope. The five semantic steps are not separate network services.

### Make evidence first-class

Evidence is not a log reconstruction exercise. It is a governed, immutable chain that connects authority, release, provider binding, physical execution, candidate result, admitted outcome, obligation disposition, and experience disposition.

### Fail closed on unverifiable authority

Missing signatures, stale conformance, unsupported schema vocabulary, unknown provider versions, incomplete evidence, or violated residency constraints block admission. An operator may authorize an explicit exception, but the exception itself is versioned, scoped, time-bounded, and evidenced.

### Use ecosystem asymmetry deliberately

Equivalent semantic law does not require equivalent enterprise frameworks in every language. Providers specialize by ecosystem strength while retaining common contracts and evidence obligations.

## The reference architecture

![Enterprise capability operating system reference architecture](assets/enterprise-capability-operating-system/reference-architecture.png)

The architecture contains seven cooperating layers.

### 1. Capability authority

Humans and authorized agents author the governed business model:

- capability purpose and consumer;
- scenarios and semantic inputs;
- responsibilities and execution-authority references;
- input, evidence, and outcome contracts;
- obligations and observable conditions;
- promised experiences;
- interface intent;
- compatibility and deprecation rules;
- evidence requirements, classifications, and retention policy.

The authority is reviewed through business, product, architecture, security, risk, data, and operational lenses appropriate to the capability's risk tier.

### 2. SDA control plane

The control plane compiles authority into an immutable bundle and decides whether that bundle may be released. Its responsibilities include canonicalization, digest calculation, schema and semantic-law validation, compatibility analysis, provider-requirement resolution, projection, policy evaluation, conformance, provenance, signing, promotion, rollback, and revocation.

The runtime must not depend synchronously on the enterprise control plane for every scenario step. Environments operate from verified, cached, immutable bundles and current policy snapshots. This prevents control-plane unavailability from becoming a universal business outage.

### 3. Interface plane

Interface projections make one capability accessible through HTTP, messages, MCP, SDK, CLI, UI, or RPC without duplicating the underlying meaning. OpenAPI can describe synchronous HTTP; AsyncAPI and CloudEvents can describe asynchronous channels and event envelopes [R8][R9]; the current MCP specification can describe tools and agent-facing interactions [R22]. Interface authentication and consent do not replace SDA invocation and outcome policy.

### 4. SDA execution plane

The execution plane owns the production envelope around the atomic kernel:

- identity, tenancy, purpose, environment, and region;
- bundle and scenario pinning;
- idempotency and duplicate suppression;
- provider resolution;
- durable state and checkpoints;
- deadlines, retry, circuit, throttling, and compensation policy;
- input and outcome admission;
- artifact and evidence references;
- parent/root correlation;
- policy decisions and approvals;
- quarantine, replay, and operator intervention.

### 5. Provider ecosystem

Providers perform admitted mechanics. A provider may be a service, worker, model, database, queue, SaaS system, operator, gateway, or human task. Its implementation language is secondary to its profile and evidence:

- Python: model inference, retrieval, document intelligence, data quality, and evaluation;
- Java: streaming, transactional integration, and JVM estate adapters;
- C#: enterprise APIs, identity-rich integrations, Microsoft estate adapters, and control-plane hosts;
- Node: HTTP, webhook, real-time, UI/BFF, MCP, and agent interfaces;
- Go: Kubernetes operators, dispatchers, gateways, and platform agents.

### 6. Kubernetes provider operating system

Kubernetes reconciles provider realization. It receives only the provider and release information needed to maintain physical capability: image or artifact digest, profile, resources, placement, identity, configuration and secret references, scaling, network, storage, queue, telemetry, rollout, and readiness.

Kubernetes is not asked to decide whether a claim is eligible, a remedy is appropriate, or a customer experience has been realized. It keeps `damage-classifier.v4` ready; it does not understand "approve this customer's claim."

### 7. Evidence spine

The evidence spine receives immutable facts from every boundary. It is queryable as a graph and projects operational signals to OpenTelemetry, but its canonical records remain governed SDA evidence. It closes the loop upward from physical execution to business promise.

## The semantic stack and its returning evidence

![The six semantic-to-physical levels and returning evidence](assets/enterprise-capability-operating-system/semantic-stack.png)

| Level | Governing question | Primary authority | Returning evidence |
| --- | --- | --- | --- |
| Why | What experience has the enterprise promised? | Promised experience | Experience disposition |
| What | What capability and obligation define fulfillment? | Capability and obligation | Obligation evaluation |
| Responsibility | What bounded responsibility must be exercised? | Scenario, event, and responsibility | Outcome admission |
| How | What admitted mechanic may perform it? | Provider requirement and execution policy | Provider testimony |
| Where | Which provider, region, cluster, and deployment are authorized? | Provider binding and release admission | Provider and Kubernetes status |
| Physics | Which CPU, GPU, network, storage, and external systems ran? | Kubernetes and provider configuration | Physical execution evidence |

The downward direction is authority and admission. The upward direction is evidence and closure. No successful Pod, Job, workflow, or model invocation can bypass outcome admission. No accepted candidate outcome can bypass obligation evaluation. No satisfied obligation can realize an experience other than the experience named by the admitted authority.

## Governed object model

### Authority graph

The canonical authority graph contains the following minimum semantic objects:

| Object | Purpose | Stable identity requirement |
| --- | --- | --- |
| Capability | Groups scenarios that serve a declared purpose and consumer | Capability ID plus authority version/digest |
| Scenario | Defines one admitted input, responsibility-bearing event, and governed outcome | Scenario ID within capability digest |
| Responsibility | States the bounded work for which a provider may be admitted | Enterprise-unique responsibility ID |
| Contract | Defines admitted input, evidence, or outcome structure and vocabulary | Contract ID, version, schema digest |
| Obligation | States what must be established for the outcome to close | Obligation ID and observable-condition IDs |
| Promised experience | States the actor and promise produced by closure | Experience ID |
| Interface intent | Declares supported interaction semantics independent of transport implementation | Interface ID/profile/version |
| Evidence requirement | Declares required testimony, evaluation, lineage, classification, and retention | Evidence type ID/version |

Gherkin remains the collaborative surface. The compiler must reject ambiguous or incomplete scenarios that lack governed identities, contracts, responsibilities, obligations, observable conditions, or promised experiences.

### Capability bundle

An `sda-capability-bundle.v1` is the immutable unit of compilation, promotion, deployment, and rollback. It should contain or content-address:

- canonical capability and scenario authority;
- contracts and supported schema vocabulary;
- provider and observation bindings;
- interface projections;
- compatibility and deprecation decisions;
- required policy and conformance gates;
- source revision, projector, and toolchain provenance;
- SBOM and dependency evidence;
- signatures and verification material;
- bundle digest and referenced object digests.

RFC 8785 supplies a named JSON canonicalization scheme for repeatable hashing and signing [R13]. OCI manifests and descriptors can distribute non-container artifacts by media type and content digest [R16]. SLSA provenance describes where, when, and how artifacts were produced [R15], while Sigstore provides signature and attestation verification [R17]. These are recommended substrates; the SDA bundle remains the semantic unit.

### Provider declaration and profile

A provider declaration states identity, ownership, implementation digest, supported responsibilities and contracts, permitted environments and regions, security posture, and profile references. A provider profile states the physical and nonfunctional contract:

- runtime and workload class;
- concurrency and ordering model;
- maximum in-flight work per replica;
- CPU, memory, GPU, I/O, or network class;
- placement and residency constraints;
- autoscaling signal and target;
- payload and artifact limits;
- drain and shutdown behavior;
- identity and secret capabilities;
- egress and data-handling class;
- evidence emission and telemetry profiles;
- SLO and conformance evidence.

Provider identity is immutable for an admitted version. Mutable endpoints, credentials, replica counts, and ephemeral cluster locations are environment realization, not bundle authority.

### Release admission

Release admission composes named, independently evidenced gates. It does not overload `ADMITTED` to mean everything.

Recommended gates include:

- `KERNEL_CONFORMANT`;
- `PROJECTION_CONFORMANT`;
- `CONSUMER_HOST_CONFORMANT` where applicable;
- `PROFILE_CONFORMANT:<profile>`;
- `COMPATIBILITY_ACCEPTED`;
- `SECURITY_ACCEPTED`;
- `AI_RISK_ACCEPTED:<tier>` where applicable;
- `OPERABILITY_ACCEPTED`;
- `SCALE_ACCEPTED:<class>`;
- `DR_ACCEPTED:<region-set>`;
- `RELEASE_ADMITTED:<environment>`.

Every gate result carries disposition, evidence reference, evidence digest, evaluator identity, policy version, validity window, and decision time. Stale evidence cannot silently remain valid after a material provider, policy, toolchain, model, or authority change.

### Execution and closure objects

The runtime uses separate records for separate claims:

1. **Execution request:** immutable authority and context admitted for work.
2. **Provider binding:** the provider version authorized for the responsibility in this execution.
3. **Physical execution:** attempts, infrastructure references, timings, failure classes, and artifacts.
4. **Provider testimony:** what the provider claims it observed or produced.
5. **Candidate outcome:** normalized result proposed for contract admission.
6. **Admitted outcome:** candidate that conforms to authority, contract, and applicable policy.
7. **Obligation evaluation:** condition-by-condition disposition with evidence.
8. **Experience realization:** derived disposition for the promised experience.

These records must not collapse into one `SUCCESS` flag. The enterprise needs to distinguish "Kubernetes completed the Job," "the provider returned a result," "the result conformed," and "the customer promise was fulfilled."

## End-to-end execution and promotion law

![Evidence-bearing promotion from intent to experience](assets/enterprise-capability-operating-system/evidence-promotion-law.png)

The canonical promotion chain is:

```text
Intent
  -> capability authority
  -> scenario responsibility
  -> admitted execution request
  -> authorized provider binding
  -> physical execution
  -> provider testimony
  -> candidate outcome
  -> outcome admission
  -> obligation evaluation
  -> experience realization
```

Each transition must record:

- source and target identifiers;
- exact authority and policy digests;
- actor or workload identity;
- timestamp and environment;
- disposition and stable reason code;
- evidence and artifact digests;
- parent/root execution lineage;
- evaluator identity and version.

W3C PROV-O provides useful interoperable concepts - Entity, Activity, Agent, generation, use, derivation, and responsibility - for exporting or linking this graph [R14]. SDA should preserve its more specific semantics and offer a PROV projection rather than replacing obligations and experiences with generic provenance vocabulary.

### Delivery and effect semantics

Network and broker boundaries are assumed to be at least once. Every side-effecting responsibility must declare and prove one of the following:

- naturally idempotent effect;
- destination-supported idempotency key;
- transactional inbox/outbox boundary;
- compare-and-set or ledger constraint;
- compensatable effect with explicit residual risk;
- non-repeatable effect requiring single-flight/manual protection.

The evidence spine records duplicate suppression and effect evidence. "Exactly once" may be claimed only for a named boundary and provider profile whose destination cooperation and failure corpus prove it.

### Failure, retry, and compensation

Failure authority belongs at the correct level:

- transient transport or provider failures use physical retry policy;
- invalid input or outcome uses contract rejection;
- policy denial terminates or redirects according to policy authority;
- an unmet business condition produces an admitted non-fulfillment outcome, not an infrastructure failure;
- compensation that changes business state is a governed scenario, even if its trigger is physical policy;
- exhaustion produces quarantine and operator evidence.

## Developer experience: damaged-equipment claim resolution

The team begins with the capability rather than an application stack:

```gherkin
Feature: Resolve damaged equipment claims

  Scenario: Resolve an eligible damage claim
    Given an admitted claim and supporting evidence
    When claim eligibility is resolved
    Then the customer has an approved remedy available
```

The governed authority behind this scenario supplies what the text alone cannot:

- the admitted-claim input contract;
- the responsibility `resolve-damage-claim-eligibility`;
- evidence requirements for damage, coverage, identity, and policy facts;
- the `approved-remedy.v3` outcome contract;
- obligation conditions proving that the remedy is authorized, sufficient, recorded, and available;
- the promised experience `approved-remedy-available-to-commercial-customer`;
- permitted interface profiles and response timing;
- data classification, retention, residency, and AI risk tier.

The compiler derives scenario responsibilities and required mechanics. Provider resolution may select:

| Responsibility or interface | Admitted provider role | Likely runtime |
| --- | --- | --- |
| Customer claim submission and status | HTTP, UI/BFF, and MCP interface provider | Node/TypeScript |
| Image damage assessment | GPU document/image intelligence provider | Python |
| Claims event ingestion and ordering | Stream-processing provider | Java |
| Policy and system-of-record integration | Enterprise transaction provider | C# |
| Provider deployment and readiness | Kubernetes reconciliation provider | Go |

The developer workflow should become:

1. Author or change capability authority and examples.
2. Run semantic, schema-vocabulary, compatibility, and policy checks locally.
3. Compile a candidate bundle and inspect the authority/provider plan.
4. Run contract, behavioral-corpus, security, AI, and workload-profile conformance.
5. Request environment release admission.
6. Publish the signed bundle and provider artifacts.
7. Reconcile region-local provider deployments and release references.
8. Invoke the capability through an admitted interface.
9. Query execution closure without reconstructing meaning from service topology.

The platform generates or supplies API surfaces, queue bindings, identity, idempotency, orchestration, telemetry, storage, and Kubernetes configuration. Teams can still write provider code where the enterprise lacks a suitable mechanic; that code enters the ecosystem only after it declares a bounded responsibility and passes profile conformance.

## Kubernetes contract: the provider operating system

### Custom resource boundary

Kubernetes custom resources plus controllers are a natural fit for relatively small, declarative, infrequently changed provider-realization objects [R1][R2]. The initial API should contain four concepts:

| Resource | Scope | Purpose | Explicitly excluded |
| --- | --- | --- | --- |
| `SdaProvider` | Cluster or management-cluster scoped | Declares provider version, ownership, artifact digest, supported responsibilities, and profile refs | Business scenario text, secrets, execution records |
| `SdaProviderProfile` | Cluster scoped | Declares workload, resource, placement, scaling, identity, network, and evidence-emission requirements | Tenant data, mutable credentials |
| `SdaProviderDeployment` | Namespaced | Requests realization of one admitted provider/profile in one environment and region | Capability meaning and customer input |
| `SdaCapabilityRelease` | Namespaced or environment scoped | Pins signed bundle digest, release-admission digest, provider-binding set, rollout, and rollback policy | Embedded authority graph and runtime evidence ledger |

`SdaCapabilityRelease` is a physical release reference, not the canonical capability. The full bundle remains in the authority registry and is verified by digest and signature.

### Conceptual provider declaration

```yaml
apiVersion: platform.sda.example/v1alpha1
kind: SdaProviderDeployment
metadata:
  name: document-intelligence-v4
  namespace: claims-prod
spec:
  providerRef: document-intelligence.v4
  providerDigest: sha256:PROVIDER
  profileRef: gpu-document-processing.v2
  authorityBundleDigest: sha256:BUNDLE
  region: us-east-2
  placement:
    dataResidency: US
    accelerator: nvidia-gpu
  scale:
    mode: queue-backed
    minimumWorkers: 0
    maximumWorkers: 100
  identityRef: document-intelligence-workload
  secretRefs:
    - model-registry-credentials
status:
  observedGeneration: 12
  conditions:
    - type: BundleVerified
      status: "True"
    - type: ProviderReady
      status: "True"
```

The operator reconciles the declaration into Kubernetes and external resources such as:

- Deployment, StatefulSet, Job, or custom workload;
- Service and gateway bindings;
- HPA or KEDA scaling;
- NetworkPolicy;
- ServiceAccount and workload identity attachment;
- logical secret references;
- persistent or object storage bindings;
- queue and event bindings;
- PodDisruptionBudget, topology spread, affinity, tolerations, and accelerator requests;
- telemetry and evidence-sink configuration;
- rollout, readiness, and drain behavior.

Kubernetes HPA supports resource, custom, external, and multiple metrics [R3]. Queue depth, oldest-message age, active execution count, provider concurrency, GPU utilization, or latency should drive scaling according to provider profile; CPU is not a universal proxy for demand.

### Reconciliation and status laws

The SDA operator must:

- reconcile only resources it owns, using labels and owner references;
- be idempotent and safe under repeated events;
- verify bundle, release, provider, and image digests before realization;
- publish `observedGeneration` and standard conditions with stable reason codes;
- distinguish `ResourcesReady`, `ProviderReady`, `PolicyAccepted`, `EvidenceSinkReady`, and `Degraded`;
- use qualified finalizers only for explicit cleanup and never block deletion on inaccessible semantic authority indefinitely [R23];
- emit reconciliation testimony to the evidence spine;
- avoid storing high-volume execution, customer, or monitoring data in the Kubernetes API [R2];
- support safe downgrade, rollback, and provider revocation;
- fail closed if its authority cache cannot verify a newly requested release.

### Two admission systems, two jobs

Kubernetes admission evaluates whether a cluster object may be created or changed. SDA release admission evaluates whether a capability bundle and provider set may serve an environment. They cooperate but do not merge.

- Kubernetes admission enforces image digest pinning, labels, resource limits, security contexts, network requirements, namespace and identity constraints, and allowed SDA release references.
- SDA admission enforces semantic compatibility, provider responsibility, contract vocabulary, evidence gates, AI risk, data residency, environment policy, and bundle signatures.

OPA or Kubernetes ValidatingAdmissionPolicy can implement cluster-side controls [R11][R12]. OPA can also serve SDA policy through a separate policy-decision port. OPA is an admitted implementation, not the definition of policy authority.

## The evidence spine as enterprise nervous system

### Evidence classes

The evidence model should distinguish at least four classes:

1. **Authority evidence:** source review, compatibility, conformance, provenance, signatures, approvals.
2. **Release evidence:** environment policy, provider eligibility, security, AI risk, operability, scale, and DR gates.
3. **Execution evidence:** request, provider binding, attempts, physical status, testimony, artifacts, policy decisions, and lineage.
4. **Closure evidence:** candidate normalization, outcome admission, condition evaluation, obligation disposition, and experience disposition.

Each evidence object is content-addressed where feasible, immutable after acknowledgement, and connected by stable references. Corrections are new evidence that supersedes or disputes earlier evidence; they do not rewrite history.

### Canonical evidence versus telemetry

OpenTelemetry is the operational projection:

| SDA concept | OpenTelemetry projection |
| --- | --- |
| Root execution | Trace |
| Scenario attempt | Span |
| Kernel steps | Child spans or structured span events |
| Provider call | Client, producer, or consumer span |
| Authority bundle digest | Resource or span attribute |
| Candidate/outcome disposition | Bounded attribute and event |
| Artifact or evidence link | Span event or link; never raw sensitive content |

OpenTelemetry currently organizes traces, metrics, logs, and baggage as separate signals [R10]. SDA evidence must survive telemetry sampling and backend changes. Execution IDs and tenant or user identities belong in protected trace/log/evidence contexts, not unbounded metric labels. Sensitive identity must not be placed in automatically propagated baggage without an explicit propagation policy.

### Query model

The enterprise should be able to ask:

- show promised experiences that did not close during a period;
- show executions where Kubernetes completed but SDA rejected the candidate outcome;
- rank providers by outcome-contract rejection rate and workload class;
- show capabilities dependent on provider profile X;
- show experiences at risk if cluster or region Y is unavailable;
- show every admitted outcome derived from bundle digest Z;
- trace a financial disposition to exact physical mechanics and authority;
- show provider testimony that was admitted while obligation evaluation failed;
- show executions whose AI model, prompt digest, retrieval digest, or evaluation policy has been revoked;
- show which policy or evidence gate authorized a provider at the time of execution.

### Storage, privacy, and retention

The evidence spine is not a single database product. It is a governed logical service with replaceable storage profiles. A practical design separates:

- append-only metadata and relationships;
- large immutable artifacts in object storage;
- searchable operational indexes;
- time-series telemetry;
- policy and signature verification material;
- legal-hold and deletion records.

Evidence is tenant- and classification-aware. Raw inputs, prompts, documents, model outputs, and customer identifiers are referenced by digest and protected artifact location, not copied indiscriminately into traces or graph indexes. Retention policy should be evidence-type specific. Cryptographic erasure, legal hold, selective disclosure, and redaction testimony are explicit operations.

## Governed AI and agent execution

### AI output is testimony, not truth

An AI provider participates in the same promotion law:

```text
Model result
  -> provider testimony
  -> candidate outcome
  -> contract and policy admission
  -> obligation evaluation
  -> experience disposition
```

The model cannot declare its own output admitted. The provider adapter normalizes the output, attaches evidence, and submits a candidate. Independent admission validates structure, policy, confidence/evaluation thresholds, required citations or supporting facts, and human-approval requirements.

### Minimum AI evidence

An AI execution profile should require, as applicable:

- model provider, model identity, immutable version or deployment digest;
- runtime and serving configuration;
- prompt/template digest and system-instruction digest;
- retrieval corpus, index, and query digests;
- input and output digests;
- tool identities, arguments digests, results digests, and authorization decisions;
- safety and policy results;
- evaluation method, score, uncertainty, and threshold version;
- grounding or citation evidence;
- human approval identity and decision;
- latency, token, accelerator, and cost evidence;
- data handling, residency, and retention disposition.

The evidence must avoid storing secrets or unnecessarily retaining sensitive prompt content. Digests establish identity, not confidentiality; protected artifact storage and access policy remain necessary.

### NIST AI RMF crosswalk

NIST AI RMF 1.0 organizes AI risk work into Govern, Map, Measure, and Manage and states that AI systems should be tested before deployment and regularly in operation [R20]. The Generative AI Profile emphasizes governance, content provenance, pre-deployment testing, and incident disclosure [R21]. SDA can operationalize part of that lifecycle:

| AI RMF function | SDA mechanism |
| --- | --- |
| Govern | AI provider profiles, ownership, risk tiers, policies, release gates, exceptions |
| Map | Capability purpose, actor, context, data classification, intended/forbidden use, impact |
| Measure | Behavioral corpus, model and prompt evaluation, confidence, drift, bias/safety metrics |
| Manage | Provider selection, approval, throttling, fallback, quarantine, rollback, revocation, incident evidence |

This is a supportive mapping, not certification of AI RMF conformance. Organizational governance, legal review, stakeholder engagement, training-data governance, and human processes extend beyond the runtime architecture.

### Agent and MCP controls

MCP is an interface profile, not a trust shortcut. An MCP tool invocation must still carry authenticated subject, delegated purpose, target capability and scenario, bundle digest, tenant, policy decision, idempotency, and evidence context. Tool schemas do not prove that a tool is safe or authorized.

Agent profiles should add:

- per-tool allowlists and step-up authorization;
- least-privilege scopes and audience-bound tokens;
- prompt-injection and untrusted-content controls;
- egress and data-loss policy;
- bounded iteration, cost, and time;
- deterministic replay of tool records where possible;
- human approval before high-impact or irreversible effects;
- separation between planning testimony and admitted execution requests.

## Multi-region semantic portability

The enterprise control plane distributes signed, immutable bundles and policy material to region-local execution planes:

```text
Enterprise SDA control plane
        | signed bundles and revocations
        +-------------+-------------+
        |             |             |
     US-East       US-West          EU
     execution     execution        execution
     + Kubernetes  + Kubernetes     + Kubernetes
```

Capability authority declares constraints rather than infrastructure topology:

- data classification and residency;
- permitted and prohibited regions;
- home-region or affinity policy;
- provider, security, and workload-class requirements;
- latency and continuity objectives;
- accelerator and external-provider requirements;
- evidence buffering and replication policy.

The same semantic responsibility, outcome contract, obligation, and promised experience can use a different admitted provider in Europe than in the United States. Semantic portability does not mean physical uniformity.

### Regional execution laws

- Every execution resolves against a verified local copy of the exact bundle digest.
- Provider eligibility is evaluated for region, tenant, classification, purpose, and current revocation state.
- New work follows deterministic home-region or routing policy; failover is not an ad hoc load-balancer decision.
- Execution IDs are globally unique and preserve root lineage across regional handoff.
- Acknowledged execution state has a declared RPO/RTO and evidence-buffering contract.
- Failover cannot create duplicate business effects without detection and declared resolution authority.
- Evidence remains attributable to the region and trust domain in which it was produced.
- Residency-constrained artifacts do not leave their permitted boundary merely because metadata is federated.

Begin with deterministic home-region routing and tested active/passive failover. Active/active execution is justified only for capabilities whose concurrency, conflict, idempotency, and evidence laws have been proven.

## Enterprise capability marketplace

The marketplace is the discovery and governance surface over the registries. It should index:

- capabilities, scenarios, responsibilities, obligations, and promised experiences;
- contracts and schema vocabularies;
- provider, interface, execution, and workload profiles;
- regions, classifications, SLOs, cost classes, and quotas;
- compatibility, versions, ownership, lifecycle, and deprecation;
- signatures, conformance, security, AI, operability, scale, and DR evidence;
- dependencies and blast-radius relationships;
- usage and outcome-quality signals.

A search for identity verification should return organizational capability rather than a list of libraries:

```text
identity-verification.v4
  Providers: internal-identity-service, vendor-a, vendor-b
  Profiles: synchronous, asynchronous, high-assurance
  Regions: US, EU
  Data class: PII_HIGH
  Conformance: current
  Owner: Enterprise Identity Platform
```

Backstage is a plausible discovery UI and ownership projection because its catalog focuses on centralized software metadata, lifecycle, relationships, and ownership [R7]. The SDA registries remain authoritative for admission and closure.

## Safer provider replacement

Provider replacement becomes a governed binding change rather than twenty application rewrites. For `extract-admitted-document-facts` with outcome contract `document-facts.v3`:

1. Register `vendor-b.v1` with immutable artifact and ownership identity.
2. Prove provider-profile, contract, security, scale, residency, and behavioral-corpus conformance.
3. Run shadow executions against representative and adversarial corpora.
4. Compare admitted outcomes, obligation dispositions, latency, cost, and drift.
5. Admit a scoped canary binding for selected tenants or traffic.
6. Monitor outcome rejection and experience non-closure, not only error rate.
7. Promote the binding or roll back by release policy.
8. Retain the exact provider binding in every execution record.

Capability authority need not change if responsibility, contracts, obligations, and experience remain unchanged. A material change to observable behavior, data handling, or evidence requirements does require compatibility review even if the interface schema is stable.

## Security, trust, and governance

### Identity and zero trust

People and client applications use enterprise OIDC/OAuth. Workloads use platform identity; SPIFFE supplies a stable, short-lived, interoperable workload identity API and federation across trust domains [R18]. Every request is evaluated from subject, workload, tenant, capability, scenario, provider, purpose, environment, region, classification, and policy version. Network location alone does not confer trust, consistent with zero-trust principles [R19].

### Policy decision points

Policy is evaluated at:

- authority change and bundle admission;
- provider registration and conformance;
- environment release and rollout;
- interface invocation and delegated-agent action;
- execution and scenario admission;
- provider resolution;
- artifact read/write and evidence disclosure;
- replay, compensation, override, and revocation.

Decision evidence records input digest, policy bundle digest, decision ID, result, reason codes, evaluator, and time. Sensitive decision inputs are masked according to policy; OPA decision logs demonstrate one implementation pattern for auditable policy decisions [R11].

### Secrets and sensitive data

Canonical authority refers only to logical secret capabilities. Provider deployments refer to environment secret objects by name. Workload identity authorizes retrieval of short-lived credentials. Secret values never appear in bundles, Kubernetes annotations, execution evidence, telemetry, or model prompts unless a separately governed scenario explicitly requires protected handling.

### Supply chain

Bundle and provider admission should verify:

- source revision and change approval;
- canonical authority and projector digests;
- isolated build and toolchain identity;
- generated artifact and container image digests;
- dependency locks, SBOM, vulnerability policy, and license policy;
- SLSA provenance at the required build level;
- signatures, certificate identity, transparency or timestamp evidence;
- conformance and release evidence bound to the same digests.

Tags such as `latest` are never execution authority. Revocation and rollback reference immutable digests.

### Multi-tenancy

Tenant context is immutable within a root execution and propagates to child requests, provider calls, artifacts, policy decisions, evidence, and traces. Namespace isolation alone is not tenant isolation; Kubernetes notes that multi-tenancy has no single definition and requires additional networking and security controls [R24]. Provider profiles declare isolation level, quotas, encryption domain, data partitioning, and noisy-neighbor protections.

## Operating model

### Team responsibilities

| Role | Owns | Does not own |
| --- | --- | --- |
| Capability team | Purpose, scenarios, responsibilities, contracts, obligations, experiences, acceptance corpora | Shared runtime mechanics or cluster internals |
| Provider team | Bounded implementation, profile, SLO, security, evidence emission, lifecycle | Capability meaning or outcome self-admission |
| SDA platform team | Compiler, registries, admission, execution envelope, evidence services, developer tooling | Enterprise-wide business decisions |
| Kubernetes/platform engineering | Clusters, operator, scheduling, identity attachment, networking, storage, scaling | Business authority and obligation logic |
| Security/risk/data/AI governance | Policies, risk tiers, required evidence, exceptions, revocation | Application-local hidden controls |
| Product/business architecture | Capability portfolio, promised experiences, ownership, value and dependency model | Physical provider selection without governed requirements |

Governance should be tiered. A low-risk internal notification capability does not need the same review as a financial disposition or AI-assisted claims decision. The authority format is common; required gates vary by risk, environment, and workload class.

### Measures of success

The program should track outcomes that reveal semantic leverage:

- percentage of production executions with complete authority-to-experience lineage;
- percentage of promised experiences that are realized, not realized, or not observable;
- mean time to explain a customer-impacting execution from one ID;
- provider outcome-contract rejection and obligation-failure rates;
- provider replacement lead time and application-code changes required;
- deterministic bundle reproduction rate across build environments;
- stale or exception-based release evidence;
- duplicate business-effect rate by provider profile;
- cost per admitted outcome and per realized experience;
- capability reuse, provider reuse, and dependency concentration;
- time from authority change to safely admitted release.

## Risks and required mitigations

| Risk | Consequence | Required mitigation |
| --- | --- | --- |
| Semantic authority becomes too abstract or ambiguous | Governance theater and incompatible interpretations | Bounded vocabularies, executable examples, domain review, contract and corpus conformance |
| Gherkin is treated as the whole model | Missing contracts, evidence, and version laws | Compiler rejects incomplete authority; structured authority is canonical |
| Central control plane becomes a bottleneck or outage dependency | Slow delivery or enterprise-wide failure | Federated ownership, automated gates, cached signed bundles, asynchronous promotion |
| Kubernetes CRDs become the business database | API-server coupling, scale, privacy, and retention failures | Keep only declarative realization and bounded status in Kubernetes [R2] |
| Evidence volume or sensitivity becomes unmanageable | Cost, privacy, and legal exposure | Tiered retention, artifact indirection, sampling only for telemetry, classification, deletion and hold workflows |
| Infrastructure success is mistaken for business success | False experience closure | Separate physical, testimony, candidate, outcome, obligation, and experience dispositions |
| Provider conformance is shallow or stale | Unsafe substitution | Digest-bound evidence, validity windows, corpora, chaos, canary, revocation |
| Operator has excessive blast radius | Cluster-wide disruption | Narrow RBAC, ownership boundaries, admission, staged rollout, finalizer discipline, chaos tests |
| Transformation DSL grows into hidden application code | Semantic drift and security risk | Static types, cost/depth limits, deterministic vocabulary; complex work becomes a provider |
| AI output is over-trusted | Harmful or unjustified decisions | Independent admission, uncertainty evidence, human gates, monitoring, fallback, incident process |
| Multi-region failover duplicates effects or violates residency | Financial, regulatory, and customer harm | Home-region authority, idempotency, deterministic failover, residency-aware evidence, DR conformance |
| Marketplace optimizes reuse over fitness | Provider monoculture and hidden concentration risk | Profile-specific eligibility, dependency blast-radius queries, portability and exit tests |

## Normative architecture requirements

The key words MUST, MUST NOT, SHOULD, SHOULD NOT, and MAY in this section express the intended architecture contract.

| ID | Requirement | Verification evidence |
| --- | --- | --- |
| AR-01 | Capability meaning MUST have one canonical, versioned authority graph. | Bundle manifest and authority digests |
| AR-02 | Every production execution MUST pin one immutable bundle digest. | Execution request and registry verification |
| AR-03 | Bundles and provider artifacts MUST be content-addressed and signature-verifiable. | Offline verification result |
| AR-04 | A runtime or transport projection MUST NOT become a competing semantic authority. | Round-trip/equivalence conformance |
| AR-05 | Provider bindings MUST reference bounded responsibilities and admitted provider versions. | Binding authority and profile gate |
| AR-06 | Provider output MUST be recorded as testimony before outcome admission. | Separate testimony and admission records |
| AR-07 | Experience realization MUST derive from admitted outcome evidence and obligation evaluation. | Closure graph with condition evidence |
| AR-08 | Kubernetes resources MUST represent provider realization or release references, not customer transactions or the evidence ledger. | CRD schema and storage audit |
| AR-09 | The execution plane MUST assume duplicate delivery at distributed boundaries. | Idempotency profile and duplicate corpus |
| AR-10 | Identity, tenant, purpose, environment, region, and root lineage MUST be immutable within a root execution. | Execution/evidence consistency check |
| AR-11 | Secret material MUST NOT appear in authority, CRDs, evidence metadata, or telemetry. | Static scan and runtime redaction tests |
| AR-12 | Release admission MUST compose named gates whose evidence is digest-bound and current. | Release-admission record |
| AR-13 | Kubernetes readiness MUST NOT be treated as outcome or experience fulfillment. | Distinct status model and negative-path test |
| AR-14 | Canonical evidence MUST survive telemetry sampling and backend replacement. | Evidence durability and export tests |
| AR-15 | AI model output MUST NOT self-admit; applicable model, prompt, retrieval, tool, evaluation, and approval identities MUST be evidenced. | AI profile conformance corpus |
| AR-16 | Region and residency constraints MUST be evaluated before provider binding and artifact movement. | Policy decision and placement evidence |
| AR-17 | Provider replacement MUST support canary, rollback, and historical binding reconstruction. | Release and execution evidence |
| AR-18 | Aggregate conformance MUST be hermetic across the declared reference toolchains. | Reproducible CI gate and toolchain provenance |

## Evolution roadmap

This roadmap refines rather than replaces the phases in `architecture-at-scale-and-enterprise-evolution.md`.

### Stage 0: trustworthy baseline (0-60 days)

- fix the Windows aggregate-gate glob and prove the reference gate on supported CI platforms;
- pin all language and projector toolchains;
- publish generated status only from current CI evidence;
- finalize the v2 semantic authority vocabulary and compatibility policy;
- record ADRs for semantic/physical boundaries, evidence states, and Kubernetes CRD scope.

**Exit:** clean checkouts produce the same bundle and projected artifact digests; no required gate is skipped.

### Stage 1: authority registry and evidence spine MVP (2-6 months)

- publish signed bundles as OCI artifacts;
- implement registry APIs for resolve, search, dependency, promote, revoke, and rollback;
- implement immutable execution, testimony, candidate, admission, obligation, and experience records;
- add policy, workload identity, artifact storage, and OpenTelemetry adapters;
- define risk-tier and evidence-retention profiles.

**Exit:** one execution can be queried from experience to authority and provider evidence without service-specific reconstruction.

### Stage 2: production single-region claims pilot (4-9 months)

- deploy a real durable execution repository, broker, and orchestration provider;
- implement inbox/outbox, idempotency, retry, deadline, quarantine, replay, and compensation;
- deliver Node interface, Python AI, Java stream, and C# enterprise providers as justified by the pilot;
- prove tenant isolation, policy, secrets, SLO dashboards, and incident runbooks;
- reject a physically successful but semantically invalid result in production-like testing.

**Exit:** acknowledged work survives worker and node loss, no proven-idempotent effect duplicates, and the workload class meets its SLO with safety margin.

### Stage 3: Kubernetes provider operating system (6-12 months)

- publish `SdaProvider`, `SdaProviderProfile`, `SdaProviderDeployment`, and `SdaCapabilityRelease` v1alpha1;
- implement the Go operator, admission integration, conditions, finalizers, rollout, rollback, and revocation;
- add HPA/KEDA, identity, network, storage, queue, and evidence-sink reconcilers;
- certify provider profiles against load, failure, security, and upgrade corpora.

**Exit:** the same capability release binds to two conformant provider implementations, and provider replacement requires no capability-owned application code change.

### Stage 4: marketplace and governed AI scale-out (9-18 months)

- publish registry discovery and ownership through the developer portal;
- implement provider scorecards, dependency/blast-radius queries, cost and evidence-quality views;
- establish AI profiles, evaluation corpora, prompt/retrieval/tool evidence, human approval, drift, and incident controls;
- onboard reusable enterprise mechanics by bounded responsibility.

**Exit:** multiple teams reuse providers, and AI-assisted outcomes show complete evidence and independent admission.

### Stage 5: multi-region and federation (after single-region maturity)

- replicate bundles, policies, revocations, and metadata;
- implement home-region routing, residency, region-local execution, evidence buffering, and trust federation;
- prove failover, duplicate suppression, RPO/RTO, and regional evacuation by workload class;
- add active/active only where conflict and effect semantics are proven.

**Exit:** a capability preserves semantic authority and closure evidence while using different admitted physical providers across regions.

## North-star demonstration and acceptance criteria

The damaged-equipment claim pilot should prove the complete model:

1. A commercial customer submits a claim through an admitted Node HTTP or MCP interface.
2. The interface authenticates the subject and creates a tenant-, purpose-, region-, scenario-, and bundle-scoped execution request.
3. Release admission verifies bundle, provider, security, AI, operability, and workload-class evidence.
4. Durable orchestration dispatches image assessment to Python.
5. Java processes claims events with partition and replay evidence.
6. C# applies policy and system-of-record transaction mechanics.
7. The Go operator maintains provider readiness and emits reconciliation testimony.
8. Candidate results pass independent outcome admission.
9. Obligation evaluation proves whether an approved remedy is authorized, sufficient, recorded, and available.
10. Experience realization records whether the promised customer experience became true.

The demonstration passes only if it also proves the negative and replacement paths:

- kill a worker and resume without duplicating an admitted effect;
- complete a Kubernetes Job whose result fails the outcome contract and show `Physical=COMPLETED`, `Outcome=REJECTED`, `Experience=NOT_REALIZED`;
- force provider exhaustion into quarantine and perform an evidenced replay;
- replace one document provider through conformance, shadow, canary, promotion, and rollback without changing capability authority;
- revoke a model or provider digest and prevent new bindings while preserving historical verification;
- answer `show execution <id>` with capability, scenario, experience, bundle, provider, Kubernetes reference, physical status, testimony, candidate digest, outcome disposition, obligation evidence, and experience disposition;
- show the blast radius of losing a cluster or region in terms of affected promised experiences.

## Recommended architecture decisions

Record at least these ADRs before Stage 1 implementation:

1. Capability authority v2 boundary and Gherkin compilation contract.
2. Kernel attempt versus durable enterprise execution envelope.
3. Evidence state machine and promotion law.
4. Bundle media types, canonicalization, hashing, signing, and revocation.
5. Contract vocabulary and compatibility semantics.
6. Provider identity, profile, conformance, and binding resolution.
7. Kubernetes CRD scope, operator ownership, status, finalizers, and admission.
8. At-least-once delivery, idempotency, inbox/outbox, and effect evidence.
9. Workload and user identity, tenancy, purpose, policy, and secrets.
10. Evidence storage, privacy, retention, legal hold, and disclosure.
11. OpenTelemetry projection and cardinality policy.
12. AI risk tiers, model/prompt/retrieval/tool evidence, evaluation, and human gates.
13. Marketplace ownership, lifecycle, cost, and concentration-risk model.
14. Multi-region routing, residency, trust federation, consistency, RPO, and RTO.

## Conclusion

The deepest abstraction is a governed symmetry:

```text
WHY            Promised experience
WHAT           Capability and obligation
RESPONSIBILITY Scenario and event
HOW            Admitted platform mechanic
WHERE          Provider and Kubernetes
PHYSICS        CPU, GPU, network, and storage
```

Authority travels downward. Evidence travels upward. Nothing skips a level.

At maturity, the enterprise no longer sees a landscape of unrelated services, topics, databases, clusters, models, and repositories. It sees governed capabilities whose exact authority, providers, physical executions, outcomes, obligations, and experiences are queryable. Kubernetes is still Kubernetes: a powerful physical reconciliation system. SDA does not dilute that role by teaching Kubernetes business meaning. It supplies the semantic control plane that explains why the workloads exist, what responsibility they may perform, what evidence they produced, and whether the enterprise kept its promise.

That is a materially different enterprise computing model, and the repository already contains enough of its control-plane and execution vocabulary to justify a disciplined north-star pilot.

## References

- **[R1]** Kubernetes, [Operator pattern](https://kubernetes.io/docs/concepts/extend-kubernetes/operator/).
- **[R2]** Kubernetes, [Custom Resources](https://kubernetes.io/docs/concepts/extend-kubernetes/api-extension/custom-resources/).
- **[R3]** Kubernetes, [Horizontal Pod Autoscaling](https://kubernetes.io/docs/concepts/workloads/autoscaling/horizontal-pod-autoscale/).
- **[R4]** Crossplane, [Composite Resources](https://docs.crossplane.io/latest/composition/composite-resources/).
- **[R5]** Dapr, [Building blocks](https://docs.dapr.io/concepts/building-blocks-concept/).
- **[R6]** Temporal, [What is Temporal?](https://docs.temporal.io/temporal).
- **[R7]** Backstage, [Software Catalog](https://backstage.io/docs/features/software-catalog/).
- **[R8]** CloudEvents, [A specification for describing event data in a common way](https://cloudevents.io/).
- **[R9]** AsyncAPI, [AsyncAPI document structure](https://www.asyncapi.com/docs/concepts/asyncapi-document/structure).
- **[R10]** OpenTelemetry, [Signals](https://opentelemetry.io/docs/concepts/signals/).
- **[R11]** Open Policy Agent, [OPA for Kubernetes Admission Control](https://www.openpolicyagent.org/docs/kubernetes).
- **[R12]** Kubernetes, [Validating Admission Policy](https://kubernetes.io/docs/reference/access-authn-authz/validating-admission-policy/).
- **[R13]** RFC 8785, [JSON Canonicalization Scheme](https://www.rfc-editor.org/rfc/rfc8785.html).
- **[R14]** W3C, [PROV-O: The PROV Ontology](https://www.w3.org/TR/prov-o/).
- **[R15]** SLSA v1.2, [Provenance and build requirements](https://slsa.dev/spec/v1.2/provenance).
- **[R16]** Open Container Initiative, [Image Manifest and artifact guidance](https://github.com/opencontainers/image-spec/blob/main/manifest.md).
- **[R17]** Sigstore, [Verifying signatures and in-toto attestations](https://docs.sigstore.dev/cosign/verifying/verify/).
- **[R18]** SPIFFE, [SPIFFE Workload API](https://spiffe.io/docs/latest/spiffe-specs/spiffe_workload_api/).
- **[R19]** NIST SP 800-207, [Zero Trust Architecture](https://doi.org/10.6028/NIST.SP.800-207).
- **[R20]** NIST AI 100-1, [Artificial Intelligence Risk Management Framework 1.0](https://doi.org/10.6028/NIST.AI.100-1).
- **[R21]** NIST AI 600-1, [Generative Artificial Intelligence Profile](https://doi.org/10.6028/NIST.AI.600-1).
- **[R22]** Model Context Protocol, [Architecture and authorization](https://modelcontextprotocol.io/specification/latest/architecture).
- **[R23]** Kubernetes, [Finalizers](https://kubernetes.io/docs/concepts/overview/working-with-objects/finalizers/).
- **[R24]** Kubernetes, [Multi-tenancy](https://kubernetes.io/docs/concepts/security/multi-tenancy/).
- **[R25]** Cucumber, [Gherkin reference](https://cucumber.io/docs/gherkin/reference/).
- **[R26]** JSON Schema, [Draft 2020-12](https://json-schema.org/draft/2020-12).

## Internal repository sources

- `docs/architecture-at-scale-and-enterprise-evolution.md`
- `tools/src/enterprise/control-plane/capability-bundle.ts`
- `tools/src/enterprise/control-plane/release-admission.ts`
- `tools/src/enterprise/data-plane/model.ts`
- `tools/src/enterprise/data-plane/durable-execution-orchestrator.ts`
- `tools/tests/enterprise-execution-platform.test.js`
- `kernel/schemas/capability.v2.schema.json`
- `kernel/schemas/sda-capability-bundle.schema.json`
- `kernel/schemas/execution-request.schema.json`
- `kernel/schemas/provider-profile.schema.json`
- `kernel/schemas/physical-execution-policy.schema.json`
- `kernel/schemas/orchestration-event.schema.json`
- `kernel/schemas/release-admission.schema.json`

