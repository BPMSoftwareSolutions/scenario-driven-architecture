# SDA as an enterprise capability operating system

## Target architecture, governance model, and adoption blueprint

**Status:** Proposed north-star architecture; not a claim of production availability  
**Research date:** 2026-08-10  
**Repository baseline:** `74af99f` (`main`)  
**Audience:** Enterprise architects, platform engineers, capability owners, security and risk leaders, SREs, provider teams, and technology executives  
**Scope:** Capability authority, provider admission, execution, Kubernetes realization, evidence, AI governance, multi-region operation, and enterprise operating model

## Decision

Evolve Scenario-Driven Architecture (SDA) into a governed enterprise capability operating system with this division of responsibility:

- people and agents author business intent as capability authority;
- the SDA semantic control plane compiles, verifies, signs, admits, and distributes that authority;
- the SDA execution plane admits requests, binds responsibilities to eligible providers, and evaluates outcomes;
- specialized providers perform physical work without owning the capability's meaning;
- Kubernetes reconciles the provider ecosystem and its runtime prerequisites;
- an evidence spine proves the path from admitted intent to realized experience.

The defining architectural rule is:

> Business architecture and infrastructure architecture meet without merging.

Kubernetes is authoritative for the desired and observed physical state of admitted provider deployments. It is not authoritative for capabilities, obligations, outcomes, or promised experiences. SDA is authoritative for meaning and proof. It does not replace Kubernetes scheduling, health, networking, scaling, or resource lifecycle.

This architecture treats "operating system" as an enterprise-platform metaphor, not as a claim that SDA replaces a host operating system, container runtime, workflow engine, service mesh, database, broker, or Kubernetes itself.

## Executive summary

Enterprises usually encode one business capability repeatedly: in tickets, API handlers, workflow definitions, topics, schemas, service code, infrastructure manifests, dashboards, and operational memory. Those representations drift because no governed identity binds the promise to its execution and proof.

SDA can establish that binding. A capability is authored once as governed semantic authority: scenarios, responsibilities, input and outcome contracts, obligations, observable conditions, promised experiences, and evidence requirements. The control plane compiles that authority into immutable, content-addressed release material. At runtime, the execution plane selects only providers admitted for the required responsibility, contracts, environment, region, data class, and workload profile. Kubernetes keeps those providers physically available. The evidence spine then determines whether a completed physical execution produced an admissible outcome and whether that outcome actually closed the obligation and realized the promised experience.

The result is a different operating model:

- teams ship capabilities and reusable providers, not isolated application stacks;
- provider implementations can change without changing capability meaning;
- language runtimes specialize instead of becoming competing semantic frameworks;
- AI results enter the same governed outcome-admission path as deterministic providers;
- multi-region placement can vary while semantic responsibility remains stable;
- enterprise architecture becomes queryable from promise to physical execution and back.

The current repository contains important foundations for this direction: v2 capability, responsibility, obligation, evidence, and experience schemas; immutable capability-bundle and release-admission contracts; an outer execution envelope; physical execution policy; provider profiles; orchestration testimony; and deterministic in-process reference tests. It does **not** yet contain a production Kubernetes operator, distributed registries, durable external execution and evidence stores, production identity and policy integrations, or multi-region runtime proof. The target state in this paper must therefore be implemented and admitted in stages.

## Architectural proposition

The enterprise expresses capabilities as governed promises. SDA determines which bounded responsibilities must be exercised, which providers are eligible to exercise them, what evidence must be produced, and whether admitted outcomes close the promises. Kubernetes continuously maintains the physical provider ecosystem capable of doing the work.

```text
WHY             Promised experience
                   |
WHAT            Capability and obligation
                   |
RESPONSIBILITY  Scenario and event
                   |
HOW             Admitted platform mechanic
                   |
WHERE           Provider, region, and Kubernetes
                   |
PHYSICS         CPU, GPU, network, storage, external systems

PROOF FLOWS BACK IN THE OPPOSITE DIRECTION

Physics
   -> Kubernetes status and physical observations
   -> provider testimony
   -> candidate outcome
   -> outcome admission
   -> obligation closure
   -> experience realization
```

No level may silently stand in for another. A healthy Pod does not prove an obligation. A signed provider response does not prove that the response is correct. A contract-conforming outcome does not necessarily prove that a customer-visible promise was realized. Each transition requires explicit authority and evidence.

## Normative language

The terms **MUST**, **MUST NOT**, **SHOULD**, **SHOULD NOT**, and **MAY** express target-state requirements in this paper. They do not imply that the current repository already satisfies the requirement.

## Core vocabulary

| Term | Meaning |
| --- | --- |
| Capability | A governed composition of scenarios that exists to realize one or more promised experiences. |
| Capability authority | The canonical, consumer-meaning definition of a capability. It contains no selected provider, cluster coordinate, source path, or runtime class. |
| Scenario | The smallest independently executable and provable semantic unit: admitted input, one event, one bounded responsibility, and one outcome. |
| Responsibility | The stable statement of work exercised by a scenario event. It remains stable when provider, language, deployment, or vendor changes. |
| Obligation | The truth that must be established for an outcome and promised experience to close. |
| Observable condition | A governed condition evaluated from admitted evidence. |
| Promised experience | The actor-facing value that explains why an obligation exists. |
| Provider | A separately owned implementation authorized to exercise one or more responsibilities. A provider never owns the capability merely because it executes part of it. |
| Provider profile | A versioned declaration of a provider's operational characteristics, constraints, interfaces, resource needs, and conformance evidence. |
| Capability bundle | An immutable, content-addressed package that carries or references authority, contracts, bindings, provenance, evidence, and signatures. |
| Release admission | An environment-specific decision that a particular bundle and provider-binding set may be deployed. |
| Provider testimony | An attributable claim by a provider about what it executed and produced. Testimony is evidence input, not automatic truth. |
| Candidate outcome | The proposed outcome constructed from provider output before outcome admission. |
| Admitted outcome | A candidate that conforms to the required contract, authority, policy, lineage, and evidence rules. |
| Experience closure | The explicit disposition derived after observable conditions and obligations have been evaluated. |
| SDA semantic control plane | The logically centralized authority, compilation, compatibility, policy, conformance, signing, registry, and release-admission capability. |
| SDA execution plane | The region-local request admission, provider resolution, orchestration, contract admission, evidence capture, and closure capability. |
| Kubernetes infrastructure control plane | The Kubernetes control plane that reconciles physical resources. It must not be confused with the SDA semantic control plane. |

## Non-negotiable laws

### 1. Authority law

Capability meaning MUST be authored in canonical authority and changed through its governed lifecycle. Generated code, interface descriptions, Kubernetes objects, dashboards, and evidence indexes are projections or observations; none is a competing source of business truth.

### 2. Separation law

Capability authority MUST NOT contain a selected provider, runtime language, image, queue, cluster, namespace, scaling implementation, or secret. Operational binding authority may select those mechanics without rewriting the capability.

### 3. Provider law

A provider MAY claim only the bounded responsibilities and profiles for which it has current admission evidence. Provider identity MUST be immutable at the executed-version level.

### 4. Admission law

Nothing becomes trusted merely because it was produced. Authority, provider releases, environment releases, execution requests, provider testimony, candidate outcomes, and evidence each cross a distinct admission boundary.

### 5. Evidence law

Every consequential disposition MUST identify the authority, subject, evidence, policy, and evaluator that established it. Missing or stale evidence produces `NOT_OBSERVABLE`; it MUST NOT be converted to success.

### 6. Reconciliation law

Kubernetes reconciles declared provider realization. It MUST NOT evaluate business obligations or promised experiences. SDA may consume Kubernetes observations as physical evidence, but Kubernetes status is not semantic closure.

### 7. Portability law

Semantic portability means preserving the same responsibility, outcome contract, obligation, and promised experience while allowing provider and physical realization to differ. It does not require identical infrastructure in every region.

### 8. Replacement law

Replacing a provider MUST create new operational or release authority and new evidence. It need not change capability authority when the responsibility and outcome semantics are unchanged.

## Target enterprise architecture

```mermaid
flowchart TB
    I["Human or agent intent"] --> A["Capability authority<br/>Gherkin, contracts, responsibilities,<br/>obligations, experiences, evidence requirements"]

    subgraph SCP["SDA semantic control plane"]
        C["Compile and canonicalize"]
        V["Schema, semantic, compatibility,<br/>security, and conformance gates"]
        B["Signed capability and release bundles"]
        R["Capability, provider, and evidence registry"]
        C --> V --> B --> R
    end

    A --> C
    R --> D["Region-local bundle cache and release projection"]

    subgraph SEP["SDA execution plane"]
        G["HTTP, message, MCP, agent, CLI, and SDK gateways"]
        X["Request admission and idempotency"]
        O["Durable orchestration"]
        P["Policy and provider resolution"]
        K["Atomic Scenario Kernel attempt"]
        G --> X --> O --> P --> K
    end

    D --> G

    subgraph PE["Admitted provider ecosystem"]
        N["Node interaction providers"]
        PY["Python AI and data providers"]
        J["Java streaming and integration providers"]
        CS["C# enterprise-service providers"]
        GO["Go operators and gateways"]
        E["Databases, queues, SaaS, models, and external systems"]
    end

    K --> PE

    subgraph K8S["Kubernetes physical reconciliation substrate"]
        OP["SDA provider operator"]
        WR["Deployments, Jobs, Services,<br/>HPA or KEDA, policies, identity,<br/>storage, queues, and telemetry"]
        OP --> WR
    end

    D --> OP
    K8S -. "readiness and physical observations" .-> SEP
    PE <--> K8S

    PE --> T["Provider testimony"]
    T --> CO["Candidate outcome"]
    CO --> OA["Outcome admission"]
    OA --> OB["Obligation evaluation"]
    OB --> EX["Experience disposition"]
    T --> ES["Append-only evidence spine"]
    OA --> ES
    OB --> ES
    EX --> ES
```

### Plane responsibilities

| Layer | Owns | Must not own |
| --- | --- | --- |
| Human and agent authoring | Domain language, intent, examples, promises, obligations, review | Runtime selection, credentials, cluster manifests |
| SDA semantic control plane | Canonical authority, schemas, compilation, compatibility, provider requirements, signatures, policy, conformance, release admission | Synchronous execution of every scenario attempt |
| SDA execution plane | Authenticated request admission, tenancy, idempotency, durable state, provider resolution, dispatch, contract admission, outcome and obligation evaluation | New business meaning hidden in orchestration code |
| Provider ecosystem | Bounded physical mechanics and attributable testimony | Capability ownership, self-admission, obligation closure |
| Kubernetes | Scheduling, placement, replicas, health, autoscaling, network policy, workload identity integration, volume lifecycle, provider readiness | Business meaning, outcome truth, customer-experience closure |
| Evidence spine | Immutable lineage, evidence admission, dispositions, retention, query projections | Reinterpreting authority or using telemetry correlation as proof |

The SDA semantic control plane SHOULD be logically centralized but physically resilient. The execution plane SHOULD run from cached, immutable, admitted bundles so a transient central-control-plane outage does not stop already authorized work. New releases, provider changes, or policy refreshes may fail closed while existing executions continue under an explicit cache-validity policy.

## Capability authority: intent authored once

### Gherkin is the human surface, not the whole authority

Gherkin is valuable because it keeps scenarios focused on context, event, and observable outcome. The official Cucumber reference defines `Given` as initial context, `When` as an event or action, and `Then` as an expected observable result. It also recommends hiding implementation details from the scenario. That aligns with SDA's semantic boundary ([Cucumber Gherkin reference](https://cucumber.io/docs/gherkin/reference/)).

```gherkin
Feature: Resolve damaged equipment claims

  Scenario: Resolve an eligible damage claim
    Given an admitted claim and supporting evidence
    When claim eligibility is resolved
    Then the customer has an approved remedy available
```

The text alone is intentionally insufficient for machine admission. The governed authority behind it MUST also identify:

- the capability, scenario, input, event, responsibility, outcome, obligation, conditions, evidence contract, and promised-experience identities;
- input and outcome contract versions and digests;
- admissible failure and `NOT_OBSERVABLE` dispositions;
- interface intent and data classification;
- provider requirements expressed as capabilities and constraints, not implementations;
- transition and composition authority where scenarios interact;
- compatibility and evolution rules;
- ownership and approval authority.

This preserves a readable business surface without turning natural language into an unbounded programming language.

### Authoring direction and proof direction

Authority is authored from consumer meaning toward required proof:

```text
promised experience
  -> requires obligation
       -> evaluated by observable conditions
            -> proven by an evidence contract
```

Runtime proof moves in reverse:

```text
admitted source facts
  -> resolved provider
       -> provider testimony
            -> admitted evidence
                 -> condition dispositions
                      -> obligation disposition
                           -> experience disposition
```

The distinction between outcome, experience, and evidence in the [tooling capability refactoring strategy](sda-tooling-capability-refactoring-strategy.md) remains mandatory. Evidence exists to prove an outcome; the outcome is not important merely because evidence exists.

## Immutable identity and bundle model

### Two identities must remain visible

The target architecture SHOULD expose at least two content identities even if both are packaged in one artifact:

1. **Capability authority digest** — changes only when semantic meaning changes.
2. **Release bundle digest** — changes when provider bindings, environment policy, projection inputs, approvals, or release evidence change.

This distinction makes provider replacement honest. Moving from `vendor-a.v7` to `vendor-b.v1` can preserve the capability authority digest while producing a new release bundle digest and release-admission receipt.

An execution MUST record both identities, plus the exact provider release and resolution decision used. A mutable tag such as `latest` MUST NOT be execution authority.

### Bundle contents

An admitted bundle SHOULD contain or content-address:

- capability and scenario authority;
- input, outcome, evidence, and interface contracts;
- responsibility and observation bindings;
- compatibility authority;
- provider requirements and the admitted binding set or binding-policy digest;
- canonicalization algorithm and hash algorithm;
- source revision and projector/toolchain digests;
- generated artifact digests;
- SBOM and build provenance references;
- named conformance, security, operability, and resilience evidence;
- policy decision and human-approval receipts;
- signing identity and verification material appropriate to the trust model.

RFC 8785 provides an invariant JSON representation suitable for repeatable hashing and signing ([JSON Canonicalization Scheme](https://www.rfc-editor.org/rfc/rfc8785.html)). The bundle format MUST also define duplicate-key, number, Unicode, included-field, and excluded-field behavior and MUST test it across every supported implementation.

OCI registries are a reasonable distribution option because OCI 1.1 supports non-image artifact types and subject/referrer relationships ([OCI Image and Distribution 1.1](https://opencontainers.org/posts/blog/2024-03-13-image-and-distribution-1-1/)). The SDA content digest must remain independent of registry tags and registry-specific envelopes.

The in-toto Attestation Framework is a useful envelope model because its statement binds an identified subject to a typed predicate and an authenticated envelope ([in-toto Attestation Framework specification](https://github.com/in-toto/attestation/blob/main/spec/README.md)). SLSA provenance and Sigstore can support software-build provenance and signature verification ([SLSA v1.2](https://slsa.dev/spec/v1.2/), [Sigstore verification](https://docs.sigstore.dev/cosign/verifying/verify/)). These mechanisms establish origin and integrity. They do not, by themselves, prove a business outcome or satisfy an SDA obligation.

## Provider model

### Provider as a bounded organizational asset

A provider implements a stable responsibility such as:

- extract admitted document facts;
- determine identity confidence;
- execute a payment;
- deliver a notification;
- persist an artifact;
- evaluate a policy;
- perform model inference;
- coordinate a durable wait;
- invoke an external enterprise system.

A provider release MUST declare:

- immutable provider identity and version;
- artifact or image digest;
- supported responsibility identities;
- accepted input and produced outcome/evidence contract digests;
- interface and protocol profiles;
- concurrency, ordering, idempotency, and cancellation behavior;
- resource and scaling profiles;
- region, residency, data-classification, and tenancy constraints;
- workload identity and authorization requirements;
- failure taxonomy, retry safety, and compensation support;
- conformance, security, performance, upgrade, and rollback evidence;
- owner, support tier, SLO class, deprecation state, and evidence expiry.

### Eligibility is a decision, not a label

Provider resolution MUST evaluate the intersection of:

```text
responsibility and contract compatibility
AND current provider admission evidence
AND release-authorized provider set
AND environment and region
AND tenant and subject policy
AND data classification and residency
AND workload and resource class
AND SLO, cost, quota, and saturation state
AND incident, suspension, and deprecation state
```

Two binding modes are valid:

- **Static release binding:** the release pins one exact provider release.
- **Policy-constrained late binding:** the release pins a finite eligible provider set and a resolution-policy digest; the execution records the exact selected provider and decision receipt.

Late binding MUST NOT mean unbounded service discovery. Every possible provider must already be admitted by the release.

### Provider admission lifecycle

```text
PUBLISHED
  -> QUALIFIED
  -> ADMITTED
  -> DEGRADED or SUSPENDED
  -> RETIRED
```

Admission SHOULD be time-bounded where evidence can become stale. A provider owner MUST NOT be able to self-issue the final admission receipt for its own security, conformance, or regulatory obligations.

## Kubernetes as the provider operating system

Kubernetes controllers continuously move observed state toward declared desired state ([Kubernetes controllers](https://kubernetes.io/docs/concepts/architecture/controller/)). Custom resources and controllers form a declarative API, and the Operator pattern encodes operational knowledge behind that API ([Kubernetes custom resources](https://kubernetes.io/docs/concepts/extend-kubernetes/api-extension/custom-resources/), [operator pattern](https://kubernetes.io/docs/concepts/extend-kubernetes/operator/)). This is a strong fit for provider realization.

It is not a fit for storing all SDA business executions. Kubernetes guidance describes custom resources as relatively small, relatively infrequently updated configuration objects and advises against using them for high-bandwidth access, large application data, or thousands of end-user records. Therefore:

> The Kubernetes API stores desired provider realization and bounded readiness status. It does not store the evidence spine or create one custom resource per business execution.

### Conceptual API resources

The following resources are proposed architectural contracts, not finalized CRDs:

| Resource | Scope | Purpose | Contains | Must not contain |
| --- | --- | --- | --- | --- |
| `SdaProvider` | Cluster-scoped projection | Declares one immutable provider release and the responsibilities/contracts it implements | Provider manifest digest, artifact digest, supported responsibilities, evidence refs, owner | Capability meaning, credentials, customer input |
| `SdaProviderProfile` | Cluster-scoped projection | Declares one reusable operational realization profile | Runtime class, resources, concurrency, scaling, placement, data class, residency, SLO class | Business rules, provider secrets |
| `SdaProviderDeployment` | Namespace | Requests an instance or capacity pool for one provider/profile | Exact refs, config/secret refs, queue/storage bindings, rollout policy | Secret values, obligation state, execution history |
| `SdaCapabilityRelease` | Namespace | Projects an already admitted environment release into a cluster/region | Capability digest, release bundle digest, admission receipt digest, provider-binding set, interface and placement projections | A duplicate editable copy of capability authority |

The enterprise registry remains the source of admitted provider and profile records. Cluster-scoped resources are verified, immutable projections used for local resolution and reconciliation. Changing an immutable provider or profile spec requires a new versioned object and new admission; an operator must reject in-place semantic mutation.

### Illustrative provider declaration

```yaml
apiVersion: platform.sda.dev/v1alpha1
kind: SdaProvider
metadata:
  name: document-intelligence-v4
spec:
  providerId: document-intelligence.v4
  providerManifestDigest: sha256:PROVIDER_MANIFEST
  artifact:
    image: registry.example.com/sda/document-intelligence@sha256:IMAGE
  supports:
    - responsibilityId: extract-admitted-document-facts
      inputContractDigest: sha256:DOCUMENT_INPUT_V3
      outcomeContractDigest: sha256:DOCUMENT_FACTS_V3
      evidenceContractDigest: sha256:DOCUMENT_EVIDENCE_V2
  admission:
    receiptRef: oci://registry.example.com/sda/receipts/document-intelligence@sha256:RECEIPT
    receiptDigest: sha256:RECEIPT
```

```yaml
apiVersion: platform.sda.dev/v1alpha1
kind: SdaProviderProfile
metadata:
  name: gpu-document-processing-v2
spec:
  profileId: gpu-document-processing.v2
  providerRef:
    name: document-intelligence-v4
  runtimeClass: python
  resources:
    accelerator: nvidia.com/gpu
    acceleratorCount: 1
    memory: 8Gi
  constraints:
    permittedRegions: [us-east, us-west]
    dataResidency: [US]
    maximumDataClassification: RESTRICTED
  scaling:
    mode: QueueBacked
    minimumReplicas: 0
    maximumReplicas: 100
    signal: QUEUE_DEPTH
    target: 5
```

The API version is intentionally `v1alpha1`: field names and scopes require design review, security threat modeling, and conformance tests before stability is claimed.

### Reconciled physical resources

The SDA provider operator MAY project a provider deployment into:

| Declared need | Likely Kubernetes realization |
| --- | --- |
| Long-running stateless provider | `Deployment`, `ReplicaSet`, `Pod` |
| Bounded isolated execution | `Job` |
| Stable network endpoint | `Service` and, where required, Gateway resources |
| Queue-driven scaling | KEDA `ScaledObject`/`ScaledJob` or HPA using external/custom metrics |
| CPU, memory, or custom-metric scaling | `HorizontalPodAutoscaler` using `autoscaling/v2` |
| Failure-domain distribution | topology spread constraints, affinity, taints, and tolerations |
| Workload identity | `ServiceAccount` plus the cluster's identity integration |
| Network isolation | default-deny and provider-specific `NetworkPolicy` |
| Configuration | immutable `ConfigMap` or external configuration reference |
| Secrets | logical external-secret or CSI reference; never plaintext in SDA authority |
| Durable data | PVC, database, or object-store binding selected by admitted profile |
| Message delivery | broker/topic/queue binding with identity and policy |
| Observability | OpenTelemetry collector/exporter configuration and health probes |
| Availability | readiness/startup/liveness probes, disruption budget, rollout strategy |

Kubernetes HPA supports resource, custom, external, and multiple metrics in `autoscaling/v2` ([Horizontal Pod Autoscaling](https://kubernetes.io/docs/concepts/workloads/autoscaling/horizontal-pod-autoscale/)). KEDA can create a Job per queue event for bounded work ([KEDA scaling Jobs](https://keda.sh/docs/2.20/concepts/scaling-jobs/)). Neither should be selected implicitly: the provider profile must declare the workload model, scaling signal, bounds, drain behavior, and evidence required to show that scaling remains safe.

NetworkPolicy enforcement depends on a supporting network plugin and defaults to open traffic when no isolating policy selects a Pod ([Kubernetes NetworkPolicy](https://kubernetes.io/docs/concepts/services-networking/network-policies/)). The operator MUST report `NOT_OBSERVABLE` or `NOT_READY` when a required cluster capability is absent; it must not emit a policy object and assume it is enforced.

### Reconciliation contract

Every SDA custom resource SHOULD use conventional `spec` and `status` separation:

- `spec` references immutable admitted authority and declares desired physical state;
- `status.observedGeneration` identifies the generation actually reconciled;
- conditions include explicit `True`, `False`, or `Unknown` states with stable reason codes;
- projected resources are identified by API version, kind, namespace, name, and UID;
- status records the exact provider manifest, release bundle, operator, and projection-policy digests;
- finalizers protect required evidence publication and external-resource cleanup;
- reconciliation is idempotent and safe after restart;
- deletion semantics are explicit and do not delete retained business evidence.

Recommended conditions include `Accepted`, `SupplyChainVerified`, `PolicyAccepted`, `DependenciesReady`, `WorkloadReady`, `CapacityReady`, `EvidenceSinkReady`, `RolloutComplete`, and aggregate `Ready`. `Ready=True` means the physical provider is eligible to receive work under its profile. It does not mean any scenario obligation is satisfied.

### What Kubernetes must never decide

The operator MUST NOT:

- interpret Gherkin;
- invent or change a responsibility;
- select an unadmitted provider;
- treat Pod or Job completion as outcome conformance;
- evaluate a customer or regulatory obligation;
- mark a promised experience realized;
- store raw customer evidence in CRD status;
- use mutable image tags as authority;
- make cluster-local edits to a signed capability bundle;
- hide a failed conformance or policy gate behind a healthy Deployment.

## Admission model

"Admitted" must always name the subject and gate. The architecture has several distinct admission boundaries:

| Boundary | Subject | Principal checks | Output |
| --- | --- | --- | --- |
| Authority admission | Capability source and compiled semantic authority | Schema, semantic closure, compatibility, ownership, policy | Authority digest and admission evidence |
| Provider admission | Provider release and profile | Responsibility/contract conformance, security, supply chain, NFRs, support | Provider admission receipt |
| Release admission | Capability bundle plus provider-binding set for an environment | Required named gates, region, residency, approvals, rollout and rollback | Release admission receipt |
| Kubernetes API admission | Desired physical resource | Authentication, authorization, API policy, workload restrictions | Stored or rejected Kubernetes object |
| Execution admission | One bundle-pinned request | Identity, tenant, purpose, idempotency, policy, deadline, bundle and scenario | Admitted execution record |
| Testimony admission | Provider claim and referenced artifacts | Issuer identity, authorization, signature, freshness, lineage, contract | Admitted testimony |
| Outcome admission | Candidate outcome | Outcome contract, semantic authority, policy, evidence sufficiency | Admitted or rejected outcome |
| Obligation evaluation | Admitted outcome and evidence | Observable-condition evaluators | `SATISFIED`, `NOT_SATISFIED`, or `NOT_OBSERVABLE` |
| Experience closure | Obligation dispositions | Declared closure rule | `REALIZED`, `NOT_REALIZED`, or `NOT_OBSERVABLE` |

Kubernetes authorization and admission occur in the Kubernetes API path after authentication and authorization ([Kubernetes API access control](https://kubernetes.io/docs/reference/access-authn-authz/)). These controls protect cluster state. They cannot replace SDA authority, provider, release, execution, or outcome admission.

## Enterprise execution model

### Keep the Scenario Kernel atomic

The five-step kernel remains one in-process scenario attempt:

```text
admit input
  -> resolve event authority
  -> execute responsibility
  -> admit outcome
  -> resolve disposition
```

Durability, retries, waits, approvals, compensation, idempotency, provider resolution, and quarantine belong in the outer execution envelope described by the [architecture-at-scale review](architecture-at-scale-and-enterprise-evolution.md). Splitting the five steps into network services would introduce failure boundaries inside a deliberately small semantic law.

### Runtime sequence

1. An HTTP, message, MCP, agent, CLI, SDK, or internal interface receives a request.
2. The gateway authenticates the caller and establishes tenant, subject, purpose, and trace context.
3. Execution admission verifies the exact release bundle digest, scenario identity, input contract, policy, deadline, and idempotency key.
4. The durable orchestrator creates or returns the deduplicated execution record.
5. Provider resolution selects one provider from the finite release-authorized set and records the resolution-policy decision.
6. Dispatch carries the execution, root, attempt, capability, scenario, responsibility, provider, contract, tenant, and bundle identities.
7. Kubernetes makes the provider physically reachable or schedules an isolated Job; infrastructure status remains physical testimony.
8. One provider executes one bounded responsibility and emits attributable testimony plus candidate output or artifact references.
9. Testimony admission verifies identity, authorization, digest, lineage, time, and evidence contract.
10. Outcome admission validates the candidate against the outcome contract and semantic authority.
11. Observable-condition evaluators derive an obligation disposition from admitted evidence.
12. The closure rule derives the promised-experience disposition.
13. Every step appends an immutable record to the evidence spine and updates query projections.

### Separate physical and semantic state

Physical orchestration state and semantic closure MUST remain separate:

| Physical state | Semantic state | Meaning |
| --- | --- | --- |
| `COMPLETED` | `OUTCOME_ADMITTED` / `SATISFIED` / `REALIZED` | Physical work and semantic promise both closed. |
| `COMPLETED` | `OUTCOME_REJECTED` | The provider finished, but its candidate did not conform. |
| `COMPLETED` | `NOT_SATISFIED` | The output was admissible, but evidence disproved an obligation. |
| `COMPLETED` | `NOT_OBSERVABLE` | Physical work finished, but required proof is absent or stale. |
| `FAILED` | no outcome | Physical work failed before a candidate outcome existed. |
| `TIMED_OUT` | `NOT_OBSERVABLE` | Required evidence or outcome was not established by the deadline. |

`COMPLETED` is never a synonym for `SATISFIED`.

### Delivery and effects

The execution plane SHOULD assume at-least-once delivery across brokers and networks. It MUST use stable execution and idempotency identities, inbox/deduplication records, replay-safe artifact writes, bounded retries, destination-specific idempotency where available, transactional outbox patterns where appropriate, and poison-work quarantine.

The platform MUST NOT claim universal exactly-once execution. It may claim effectively-once business effects only for a named provider and destination profile with current evidence.

## The evidence spine

### Purpose

The evidence spine is the enterprise nervous system for capability execution. It preserves the universal chain:

```text
Intent
  -> capability authority
  -> scenario responsibility
  -> execution request
  -> provider binding
  -> physical execution
  -> provider testimony
  -> candidate outcome
  -> outcome admission
  -> obligation closure
  -> experience realization
```

Every edge MUST carry immutable identities or content digests. The evidence spine is not one oversized log record. It is an append-only set of typed, content-addressed records with independently governed retention, visibility, and indexes.

### Minimum evidence identity

An enterprise evidence record SHOULD be able to identify, directly or by immutable reference:

- evidence type, schema version, ID, digest, producer, and timestamp;
- execution, root execution, parent execution, and attempt;
- capability authority, release bundle, scenario, responsibility, obligation, condition, and experience;
- provider, provider profile, provider manifest, artifact/image, and workload identity;
- cluster, region, namespace, workload kind/name/UID, and relevant Pod or Job UID;
- input, candidate output, admitted outcome, and artifact digests;
- contract IDs, versions, and digests;
- policy decision IDs, policy bundle digests, reason codes, and evaluator identities;
- trace and span IDs as correlation attributes;
- signature or attestation envelope and verification result;
- retention class, data classification, legal hold, and redaction policy.

Raw evidence content MAY remain in a protected object or record store. Query indexes SHOULD carry the minimum identifiers and bounded attributes needed for navigation. High-cardinality execution IDs belong in traces, logs, and evidence indexes, not metric labels.

### Testimony is not truth

A signature proves who signed particular bytes under a trust policy. It does not prove those bytes describe reality. Provider testimony becomes useful only after the system verifies:

- the signer was authenticated;
- that signer was authorized for the responsibility and release;
- the testimony references the admitted execution, input, provider, and bundle;
- the evidence contract is satisfied;
- timestamps and freshness are acceptable;
- referenced artifacts match their digests;
- independent observations required by policy are present;
- outcome and obligation evaluators are themselves admitted.

The architecture SHOULD support multiple evidence issuers where independence matters. For example, a provider may report a completed payment request while a ledger observer independently reports the financial posting.

### Storage and query architecture

The evidence system SHOULD separate:

1. an append-only event or ledger store for durable records;
2. content-addressed object storage for larger artifacts;
3. relational, search, and graph projections for operational queries;
4. OpenTelemetry export for traces, metrics, and logs;
5. retention, deletion, legal-hold, and privacy controls.

OpenTelemetry gives polyglot systems common traces, metrics, logs, resources, and semantic conventions ([OpenTelemetry signals](https://opentelemetry.io/docs/concepts/signals/), [semantic conventions](https://opentelemetry.io/docs/specs/semconv/)). SDA evidence remains canonical; OpenTelemetry is a projection and correlation mechanism. OpenTelemetry baggage has no built-in integrity protection and may cross unintended boundaries, so baggage MUST NOT be treated as trusted authority or used for secrets and sensitive evidence ([OpenTelemetry baggage security](https://opentelemetry.io/docs/concepts/signals/baggage/)).

### Enterprise queries

The target query model should answer questions such as:

- Which promised experiences failed to close in a given period?
- Which executions completed physically but had their outcomes rejected?
- Which providers produce the most contract rejections, retries, or `NOT_OBSERVABLE` dispositions?
- Which capabilities and releases depend on provider profile `X`?
- Which promised experiences are at risk if cluster or region `Y` is unavailable?
- Which outcomes were produced under capability authority digest `A` and release bundle digest `B`?
- Which physical mechanics and policy decisions established a financial disposition?
- Where was provider testimony admitted but the obligation was not satisfied?
- Which AI outcomes used model, prompt, retrieval corpus, evaluator, or tool version `Z`?
- Which provider admissions are approaching evidence expiry?

The query projection is derived and rebuildable. It MUST NOT become authority.

### Operator view

An execution query should converge on a view like:

```text
Execution              01K...
Capability             customer-damage-claim-resolution
Capability authority   sha256:CAPABILITY...
Scenario               resolve-eligible-damage-claim
Promised experience    approved remedy available to customer
Release bundle         sha256:BUNDLE...
Responsibility         assess-damage-evidence
Provider               damage-classifier.v4
Provider manifest      sha256:PROVIDER...
Kubernetes execution   cluster-us-east-2 / claims-prod / job-...
Physical state         COMPLETED
Provider testimony     ADMITTED
Candidate outcome      sha256:RESULT...
Outcome contract       document-damage-assessment.v3 / CONFORMS
Obligation             SATISFIED
Experience             REALIZED
```

Each displayed disposition should link to the authority and evidence that produced it.

## Worked capability: damaged-equipment claim resolution

### Semantic authority

```text
Capability
  customer-damage-claim-resolution

Scenario
  resolve-eligible-damage-claim

Responsibility chain
  admit claim and evidence
  -> assess document and image facts
  -> resolve policy eligibility
  -> determine remedy
  -> publish remedy availability

Promised experience
  approved remedy is available to the customer

Obligation
  an eligible admitted claim has exactly one authorized remedy

Evidence requirements
  admitted claim digest
  damage-assessment testimony
  policy-decision receipt
  remedy-system posting receipt
  customer-availability observation
```

### Possible provider realization

| Responsibility | Admitted provider class | Why that runtime may fit |
| --- | --- | --- |
| Customer interaction | Node interface provider | HTTP, real-time, MCP, or agent interaction |
| Image damage assessment | Python AI provider | Model, GPU, evaluation, and data ecosystem |
| Claim event processing | Java streaming provider | Partitioned broker processing and enterprise integration |
| Policy and system-of-record integration | C# enterprise provider | Existing enterprise and transactional estate |
| Provider reconciliation and gateways | Go platform provider | Kubernetes operator and high-concurrency cloud-native mechanics |

The table is a physical possibility, not capability authority. Another admitted implementation can replace any row while preserving responsibility and outcome contracts.

### Closure example

A Python Job can finish successfully and emit a damage score. That fact establishes only physical completion and provider testimony. SDA still verifies the exact model and provider identity, admits the result against the damage-assessment contract, obtains the policy and remedy evidence, evaluates the claim obligation, and observes that the remedy is actually available through the promised channel. Only then is the experience `REALIZED`.

## Safe AI and agent participation

### Probabilistic capability inside deterministic governance

AI output MUST enter as provider testimony and a candidate outcome:

```text
AI inference
  -> attributable provider testimony
       -> candidate outcome
            -> contract and policy admission
                 -> obligation evaluation
                      -> experience disposition
```

Deterministic governance does not make the model deterministic. It makes the conditions under which probabilistic output may influence an enterprise outcome explicit, versioned, observable, and reviewable.

### AI evidence profile

An AI provider profile SHOULD be able to record or immutably reference:

- model identity, artifact digest, version, and serving configuration;
- container image, framework, accelerator, and provider manifest digests;
- system prompt and prompt-template digests;
- inference parameters and random seed where meaningful;
- retrieval query, corpus/snapshot digest, document references, and ranking configuration;
- tool catalog digest, actual tool calls, arguments or protected references, and results;
- input and result digests;
- safety, quality, calibration, and domain-evaluation results;
- confidence or uncertainty values with their defined interpretation;
- human-review request and decision where required;
- policy decision, provider identity, tenancy, region, and purpose;
- redaction, retention, and data-classification handling.

Prompts, retrieved documents, and model output can contain sensitive or regulated data. The default SHOULD be protected references and digests, not unrestricted duplication into telemetry. Retention and access policy must be part of the evidence contract.

### AI admission rules

- A confidence score MUST NOT be treated as truth without a governed threshold and evaluator.
- A model provider MUST be admitted for a named responsibility and population, not for generic enterprise truth.
- Predeployment test evidence MUST be paired with runtime monitoring and incident feedback.
- Model, prompt, corpus, tool, evaluator, or safety-policy changes MUST produce new operational authority and compatibility review.
- High-consequence outcomes SHOULD require independent deterministic checks or human approval.
- Agents MAY choose among tools only within a release-authorized tool/provider set and policy envelope.
- Tool descriptions and annotations are untrusted input unless received from an admitted server. The MCP specification makes a similar trust distinction for tool annotations ([MCP tools specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)).

The NIST AI Risk Management Framework and its Generative AI Profile emphasize governance, provenance, predeployment testing, measurement, and incident disclosure; those concerns map naturally to SDA provider profiles and evidence requirements ([NIST AI RMF Generative AI Profile](https://www.nist.gov/publications/artificial-intelligence-risk-management-framework-generative-artificial-intelligence)).

## Multi-region and federation

### Semantic portability, physical diversity

The multi-region rule is:

```text
same capability authority digest
same scenario responsibility
same outcome contract
same obligation
same promised experience

possibly different release bundle digest
different admitted provider
different cluster and region
different queue, storage, model, or SaaS realization
```

The release bundle may differ because provider bindings, policy, encryption, residency, and deployment evidence differ. Both the stable semantic identity and region-specific release identity must remain visible.

### Regional architecture

```mermaid
flowchart TB
    CP["Enterprise SDA semantic control plane<br/>authority, registry, compatibility, admission"]
    CP -->|"signed admitted release"| USE["US-East execution plane and Kubernetes"]
    CP -->|"signed admitted release"| USW["US-West execution plane and Kubernetes"]
    CP -->|"signed admitted release"| EU["EU execution plane and Kubernetes"]
    USE --> ES["Federated evidence spine"]
    USW --> ES
    EU --> ES
```

Each region SHOULD have:

- a verified immutable-bundle cache;
- region-local request admission and provider resolution;
- region-local durable orchestration and idempotency state;
- admitted provider deployments and capacity evidence;
- local policy enforcement and workload identity;
- local evidence buffering and protected artifact storage;
- an explicit continuity and evacuation policy.

The global control plane distributes authority; it should not be a synchronous dependency of each provider call. A hub-and-spoke workload-distribution model has precedent in the Kubernetes SIG Multicluster Work API, where a hub resource is reconciled onto managed clusters ([Work API overview](https://multicluster.sigs.k8s.io/concepts/work-api/)). SDA may use that pattern or another admitted distribution provider without making it part of semantic authority.

### Routing authority

Provider and region resolution MUST consider:

- data residency and permitted processing locations;
- tenant home-region and contractual constraints;
- data classification and encryption requirements;
- provider and model availability;
- capability and provider SLO classes;
- latency and workload class;
- GPU or specialized hardware;
- quota, saturation, and cost policy;
- regional incident and failover state;
- evidence-store and identity dependencies.

Emergency failover MUST NOT silently violate residency or provider-admission policy. If no eligible destination exists, the correct result is an explicit denied, deferred, or `NOT_OBSERVABLE` disposition.

Active/active execution should be adopted per capability, not as a universal platform goal. Many regulated or stateful capabilities are better served by deterministic home-region routing with tested failover.

## Enterprise capability and provider marketplace

### Discover capabilities, not libraries

The enterprise registry should support discovery by organizational meaning and proven operating characteristics:

```text
identity-verification.v4
  Responsibilities
    verify-presented-identity
    produce-identity-confidence
  Outcome contracts
    identity-verification-result.v4
  Providers
    internal-identity-service.v6
    vendor-a.v3
    vendor-b.v1
  Profiles
    synchronous-interactive
    asynchronous
    high-assurance
  Regions
    US / EU
  Data class
    PII_HIGH
  SLO classes
    interactive-small
  Conformance
    current named gate receipts
  Owner
    Enterprise Identity Platform
```

The registry SHOULD index:

- capabilities, scenarios, responsibilities, obligations, experiences, and owners;
- schemas, contracts, compatibility, and deprecation;
- providers, profiles, regions, SLOs, workload classes, and cost classes;
- interfaces and protocol projections;
- policies, evidence types, conformance receipts, signatures, and evidence expiry;
- release dependencies and blast-radius relationships;
- incidents, suspensions, migrations, and replacements.

The searchable catalog is a projection of admitted authority and evidence. A portal or graph database may present it, but manual catalog text MUST NOT override source authority.

### Ecosystem leverage

Teams may contribute either capabilities or providers:

- a capability team defines intent, responsibilities, contracts, obligations, evidence, and promised experiences;
- a provider team implements one reusable mechanic and proves its supported profiles;
- the platform team supplies compilation, admission, execution, reconciliation, and evidence services;
- interface teams project admitted capabilities through HTTP, message, MCP, agent, SDK, CLI, or UI surfaces.

This permits capability `A` to reuse providers 1, 2, and 4; capability `B` to reuse 1, 3, and 4; and a newly admitted provider 7 to become eligible anywhere its responsibility, contracts, policies, and profiles match. Reuse is earned through admission, not assumed through shared code.

OpenAPI can describe synchronous HTTP projections, AsyncAPI can describe channels, operations, and messages, and CloudEvents can provide a common event envelope ([OpenAPI specification](https://spec.openapis.org/oas/), [AsyncAPI messages](https://www.asyncapi.com/docs/concepts/asyncapi-document/adding-messages), [CloudEvents](https://cloudevents.io/)). These standards describe interfaces and transport. They do not become competing capability authority.

## Provider replacement

Replacing a provider follows a governed release process:

1. Register the new immutable provider release and profiles.
2. Prove responsibility, input, outcome, evidence, security, tenancy, scale, upgrade, and failure conformance.
3. Run behavioral corpora and, where policy permits, shadow or dual execution against representative traffic.
4. Admit the provider for specific environments, regions, and data classes.
5. Create a new release bundle or binding-policy digest that includes the provider.
6. Obtain environment release admission.
7. Reconcile capacity and readiness in Kubernetes.
8. Canary the new binding while comparing physical and semantic evidence.
9. Roll forward, roll back, suspend, or quarantine using explicit policy.
10. Retire the prior provider only after dependency and retention checks pass.

Applications do not change because interface projections and capability authority remain stable. Operational authority and release evidence do change, and every execution records which provider actually ran.

Provider equivalence is never inferred solely from equal JSON shape. It requires the named behavioral, security, reliability, performance, and regulatory evidence appropriate to the responsibility.

## Security, identity, tenancy, and policy

### Identity

People and client applications SHOULD use enterprise OIDC/OAuth profiles. Workloads SHOULD use short-lived workload identities. SPIFFE defines portable cryptographic workload identity and a stable Workload API for X.509 and JWT SVIDs ([SPIFFE Workload API](https://spiffe.io/docs/latest/spiffe-specs/spiffe_workload_api/)). SPIFFE is a strong provider candidate, not the definition of SDA identity.

Every execution and testimony record MUST identify the authenticated subject or workload without retaining bearer credentials. Trust-domain federation must be explicit in multi-cluster and multi-region designs.

### Authorization and policy

Policy decisions are required at least for:

- authority and bundle admission;
- provider and profile admission;
- environment release and promotion;
- interface invocation and scenario admission;
- provider and region resolution;
- artifact and evidence read/write;
- human approval, replay, compensation, and quarantine release.

Policy inputs include tenant, subject, capability, scenario, responsibility, provider, environment, region, data class, purpose, time, evidence freshness, incident state, and requested effect. Every consequential decision records a policy identity, input digest, decision, and reason codes.

OPA is an implementation candidate because it separates policy decision from enforcement and evaluates structured input ([OPA integration](https://www.openpolicyagent.org/docs/integration)). OPA or any replacement is an admitted policy provider; it is not SDA policy authority itself.

### Tenancy

Tenant identity MUST remain immutable across one root execution and propagate to every child execution, provider request, artifact, testimony, policy decision, trace, and audit event. Namespace separation alone is not sufficient for every threat model; Kubernetes RBAC guidance notes that boundaries within a namespace should be considered weak ([Kubernetes RBAC good practices](https://kubernetes.io/docs/concepts/security/rbac-good-practices/)).

Isolation profiles SHOULD distinguish at least:

- shared workload with logical tenant isolation;
- namespace-per-tenant or tenant group;
- dedicated node pool;
- dedicated cluster;
- dedicated account, subscription, or project;
- region- or sovereignty-specific infrastructure.

The selected profile must be policy-driven and evidenced.

### Secrets and confidential data

Capability authority, bundles, CRDs, testimony, telemetry, and evidence indexes MUST NOT contain secret values. They may contain logical references and required secret capabilities. Kubernetes Secrets are stored unencrypted in etcd unless encryption at rest is configured, and base64 is not encryption ([Kubernetes Secrets good practices](https://kubernetes.io/docs/concepts/security/secrets-good-practices/)). Prefer short-lived credentials and external secret stores resolved through workload identity.

Evidence and artifacts require classification-aware encryption, access, retention, deletion, and legal-hold rules. A digest can still reveal equality or support inference; it is not automatically non-sensitive.

### Supply-chain separation

The platform SHOULD verify both:

- **software supply chain:** source, build, dependency, image, SBOM, provenance, signer;
- **semantic supply chain:** capability authority, contracts, projectors, provider bindings, policies, evaluators, evidence, approvals.

A secure image running the wrong authority is not acceptable. A valid capability bundle executed by an untrusted image is not acceptable. Release admission joins both chains without merging their identities.

## Reliability and failure semantics

### Layered SLOs

SDA SHOULD publish separate service objectives for:

- semantic-control-plane availability and bundle publication;
- release distribution and cache freshness;
- execution admission and deduplication;
- provider resolution and dispatch;
- provider physical availability and capacity;
- outcome-admission latency and rejection rate;
- obligation and experience closure latency;
- evidence durability, indexing lag, and query availability;
- regional recovery, RPO, RTO, and evacuation.

A single platform-availability percentage would hide the distinction between physical readiness and semantic delivery.

### Required failure dispositions

| Condition | Required behavior |
| --- | --- |
| Central control plane temporarily unavailable | Continue already authorized work from verified cache within policy; block new authority or expired policy. |
| Bundle signature or digest invalid | Reject before release or execution. |
| No eligible provider | Deny, defer, or quarantine explicitly; never choose an unadmitted fallback. |
| Kubernetes reports provider unready | Stop dispatch or route only to another release-authorized provider. |
| Provider times out after uncertain side effect | Use destination-specific reconciliation/idempotency; do not retry blindly. |
| Provider completes but outcome contract fails | Preserve testimony, reject candidate outcome, and do not close the obligation. |
| Obligation evaluator unavailable | Record `NOT_OBSERVABLE`; never infer success from provider completion. |
| Evidence sink unavailable | Apply profile-specific fail-closed or durable local-buffer policy; never report final realization before required evidence is durable. |
| Region fails | Fail over only where residency, consistency, provider, and release policy already permit it. |
| Provider evidence expires or security posture changes | Suspend new bindings and identify affected releases and capabilities through the registry graph. |

## Enterprise operating model

### Accountabilities

| Role | Accountable for |
| --- | --- |
| Capability owner | Purpose, consumer, promised experience, obligations, semantic compatibility, business acceptance |
| Domain architect | Vocabulary, contracts, scenario boundaries, cross-capability coherence |
| Provider owner | Provider implementation, profile truth, operability, support, upgrade and rollback evidence |
| SDA platform team | Compiler, registries, execution plane, operator, evidence services, conformance framework |
| Security and risk | Identity, policy, supply chain, data controls, provider and release gates |
| SRE/platform operations | Cluster and provider SLOs, capacity, incidents, continuity, operational evidence |
| AI/model risk owner | AI provider evaluation, intended-use limits, monitoring, human-review and incident controls |
| Auditor/assurance | Independent evaluation of evidence integrity, separation of duties, and control effectiveness |

### Separation of duties

- Capability owners authorize meaning but do not self-attest provider security.
- Provider owners implement mechanics but do not self-admit their provider release.
- Cluster operators reconcile physical state but do not edit signed semantic authority.
- Evidence producers do not unilaterally decide the obligations their evidence is meant to prove.
- Policy administrators do not silently mutate historical policy decisions.
- Emergency operators may invoke only pre-authorized break-glass procedures that generate complete evidence.

### Team delivery model

The target developer workflow becomes:

1. Author or reuse a capability and its scenarios.
2. Define contracts, obligations, observable conditions, evidence, and interface intent.
3. Compile and inspect the authority graph and compatibility result.
4. Resolve gaps in the enterprise provider catalog.
5. Build a new provider only when no admitted provider satisfies a required responsibility/profile.
6. Prove the provider independently.
7. Admit and release the capability through the required environment gates.
8. Observe executions through experience closure, not merely workload health.

Teams still write code and operate services. They stop reauthoring cross-cutting mechanics and business meaning inside every service stack.

## Current foundation and target gaps

### Present in the repository baseline

The baseline already includes:

- v2 capability, scenario, responsibility, obligation, evidence, and promised-experience authority;
- separate responsibility-provider and observation bindings;
- an [`sda-capability-bundle.v1`](../kernel/schemas/sda-capability-bundle.schema.json) schema with RFC 8785, SHA-256, provenance, evidence, and signature fields;
- an [`sda-execution-request.v1`](../kernel/schemas/execution-request.schema.json) schema with tenant, subject, environment, region, purpose, idempotency, and bundle identity;
- [`provider-profile.v1`](../kernel/schemas/provider-profile.schema.json), [`physical-execution-policy.v1`](../kernel/schemas/physical-execution-policy.schema.json), [`policy-decision.v1`](../kernel/schemas/policy-decision.schema.json), [`orchestration-event.v1`](../kernel/schemas/orchestration-event.schema.json), and [`release-admission.v1`](../kernel/schemas/release-admission.schema.json);
- deterministic TypeScript reference implementations for bundle compilation/signing, release admission, request deduplication, provider resolution, retry, quarantine, and five-step-kernel delegation;
- an [enterprise execution reference test](../tools/tests/enterprise-execution-platform.test.js) that proves those boundaries in process.

### Not yet established

The baseline does not establish:

- the four Kubernetes CRDs or an SDA provider operator;
- production container/image packaging for the enterprise runtime;
- external durable execution, idempotency, broker, artifact, and evidence stores;
- production OIDC, workload identity, secret, policy, or signature infrastructure;
- a distributed capability/provider registry and query graph;
- a provider testimony and candidate/admitted-outcome schema family complete enough for this vision;
- independent obligation evaluators across a realistic business capability;
- production load, failure, security, upgrade, or resilience evidence;
- region federation, evacuation, residency enforcement, or evidence replication;
- a marketplace workflow or organizational operating model.

This distinction must remain visible in documentation, demonstrations, and release claims.

## Evolution roadmap

### Phase 0 — Ratify the semantic and trust model

Deliver:

- architecture decision records for the laws in this paper;
- separate capability-authority and release-bundle identities;
- provider release, qualification, testimony, candidate outcome, admitted outcome, and experience-disposition schemas;
- named policy and admission subjects;
- evidence retention and privacy model;
- threat model and separation-of-duties model.

Exit evidence:

- every identity and transition in the intent-to-experience chain has one canonical schema and owner;
- invalid cross-layer substitutions are rejected by fixtures;
- current repository claims distinguish implemented reference behavior from target architecture.

### Phase 1 — Production-shaped semantic control plane

Deliver:

- immutable bundle and provider registries;
- compatibility and provider-eligibility services;
- signature, provenance, SBOM, and named-gate integration;
- environment release admission and region-specific release plans;
- searchable authority and dependency projections.

Exit evidence:

- a release verifies offline from immutable content and receipts;
- provider replacement changes release identity but preserves unchanged capability identity;
- unauthorized or stale providers cannot enter a release.

### Phase 2 — Single-cluster provider operating system

Deliver:

- alpha CRDs and Go operator;
- provider/profile/deployment/release reconciliation;
- workload identity, secret references, default-deny networking, and supply-chain admission;
- Deployment, Job, HPA/KEDA, queue, storage, and telemetry projections;
- cluster-capability discovery and explicit readiness conditions.

Exit evidence:

- the operator deterministically produces the same desired resource graph for the same admitted inputs;
- injected failures and restarts converge without duplicate external effects;
- an unadmitted bundle or provider cannot become `Ready`;
- CRDs contain no customer execution payloads or raw evidence.

### Phase 3 — Durable execution and evidence spine

Deliver:

- production durable orchestration and idempotency;
- broker and interface adapters;
- provider testimony and outcome-admission services;
- append-only evidence, object storage, indexes, and OpenTelemetry projection;
- failure, retry, compensation, replay, quarantine, and continuity runbooks.

Exit evidence:

- a realistic capability crosses at least three specialized provider classes;
- physical completion can be demonstrated independently from outcome admission and experience closure;
- process, node, broker, and provider failures recover under declared RPO/RTO;
- every operator query resolves to immutable authority and evidence.

### Phase 4 — Governed AI capability

Deliver:

- AI provider profile and evidence predicates;
- model, prompt, retrieval, tool, evaluator, and human-approval lineage;
- offline corpus, adversarial, privacy, safety, drift, and rollback gates;
- GPU and quota-aware scheduling and scaling.

Exit evidence:

- model output cannot bypass outcome admission;
- changing model, prompt, corpus, or evaluator produces visible new authority;
- a low-confidence or policy-restricted result routes to an admitted alternative or human review;
- AI incidents are traceable to affected outcomes and experiences.

### Phase 5 — Multi-region federation and marketplace

Deliver:

- region inventory, provider eligibility, and signed release distribution;
- home-region, residency, failover, evidence buffering, and trust federation;
- enterprise capability/provider discovery and lifecycle workflows;
- impact analysis, cost attribution, evidence-expiry, and provider-replacement automation.

Exit evidence:

- the same capability authority executes through different admitted providers in US and EU while preserving outcome and obligation semantics;
- a regional evacuation obeys residency and release policy;
- registry queries identify the exact capability and experience blast radius of a cluster, provider, model, or policy change.

## North-star demonstration

The first enterprise demonstration should implement the damaged-equipment claim capability end to end:

1. A domain owner authors the Gherkin scenario, contracts, obligation, evidence requirements, and promised experience.
2. The control plane compiles and signs capability authority and an environment release.
3. A Node interface accepts the claim and returns the execution identity.
4. A Python provider assesses image/document evidence on an admitted GPU profile.
5. A Java provider processes claim events with partition and idempotency evidence.
6. A C# provider integrates with policy and remedy systems.
7. A Go operator maintains all provider deployments and their Kubernetes prerequisites.
8. The runtime survives duplicate delivery and one transient provider failure.
9. One candidate is deliberately made contract-invalid so physical success and semantic rejection are visible.
10. An admitted path closes the obligation only after remedy availability is independently observed.
11. `show execution <id>` reconstructs the complete chain from promise to Pod/Job and back.
12. One provider is replaced through a new release without changing capability authority or interface consumers.
13. The same semantic authority executes in a second region through a different admitted provider.

This demonstration is complete only when every claim is backed by current, immutable evidence.

## Risks and controls

| Risk | Architectural control |
| --- | --- |
| Gherkin becomes an unbounded programming language | Keep it as a constrained authoring surface; place contracts, bindings, evaluators, and mechanics in governed typed authority. |
| The control plane becomes a central runtime bottleneck | Execute from region-local verified caches; keep the atomic kernel and policy enforcement close to work. |
| Kubernetes becomes a business database | Restrict CRDs to desired provider realization and bounded status; keep executions and evidence external. |
| Provider testimony is mistaken for truth | Separate testimony admission, outcome admission, independent observation, and obligation evaluation. |
| Dynamic provider selection becomes nondeterministic | Pin a finite provider set and resolution-policy digest; record the exact decision and provider release. |
| Marketplace breadth weakens quality | Make admission profile-specific, time-bounded, evidence-backed, and revocable. |
| Evidence volume or cardinality overwhelms telemetry | Separate evidence, artifacts, traces, logs, metrics, and indexes; use bounded metric attributes. |
| Evidence creates a new privacy liability | Apply classification, minimization, protected references, encryption, retention, deletion, and access policy. |
| AI lineage is recorded but quality is not proven | Require responsibility-specific evaluation, runtime monitoring, independent checks, and human review where needed. |
| Cross-region failover violates residency | Resolve only among policy-authorized regions/providers; fail closed when none exists. |
| Provider replacement changes behavior behind a stable contract | Require behavioral and NFR evidence, canary/shadow proof, new release identity, and rollback. |
| Five runtimes become five application frameworks | Keep capability authority and kernel law common; make runtimes specialized providers behind ports. |
| Signatures create false confidence | Treat signatures as origin/integrity evidence, not correctness; evaluate authority, policy, and outcome separately. |

## Architecture decisions to ratify

1. Capability authority is canonical business meaning; Kubernetes objects are physical projections.
2. Gherkin is a human authoring surface over typed governed authority, not sufficient authority by itself.
3. The five-step Scenario Kernel remains atomic inside a durable outer execution envelope.
4. Capability authority digest and release bundle digest are independently visible.
5. Provider binding remains separate from capability meaning.
6. Late binding is allowed only over a finite, release-admitted provider set and pinned policy.
7. Kubernetes CRDs model provider/release desired state, never one business execution per CRD.
8. Kubernetes `Ready` is physical evidence, not outcome or obligation closure.
9. Provider testimony, candidate outcome, admitted outcome, obligation, and experience have separate identities and dispositions.
10. Evidence is append-only and canonical; telemetry and query views are derived projections.
11. Missing or stale evidence yields `NOT_OBSERVABLE`, never inferred success.
12. Software supply-chain and semantic supply-chain evidence are both required for release.
13. AI models and agents are providers subject to the same admission and evidence laws, with additional AI-specific profiles.
14. Multi-region portability preserves semantic identity while permitting different release and physical identities.
15. No external product—workflow engine, policy engine, registry, identity system, or observability backend—becomes SDA semantic authority.

## Non-goals

This vision does not seek to:

- make Kubernetes understand business meaning;
- replace enterprise systems of record, databases, queues, workflow engines, API gateways, or model platforms;
- encode all business logic in Gherkin or a general-purpose transformation DSL;
- eliminate provider-specific engineering or operational expertise;
- promise exactly-once effects across arbitrary external systems;
- require one programming language or one physical stack in every region;
- centralize every runtime call through the semantic control plane;
- treat logs, traces, signatures, or successful Jobs as sufficient business proof;
- create five independently evolving SDA application frameworks;
- claim that the current reference implementation is already the production target described here.

## Research alignment and deliberate boundaries

| External pattern or standard | What SDA can reuse | Boundary SDA preserves |
| --- | --- | --- |
| Kubernetes controllers, CRDs, and Operators | Declarative provider realization and reconciliation | Kubernetes state is physical, not semantic authority |
| Crossplane composition | Precedent for composing custom APIs into managed resources ([Crossplane compositions](https://docs.crossplane.io/latest/composition/compositions/)) | SDA capabilities and obligations are not Crossplane resources |
| RFC 8785 | Deterministic JSON canonicalization | SDA still defines exact signed subject and digest scope |
| OCI artifacts and referrers | Distribution of bundles, signatures, SBOMs, and attestations | Registry tags do not become authority |
| in-toto, SLSA, Sigstore | Authenticated statements, build provenance, and signature verification | Attestation origin is not outcome correctness |
| SPIFFE | Portable short-lived workload identity | Identity does not grant responsibility authorization by itself |
| OPA | Decoupled structured policy decision | Policy engine implementation is replaceable |
| OpenTelemetry | Polyglot correlation and operational signals | Telemetry is a projection, not the evidence authority |
| OpenAPI, AsyncAPI, CloudEvents, MCP | Interface and transport projection | Protocol descriptions do not own capability meaning |
| NIST AI RMF | AI governance, provenance, evaluation, monitoring, and incidents | SDA still defines responsibility-specific outcome and obligation admission |

## Conclusion

The deepest value of SDA is not that the same kernel can exist in five languages. It is that an enterprise can separate why a capability exists, what responsibility must be exercised, how an admitted provider performs it, where it runs, and what proof establishes that the promised experience became true.

Kubernetes already supplies a mature reconciliation substrate for physical desired state. SDA can supply the missing semantic and evidentiary layer above it. The union is powerful precisely because the layers do not collapse:

- SDA explains why workloads exist and what their results mean.
- Providers supply bounded physical mechanics.
- Kubernetes keeps those providers operational.
- The evidence spine proves whether physical work became an admitted outcome, a satisfied obligation, and a realized experience.

At maturity, the enterprise stops reconstructing business meaning from services, logs, topics, database rows, tickets, Git history, and memory. It queries the governed chain from intent to delivered experience. Teams gain reusable provider leverage, safer replacement, semantic multi-region portability, controlled AI participation, and a capability marketplace grounded in current evidence rather than catalog prose.

That is the enterprise capability operating system: governed promises above, continuously reconciled provider capacity below, and immutable proof connecting the two.

## Primary references

### SDA sources

- [Scenario-Driven Architecture at scale](architecture-at-scale-and-enterprise-evolution.md)
- [SDA tooling capability refactoring strategy](sda-tooling-capability-refactoring-strategy.md)
- [Current SDA capability schemas](../kernel/schemas/)
- [Current enterprise execution reference](../tools/tests/enterprise-execution-platform.test.js)

### Authoritative external sources

- [Cucumber Gherkin reference](https://cucumber.io/docs/gherkin/reference/)
- [JSON Schema Draft 2020-12](https://json-schema.org/draft/2020-12)
- [RFC 8785: JSON Canonicalization Scheme](https://www.rfc-editor.org/rfc/rfc8785.html)
- [Kubernetes controllers](https://kubernetes.io/docs/concepts/architecture/controller/)
- [Kubernetes custom resources](https://kubernetes.io/docs/concepts/extend-kubernetes/api-extension/custom-resources/)
- [Kubernetes operator pattern](https://kubernetes.io/docs/concepts/extend-kubernetes/operator/)
- [Kubernetes Horizontal Pod Autoscaling](https://kubernetes.io/docs/concepts/workloads/autoscaling/horizontal-pod-autoscale/)
- [Kubernetes topology spread constraints](https://kubernetes.io/docs/concepts/scheduling-eviction/topology-spread-constraints/)
- [Kubernetes NetworkPolicy](https://kubernetes.io/docs/concepts/services-networking/network-policies/)
- [Kubernetes ServiceAccounts](https://kubernetes.io/docs/concepts/security/service-accounts/)
- [Kubernetes Secrets good practices](https://kubernetes.io/docs/concepts/security/secrets-good-practices/)
- [Kubernetes API access control](https://kubernetes.io/docs/reference/access-authn-authz/)
- [KEDA scaling Jobs](https://keda.sh/docs/2.20/concepts/scaling-jobs/)
- [Kubernetes SIG Multicluster Work API](https://multicluster.sigs.k8s.io/concepts/work-api/)
- [Crossplane compositions](https://docs.crossplane.io/latest/composition/compositions/)
- [OCI Image and Distribution 1.1](https://opencontainers.org/posts/blog/2024-03-13-image-and-distribution-1-1/)
- [in-toto Attestation Framework specification](https://github.com/in-toto/attestation/blob/main/spec/README.md)
- [SLSA specification v1.2](https://slsa.dev/spec/v1.2/)
- [Sigstore verification](https://docs.sigstore.dev/cosign/verifying/verify/)
- [SPIFFE Workload API](https://spiffe.io/docs/latest/spiffe-specs/spiffe_workload_api/)
- [Open Policy Agent integration](https://www.openpolicyagent.org/docs/integration)
- [OpenTelemetry signals](https://opentelemetry.io/docs/concepts/signals/)
- [OpenTelemetry semantic conventions](https://opentelemetry.io/docs/specs/semconv/)
- [OpenTelemetry baggage security](https://opentelemetry.io/docs/concepts/signals/baggage/)
- [OpenAPI specification](https://spec.openapis.org/oas/)
- [AsyncAPI messages](https://www.asyncapi.com/docs/concepts/asyncapi-document/adding-messages)
- [CloudEvents](https://cloudevents.io/)
- [Model Context Protocol tools specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)
- [NIST AI RMF Generative AI Profile](https://www.nist.gov/publications/artificial-intelligence-risk-management-framework-generative-artificial-intelligence)
