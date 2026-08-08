# Scenario Kernel Schemas v1

Language-neutral JSON Schema contract family for Scenario-Driven Architecture.

## Core law

`Scenario = Input + Event + Outcome`

A governed scenario transition must declare semantic progress as either:

- `narrowing`
- `termination`

## Files

- `scenario-kernel.schema.json` — root kernel specification manifest
- `capability.schema.json` — governed capability composition
- `scenario.schema.json` — canonical Scenario definition
- `scenario-input.schema.json` — input authority
- `scenario-event.schema.json` — event/execution authority address
- `scenario-outcome.schema.json` — outcome authority
- `scenario-transition.schema.json` — governed scenario edge
- `scenario-execution.schema.json` — runtime execution testimony envelope
- `language-binding.schema.json` — C#/Node/Python/Java binding manifest

These schemas intentionally govern the language-neutral contract surface. Language implementations must prove conformance separately using a shared canonical fixture corpus.
