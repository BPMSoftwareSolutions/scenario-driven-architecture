# Scenario-Driven Architecture

A polyglot monorepo implementing a language-neutral Scenario Kernel with conforming implementations in C#, Node/TypeScript, Python, Java, and Go.

## Architecture Overview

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
- **languages/** - Language-specific implementations (C#, Node, Python, Java)
- **conformance/** - Shared conformance test corpus and validation
- **capabilities/** - Scenario application domain definitions (independent of runtime)
- **projections/** - Generated artifacts per language
- **governance/** - Workspace governance rules and policies
- **tools/** - Validation, conformance, and governance tooling
- **artifacts/** - Reports and generated outputs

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
- [Node Implementation](languages/node/README.md)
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
node tools\consumer-projection\projects-consumer-capability.js <consumer-workspace> --targets=node,csharp,python
```

Generated C# consumers contain a mechanically sterile program seam and project
file; orchestration, schema admission, transformation execution, telemetry,
fixture proof, and CLI delivery remain admitted SDA platform mechanics.

## Supported Languages

Kernel admission and consumer-platform closure are independently proven. The
current admitted platform fact is:

| Language | Kernel | Consumer Platform |
| --- | --- | --- |
| C# | ADMITTED | COMPLETE |
| Java | ADMITTED | COMPLETE |
| Node | ADMITTED | COMPLETE |
| Python | ADMITTED | COMPLETE |
| Go | ADMITTED | COMPLETE |

The durable evidence lives in `artifacts/conformance/`; tests pin the active,
admitted, and consumer-ready language sets so this table cannot drift into
roadmap prose.
