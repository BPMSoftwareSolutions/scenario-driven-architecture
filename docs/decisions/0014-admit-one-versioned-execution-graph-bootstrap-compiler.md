# ADR-0014: Admit one versioned execution-graph bootstrap compiler

- Status: Accepted
- Date: 2026-08-16
- Refines: ADR-0013 §4 (the fractal closure) and §5 (monotonic shrinkage)

## Context

ADR-0013 makes the hand-authored surface of SDA categorical: language resolver
bodies only. Every other executable file must score zero on the twelve forbidden
executable mechanics and carry projection provenance.

The single-geometry execution graph introduced `tools/src/execution-graph/` — the
canonical graph compiler, validator, normalizer, transformation compiler, overlay
resolver, plan-v3 renderer, topology verifier, and reference scheduler. It is
1,495 hand-authored TypeScript lines across 13 files. It is not a language
resolver body. Under ADR-0013 §2 it is therefore an unadmitted hand-authored
surface, and under §5 it moves the `tools/src/` line count in the wrong
direction.

It also cannot simply be projected today. The compiler is the thing that compiles
capability authority into executable topology; projecting it requires it to
compile itself. ADR-0013 §4 anticipates precisely this and reserves the remedy:
*"bootstrap circularity is closed by admitting one versioned bootstrap compiler
and requiring reproducible self-hosting evidence before any non-resolver surface
is admitted."*

No bootstrap compiler has ever been declared. This record declares one, exactly
once, and binds it to its own removal.

## Decision

1. **One bootstrap compiler is admitted.** `sda-execution-graph-bootstrap.v1`
   covers the files enumerated in
   `governance/admitted-bootstrap-compiler.policy.v1.json`. That enumeration is
   closed. A file not listed is not bootstrap surface and is governed by
   ADR-0013 §2 with no exemption.

2. **The admission is a bridge, not a resolver boundary.** The bootstrap compiler
   is not a language resolver and must never be declared as one in a language
   binding manifest. It carries an open projection obligation from the moment of
   admission.

3. **The surface is capped and may only shrink.** The admitted baseline is 1,495
   lines across 13 files. The policy records that baseline. Growth of the
   bootstrap surface beyond its baseline is `BOOTSTRAP_SURFACE_EXPANSION` and
   rejects admission. New execution-graph behavior is authored as capability
   semantics, not as additional bootstrap lines.

4. **Replacement is mandatory and scheduled.** The bootstrap compiler is replaced
   by a projected capability once Workstream H closes. It is not an indefinite
   tier. Concretely, when the three harness pilots have compiled and admitted
   graphs, the compiler is re-authored as a projected tooling capability under
   `capabilities/sda-tooling/projected-tools/`, must reproduce the bootstrap's
   canonical graph digests for the entire admitted corpus, and the bootstrap
   files are then deleted. Retaining the bootstrap after that gate is
   `BOOTSTRAP_REPLACEMENT_OVERDUE`.

5. **No second bootstrap.** ADR-0013 §4 permits exactly one. Any future
   circularity is resolved by extending this compiler's projection obligation,
   never by admitting another hand-authored bootstrap.

## Consequences

- `tools/src/execution-graph/` is admitted hand-authored surface for the duration
  of the migration, and is excluded from the ADR-0013 §5 shrinkage baseline only
  while its projection obligation is `OPEN`.
- The two generators that motivated review — `tools/scripts/project-execution-graph-harness-pilots.mjs`
  and `tools/scripts/generate-execution-graph-conformance-fixture.mjs` — are **not**
  bootstrap surface. They hand-authored capability topology in JavaScript and
  fabricated `sourcePointers` that named authority files the scripts themselves
  wrote. They are deleted rather than admitted.
- Harness pilot topology is compiled from admitted harness authority through the
  bootstrap compiler. Pilot graphs are never hand-written.
- The bootstrap compiler's own canonical digests become the equivalence oracle
  for its projected successor.

## Conformance implications

- `governance/admitted-bootstrap-compiler.policy.v1.json` is the single source of
  the admitted file list, the line/file baseline, and the obligation state.
- The repository sterility scan exempts a file only when it appears in that
  policy's `surface` list with `projectionObligation: "OPEN"`.
- Closing Workstream H flips the obligation to `DUE`; admission then requires the
  projected successor and digest-for-digest corpus equivalence before the
  bootstrap files are removed.
- Progress is measured by the bootstrap's deletion, never by its stability.

## Closure

The projection obligation closed on 2026-08-17.

- `capabilities/sda-tooling/projected-tools/compile-semantic-execution-graph/`
  is the projected successor. Its generated consumer projection invokes the
  admitted `sda-semantic-execution-graph-compilation-port.v1` boundary rather
  than carrying compiler mechanics in the consumer.
- The native Node resolver is packaged at
  `languages/typescript/runtimes/node/semantic-execution-graph/` and is bound
  through `semantic-execution-graph-compilation-provider.mjs` and the native
  mechanic registry.
- `self-hosting-equivalence.evidence.json` records 20 of 20 canonical plan-v3
  corpus entries as digest-equivalent between the admitted bootstrap oracle and
  the projected successor, with zero mismatches.
- The bootstrap source under `tools/src/execution-graph/` has been deleted, and
  `governance/admitted-bootstrap-compiler.policy.v1.json` records
  `projectionObligation: "CLOSED"`. Its closed `surface` list remains as the
  immutable historical admission boundary, but none of those paths contains a
  live bootstrap file or receives an exemption after closure.

This record remains `Accepted`: the one-time bootstrap decision was carried out
and its mandatory removal condition was satisfied. It does not establish a
continuing exemption or a second executable authority.
