# Scenario-Driven Architecture

A polyglot monorepo implementing a language-neutral Scenario Kernel with conforming implementations in C#, Node/TypeScript, Python, Java, and Go.

## Architecture Overview

For a detailed assessment of the current implementation, its scale ceiling,
polyglot runtime strategy, enterprise target architecture, and staged roadmap,
see [Scenario-Driven Architecture at scale](docs/architecture-at-scale-and-enterprise-evolution.md).

For the capability-first strategy to refactor SDA's JavaScript tools into
scenario-aligned TypeScript responsibilities, providers, obligations, and
evidence, see [SDA tooling capability refactoring strategy](docs/sda-tooling-capability-refactoring-strategy.md).

For the proposed common boundary between expression languages, admitted
authority, provider-independent tool capabilities, agent-facing MCP
projection, and digest-bound evidence, see [Language, authority, tool, and
evidence implementation strategy](docs/language-authority-tool-evidence-implementation-strategy.md).

For the north-star model in which SDA governs enterprise capability meaning
and proof while Kubernetes reconciles admitted provider realization, see
[SDA as an enterprise capability operating system](docs/enterprise-capability-operating-system.md).

## Profile schema boundary (law)

SDA owns only the provider-profile schema and the generic provider resolver. The
schema defines provider identity, target language, module/export/factory and the
generic operation/result/failure envelopes. It does not define which providers
exist.

The host/consumer owns the provider registry: profiles, configuration ports,
dependencies, credentials, endpoints, implementations and platform capability
bodies. A schema-valid provider profile may be added through host/consumer
authority without an SDA change. The built-in language registry is a default and
conformance catalog, not an allowlist. Runtime target selection is also
host/consumer-owned: a consumer declares the capability/provider/binding once, and
the host routes to the matching language runtime or supplies the bridge. A
consumer is not expected to duplicate a provider entry for the API host's
installed kernel language.

This boundary is the whole architecture, not a detail of the provider
resolver. It decides what is declared, what a resolver may execute, what the
host/consumer owns and where every new concern belongs. The canonical statement
is [ADR-0019](docs/decisions/0019-the-profile-schema-is-the-architecture-boundary.md);
it refines [ADR-0016](docs/decisions/0016-provider-profile-and-generic-resolver-are-the-boundary.md),
[ADR-0017](docs/decisions/0017-the-kernel-is-a-runtime-not-the-platform.md) and
[ADR-0018](docs/decisions/0018-no-code-platform-only-language-resolvers.md).
Known debt is tracked in the [kernel violation ledger](governance/kernel-violation-ledger.v1.json); code or documents that still contradict this boundary are recorded debt, not alternative authority. `ScenarioKernel.NodePlatform` (`languages/typescript/runtimes/node/admitted-consumer-platform.mjs`) is a recorded architecture violation, not a host bridge: it is a bespoke Node platform implementation beyond the profile schema boundary, and that per-language platform-entry pattern is what SDA is eliminating.

The canonical authority for scenario-driven execution semantics lives in the **kernel/**. All language implementations conform to this shared contract through language-specific bindings.

```
                    AUTHORITY
                       │
                  Scenario Kernel
                       │
             ┌─────────┼─────────┬─────────┬─────────┐
             ▼         ▼         ▼         ▼         ▼
            C#        Node     Python     Java       Go
             │         │         │         │         │
             └─────────┴─────────┴─────────┴─────────┘
                       │
                   same laws
```

## Directory Structure

- **kernel/** - Language-neutral kernel authority (specification, schemas, contracts, fixtures)
- **languages/** - Language-specific implementations (C#, Node, Python, Java, Go)
- **conformance/** - Shared conformance test corpus and validation
- **interfaces/** - Canonical public interface authority and content-addressed projection inputs
- **governance/** - Workspace governance rules and policies
- **artifacts/** - Reports and generated outputs

The hand-authored tooling implementation was removed on 2026-09-20 and
archived to `https://github.com/BPMSoftwareSolutions/sda-legacy`; capability
authority is read from the estate database. The first executable v2 slice,
Determine Authority Conformance, runs through the existing Node Scenario
Kernel while preserving the legacy evidence shape. Enterprise reference
contracts cover immutable signed bundles, identity- and tenant-scoped
execution requests, outer orchestration testimony, provider profiles,
physical execution policy, policy decisions, and named release gates.

## Sequence

1. Scaffold whole workspace
2. Establish governance
3. Implement C# (primary)
4. Prove C# conformance
5. Implement Node
6. Run same conformance
7. Implement Python
8. Run same conformance
9. Implement Java
10. Run same conformance
11. Implement Go
12. Run same conformance

## Getting Started

See the individual language directories for setup and contribution guidelines.

- [C# Implementation](languages/csharp/README.md)
- [TypeScript Ecosystem (Node runtime)](languages/typescript/README.md)
- [Python Implementation](languages/python/README.md)
- [Java Implementation](languages/java/README.md)
- [Go Implementation](languages/go/README.md)

## Core Principle

The architectural law stays extraordinarily simple:

```
Scenario = Input + Event + Outcome
```

With scenario meaning:

```
DATA → ACTION → EXPERIENCE
```

Outcome data is the observable representation and proof of the resulting
experience. Language implementations honor this law. No runtime should mutate
kernel semantics.

## Consumer Projection

The consumer compiler currently emits Node, C#, and Python applications from the same
canonical consumer authority. Target selection is an operator concern and does
not require changing domain authority:

```powershell
npm run project:consumer-capability -- <consumer-workspace> --targets=node,csharp,python
```

Generated C# consumers contain a mechanically sterile program seam and project
file. They are host/consumer applications. SDA retains the contracts, schemas
and generic provider resolver; orchestration, schema admission, transformation
execution, telemetry, fixture proof and CLI delivery are host/consumer mechanics
or declared data. Any remaining SDA implementation is tracked debt in the
[kernel violation ledger](governance/kernel-violation-ledger.v1.json), not
admitted platform behavior.

## Language Scope

All five language bindings declare active implementation intent. Computed
kernel admission, structural projection, consumer-host conformance, and
platform-profile conformance are separate facts; a binding manifest does not
assert them.

| Language | Binding intent | Kernel embodiment | Consumer application projector |
| --- | --- | --- | --- |
| C# | IMPLEMENTING | Yes | Yes |
| Java | IMPLEMENTING | Yes | No |
| Node | IMPLEMENTING | Yes | Yes |
| Python | IMPLEMENTING | Yes | Yes |
| Go | IMPLEMENTING | Yes | No |

Run the conformance suites in a complete, pinned toolchain environment to
compute admission for a specific commit. Do not treat a stale local report as
a universal availability claim. The detailed review explains the current
evidence gaps and proposes separately named enterprise gates.

## Verification and tooling CLI

```sh
npm run test:all
npm run sda -- capability-catalog
npm run sda -- authority-conformance --language node
npm run sda -- structural-model-projection --language node
npm run sda -- execution-vector-projection --language node
```

`test:all` runs the typed tooling host, kernel, structural projection,
execution-vector projection, execution closure, and consumer projection
suites. Missing local language toolchains produce explicit `NOT_OBSERVABLE`
evidence; the pinned CI job installs all five reference toolchains and permits
no required skip.
