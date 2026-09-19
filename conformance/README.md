# Scenario Kernel Conformance

Shared conformance test corpus and canonical results.

## Purpose

This directory owns the canonical test vectors and expected outcomes for all Scenario Kernel implementations, regardless of language.

## Structure

- **corpus/** - Canonical test scenarios and fixtures
  - kernel/ - Core kernel conformance cases
  - scenarios/ - Scenario execution cases
  - transitions/ - State transition cases
  - execution/ - Execution semantics cases
  - rejection/ - Invalid/rejection cases

- **expectations/** - Expected behavior specifications
- **canonical-results/** - Reference results for comparison
- **manifests/** - Conformance manifests and declarations

## Usage

Each language implementation runs its conformance test runner against fixtures in this corpus:

```
            shared corpus
                 │
     ┌───────────┼───────────┬──────────┐
     ↓           ↓           ↓          ↓
    C#          Node      Python      Java
     │           │          │          │
     └───────────┴──────────┴──────────┘
                    │
              same results
```

## Fixture Format

All fixtures are JSON or JSON Schema following the canonical kernel schemas.

Example structure:
```
scenarios/
  ├── basic-execution.json
  ├── child-scenario.json
  ├── invalid-input.json
  ├── invalid-outcome.json
  └── incompatible-transition.json
```

## Admitted conformance tools

- **execution-graph/** — the cross-language mechanic/graph conformance runner
  (`run-mechanic-conformance.mjs`) and its evaluator bridges.
- **projected-testimony/** — `verify-projected-testimony.mjs`: runs an estate's
  committed projected bodies on a declared fixture and checks the projected
  testimony closure criteria (timing fields, `observedPathDigest`,
  `resolverTestimony`, canonical cell ids, cross-target sets). It is the
  admitted home of the retired estate `scripts/verify-projected-testimony.mjs`.
- **projected-performance/** — `projected-performance.mjs`: whole-invocation
  median/p95 per projected target and per-cell timing read only from testimony.
  It is the admitted home of the retired estate
  `scripts/projected-performance.mjs`.

- **timing-coherence/** — `timing-coherence.mjs`: the IEA timing-coherence
  acceptance and its independent oracle, with the oracle's conformance cases at
  `languages/typescript/runtimes/node/timing-coherence.conformance.test.mjs`.
  It is the admitted home of the retired estate `src/timing-coherence.mjs`
  acceptance command.

### Relocation record (2026-09-19)

The timing-coherence acceptance and oracle were relocated out of the Node
resolver body
(`languages/typescript/src/kernel/bootstrap/timing-coherence.mjs`) into the
admitted conformance ground (`conformance/timing-coherence/timing-coherence.mjs`).
The harness is a reading over declared testimony and live acceptance driver, not
a resolver decision body; leaving it inside `projectReferences.kernel` subjected
it to the K030 resolver-boundary vocabulary scan even though it must name the
estate capabilities it drives. It now reads the resolver floor through explicit
relative imports and stays runnable as
`node conformance/timing-coherence/timing-coherence.mjs [--receipt-dir DIR]`.

## Adding Tests

When adding conformance tests:
1. Define in language-neutral JSON format in the corpus
2. Record expected result in canonical-results
3. Update manifests to track coverage
4. Ensure all implementations pass
