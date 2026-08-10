# Node/TypeScript Scenario Kernel Implementation

TypeScript implementation of the language-neutral Scenario Kernel.

## Status

**IMPLEMENTING** — The kernel embodiment, generated execution vector, shared-corpus conformance tests, consumer platform, and TypeScript tooling-host API are implemented. Admission remains a computed evidence result for a specific source revision and toolchain environment.

## Architecture

```
src/
  ├── kernel/              (Core five-step kernel binding)
  ├── contracts/           (Admitted contract types)
  ├── execution/           (Execution ports)
  ├── generated/           (Projected types from kernel schemas)
  └── generated-execution/ (Projected five-step execution vector)

platform/                  (Admitted consumer mechanics and interfaces)

test/
  ├── conformance/         (shared conformance corpus)
  └── projection/          (generated execution-vector proof)
```

## Language Binding

See **binding/scenario-kernel-node.binding.json** for binding manifest.

## Getting Started

1. Install the locked package dependencies with `npm ci`.
2. Run `npm test` to build and execute the shared conformance corpus.
3. From the repository root, run `npm run test:all` for the complete cross-language gate.

## Important

- Preserve canonical semantics without treating another language's structure as authority
- Generated types in `src/generated/`
- Keep kernel core minimal
- All conformance tests use shared corpus from `/conformance`
