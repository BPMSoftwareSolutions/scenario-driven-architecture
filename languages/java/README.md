# Java Scenario Kernel Implementation

Java implementation of the language-neutral Scenario Kernel.

## Status

**FULLY SUPPORTED** — the Java binding is active (`IMPLEMENTING` intent), the
kernel earns computed `ADMITTED` status through the shared conformance harness,
and the mandatory downstream-consumer mechanic profile resolves `COMPLETE`.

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

The implementation requires Java 17 or newer. From the repository root:

```text
npm test
npm run test:consumer-projection
npm run report:conformance
```

The repository harness compiles Java with `javac --release 17` and runs the
dependency-free Java conformance suite against all five shared fixtures.

## Important

- Mirror C#, Node, and Python structure for semantic consistency
- Projected records and enums in `src/main/java/scenario/kernel/generated/`
- Keep kernel core minimal
- All conformance tests use shared corpus from `/conformance`
