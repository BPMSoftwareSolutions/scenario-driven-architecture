# Projection lifecycle carrier disposition: tooling, not a per-language kernel seam

Recorded 2026-09-18 with the C# process-isolation and projection-carrier seams.

## Decision

`capability project` is authoring/publish tooling, not per-language kernel
execution. It is served once by the admitted consumer projector — the frozen
TypeScript artifact `projectConsumerCapability` — through the Node kernel ground
(`languages/typescript/src/kernel/bootstrap/project.mjs`). A non-TypeScript
kernel neither reimplements projector mechanics nor delegates them to another
runtime: the C# carrier refuses the operation with
`PROJECTION_LIFECYCLE_NOT_OFFERED_BY_CARRIER:csharp` before opening a database
session, and parses no `workspace`/`targets`/`fullMechanics`/`codegenPatterns`
projection request.

## Doctrine

- `docs/decisions/0013-hand-authored-surface-is-language-resolvers-only.md:48-53`:
  *"Projection, CLI, compatibility, document-generation, and capability-scenario
  tooling are not resolver bodies and must be projected."* The projection
  lifecycle is therefore not owed to each language's resolver floor.
- `governance/projector-surface-freeze.policy.v1.json:11-28` (M2): the consumer
  projector surface is closed and frozen (`surfaceListIsClosed: true`); growth is
  `PROJECTOR_SURFACE_EXPANSION` / `PROJECTOR_MECHANIC_GROWTH`, declaring the
  tooling a resolver boundary is `PROJECTION_TOOLING_DECLARED_AS_RESOLVER_BOUNDARY`,
  and homing the projector is `BLOCKED` on the admitted bootstrap compiler whose
  sole admission is `CLOSED`.
- `docs/decisions/0014-admit-one-versioned-execution-graph-bootstrap-compiler.md:39-42,59-61`:
  the admission is a bridge, not a resolver boundary, and no second bootstrap may
  be introduced.
- `docs/transistor-model.md:40-42`: projected executables are reproducible
  embodiments of declared authority and never a third source of executable
  meaning; the projector is the embodiment surface, not a language resolver.
- `docs/transistor-model.md:81-85`: a multi-language runtime owes each admitted
  language a native path from physical entry to authority **without delegating
  executable semantics to another runtime**; a Node child process from the C#
  carrier would be that delegation, and the C# process profile blocks it.
- `sfx-embody:docs/target-architecture.md:26-28,70`: no materialization; the
  kernel interprets in process. Projection's file-writing lifecycle is publish
  tooling at the workspace, off the invocation path.

## Carrier state

| language | carrier `project` | form |
|---|---|---|
| typescript/node | offered | imports the admitted projector artifact natively |
| python | refused | `PROJECTION_LIFECYCLE_NOT_OFFERED_BY_CARRIER:python` |
| csharp | refused | `PROJECTION_LIFECYCLE_NOT_OFFERED_BY_CARRIER:csharp`; no projection request is parsed |

Owed if projection is ever required from a non-Node kernel: an admitted,
versioned projected projector surface per ADR-0013 §4 — never a C#
reimplementation of the frozen TS projector, and never a Node subprocess.
