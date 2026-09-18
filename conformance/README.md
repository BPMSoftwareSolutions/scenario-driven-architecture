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

## Adding Tests

When adding conformance tests:
1. Define in language-neutral JSON format in the corpus
2. Record expected result in canonical-results
3. Update manifests to track coverage
4. Ensure all implementations pass
