# Java Scenario Kernel Implementation

Java implementation of the language-neutral Scenario Kernel.

## Status

The Java kernel binding, transformation engine, graph scheduler, and providers
are present. Historical execution-vector/mechanic evidence covers those named
contracts; it does not establish parity with C#'s kernel lifecycle.

The bounded SEJ profile and its 120-case acceptance corpus resolve locally in
Java through `SemanticTransformationProgram`: pinned authority/profile digests,
closed recursive AST admission, resource bounds, document binding and bounded
selection, and the shared expected-value/refusal cases. The
[Java profile obligation](../../governance/sej-migrations/java-sej-profile.v1.json)
is the first checkpoint in the [five-language parity plan](../../docs/semantic-executable-json-migration-plan-2026-09-19.md),
and Java also resolves the shared command-envelope declaration. Java still lacks
the corresponding installer/acceptance host and native effect bindings, so this
is a pure-profile result, not an installed-kernel certificate.

## Architecture

```
src/main/java/scenario/kernel/
  ├── kernel/              (Core kernel binding)
  ├── contracts/           (Generated and manual types)
  ├── execution/           (Execution ports and implementations)
  ├── adapters/            (Concrete adapter implementations)
  └── generated/           (Projected types from kernel schemas)

src/test/java/scenario/kernel/
  ├── unit/
  └── conformance/         (shared conformance corpus)
```

## Language Binding

See **binding/scenario-kernel-java.binding.json** for binding manifest.

## Getting Started

The implementation targets Java 17. The existing dependency-free execution
conformance suite is in `src/test/java/scenario/kernel/conformance/ConformanceSuite.java`.
Its five legacy fixtures are separate from the current 120-case SEJ corpus.

The old repository-root npm harness has been retired. The native Java SEJ route
is `scenario.kernel.conformance.SejConformanceSuite`, compiled with `javac` and
run from the repository root; the verification recipe and the five-language CI
workflow both invoke it.

## Important

- Consume shared semantic authority; implement language and host mechanisms locally
- Projected records and enums in `src/main/java/scenario/kernel/generated/`
- Keep kernel core minimal
- All conformance tests use shared corpus from `/conformance`
