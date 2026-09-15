# SDA change request — capability-scope execution projection per language

Status: OPEN
Affected languages: node, python, csharp
Requested by: estate projection (`sfx capability project`), via `docs/embodiment-completeness.md`

## Primitive

Capability-scope execution projection per language: given the compiled canonical
graph, the contract catalog and the mechanic resolutions, emit target-native code
realizing every cell — pure and collection operations, transformations as native
operations, declared reads, effect-port dispatch, contract admission and
composition — plus a per-file manifest carrying `sourcePointers`.

This subsumes the `execute-authority-transformation` end state: retire the runtime
expression interpreters (`semantic-transformation-evaluator.mjs`,
`SemanticTransformationEngine.cs`, and the python expression interpreter).

## Why kernel

Emission is language resolution (ADR-0013). Node, python and csharp syntax and
runtime mechanics differ, so a shared template that hands the same JSON plan to
three hosts is the facade pattern the embodiment requirement rejects. The kernels
already execute every mechanic; what is missing is the per-language
emission/resolution that turns a declared capability into code.

## Current state

- Scheduling/composition/cancellation, pure + collection mechanics, declared
  reads, effect ports and contract admission all exist per language, but are read
  from the plan JSON at runtime rather than emitted into the capability body.
- Transformations are the exception: the project inventory classifies them
  `COMPILER-EMITTED` (runtime AST interpreters eliminated by projector-emitted
  native target code), and no per-language projection exists for them.
- `tools/src/interfaces/consumer-projection/project.ts` emits one seam per target
  onto the plan interpreter; it does not resolve per language.
- The honest per-language machinery exists at the wrong scope:
  `tools/src/projection/providers/{node,python,csharp}/execution-projection-provider.ts`
  project real per-language code for the kernel execution vector, with per-file
  digests and `sourcePointers`, but not for a compiled capability graph.

## Data that binds it

Equity's compiled plan: 149 cells, 137 bound slots, 10 transformations, 1 declared
read, 2 effect ports, contract catalog; fixture `equity-qqq-evidence-resolves`.

## Evidence

- Estate seams: `embodiments/resolve-equity-market-price-evidence/projected/`
  (`projected/node/capability-runtime.generated.mjs`, `projected/python/consumer.generated.py`,
  `projected/csharp/Program.generated.cs`) each import the corresponding host and
  hand it the plan.
- The node host evaluates transformation JSON at runtime
  (`evaluateExpression` in `admitted-consumer-platform.mjs`).
- The inventory's own `COMPILER-EMITTED` classification of transformations.

## Interim disposition (estate)

Until this lands, `--full-mechanics` refuses rather than publishing a facade:
`FULL_MECHANICS_REQUIRES_PER_LANGUAGE_PROJECTION`. Without the flag, projection
still writes the seams and plans as review output. When capability-scope execution
projection lands, `--full-mechanics` becomes the switch that selects it.
