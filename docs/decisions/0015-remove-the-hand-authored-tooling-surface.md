# ADR-0015: Remove the hand-authored tooling surface, do not project it

- Status: Accepted
- Date: 2026-09-20
- Supersedes: ADR-0013 §4 (the fractal closure) and §5 (monotonic shrinkage) as applied to the hand-authored tooling surface
- Decision record: `docs/tools-and-capabilities-disposition-2026-09-20.md`
- Archive: `https://github.com/BPMSoftwareSolutions/sda-legacy` (marked archived)

## Context

ADR-0013 §4 committed that every language resolver would project its own full
tooling surface and that no central hand-authored projector would survive.
ADR-0013 §5 measured monotonic shrinkage of the hand-authored surface under
`tools/src`. The declared-change flywheel replaced the projection assumption:
capabilities are authored as change documents installed into the estate
database and executed by the kernel interpreting declared graphs. Projecting
the tooling surface per language is now an obligation to build something
nothing will call.

Neither the kernel at runtime (which reads `kernel/semantic-authority/` and the
live estate database) nor any repository outside this one read either tree. The
repository's own default test command was already broken against it, and the
K029 sterility scanner could not see its own primary subject.

## Decision

The hand-authored surface outside language resolver bodies is not projected; it
is removed. `languages/` and `kernel/` are the repository. Tooling that gates
them runs natively per language: C# under `dotnet`, Python under `pytest`, Node
under `node --test`.

Both removed trees and their full history were pushed, verified, and marked
archived at `https://github.com/BPMSoftwareSolutions/sda-legacy`. The archive is
a resting place, not a second home: nothing is built, gated, developed or
depended on there.

The K029/K030/K031 workspace-governance policies remain written law in
`governance/`; their scanners were removed with the tooling tree, so the
policies are documentation rather than enforcement. That loss is recorded in
`governance/workspace/k029-k031-enforcement-disposition.v1.json`.

## Consequences

- ADR-0013 §4 is superseded for the hand-authored tooling surface: no
  per-language tooling projection is owed.
- ADR-0013 §5 is satisfied absolutely and retired as a metric.
- Cross-language aggregate conformance and the consumer projector are retired;
  per-language native suites remain and gate.
- K029/K030/K031 become documentation; automatic checking does not survive.
- ADR-0014 remains the precedent: a surface admitted with a baseline and a
  scheduled successor, replaced, and deleted on purpose.
