# CLI-parity API surface: research and plan

**Status:** Research and plan — for team review
**Date:** 2026-09-20
**Baseline:** `0bdcbd776437c3baf995d157ea38d45a46890cc1`
**Question:** What is required to expose, as an API, exactly what the `capability` CLI does?
**Method:** Direct reading of the three kernel carriers, the entry points, the declared operation
vocabulary seam, the existing conformance gates, and the two prior API documents. Claims are marked
**[verified]** where reproduced against the working tree at this baseline.

## Finding in one page

The API does not need to be built. It needs to be **promoted, contracted, and tiered**.

The CLI is already a thin argv adapter over a closed machine protocol. `--stdin-envelope` reads an
`sfx-command-delivery.v1` envelope on standard input and writes a closed result envelope — including
failures — on standard output. [entry.mjs:405-425](../languages/typescript/src/kernel/bootstrap/entry.mjs#L405-L425)
says so in its own words: *"The closed envelope is the CLI wire protocol."* **[verified]**

The verbs are not coded. They are read from `sda-kernel-command-operations.v1` at runtime and the
CLI's own `--help` is rendered from that vocabulary
([KernelEntry.cs:97-120](../languages/csharp/src/ScenarioKernel/bootstrap/KernelEntry.cs#L97-L120)).
The surface is therefore **declared per estate, not fixed per build**. **[verified]**

So the work is not a server project. It is four gaps:

1. The wire protocol has **no schema**. 109 kernel schemas, none for `sfx-command-delivery.v1`, its
   result envelope, or the operation vocabulary that defines the whole surface. **[verified]**
2. Refusals carry **no tier and no detail**, in three different shapes across the three carriers.
   This is the same root cause as defects 1 and 2 of the
   [CLI consistency audit](capability-cli-consistency-audit-2026-09-19.md). **[verified]**
3. There is **no inbound transport** of any kind. Every HTTP file in the tree is an outbound
   governed effect port. **[verified]**
4. Nothing declares *this* surface as an interface. `interface-binding.v2` admits `cli` and `api` as
   sibling kinds over the same `scenarioIds` and has **zero instances**. A separate, higher-tier
   async API *is* declared in `interfaces/sda-api/` — see [correction](#correction-the-async-api-is-declared-but-orphaned).
   **[verified]**

Gap 2 is the one that blocks everything. An API cannot map refusals to status codes that the kernel
does not distinguish, and the CLI cannot honour its published exit contract for the same reason.
**Fixing the audit and building the API are the same work.** That is the central finding here.

## What the CLI actually is

```text
  argv ──► parseCarrier ──────────────► KernelCarrierError(code, message, exit)
             │                              19 typed refusals, tiers honoured
             │
             ├─ resolver-0 dispatch ──► install | verify | switch | provision | accept
             │  (pre-carrier, never a declared operation)
             │
             ▼
     sfx-command-delivery.v1  ◄──── --stdin-envelope reads this directly
     { deliveryType, operation, request }
             │
             ▼
     executeKernelCommand ──► validateDatabaseCommand ──► bare Error(CODE)
             │                   declared-option admission    41 untyped refusals
             ▼                                                tiers lost here
     executeDatabaseCommand(envelope, ground)
             │  ground = { readQuery, readAuthority, credentialVault,
             │             spawnDeclared, onObservation, commandOperations }
             ▼
     { disposition, outcome, observations, evidence }
             │
             ├── --stdin-envelope ──► closed result envelope on stdout   ◄── the API, today
             ├── --json ───────────► canonical outcome
             └── human ────────────► declared display document
```

The seam is already clean. `executeDatabaseCommand` takes a validated envelope and an injected
ground; it opens no connection and names no repository
([command-carrier.mjs:289-292](../languages/typescript/src/kernel/bootstrap/command-carrier.mjs#L289-L292)).
An API host is a different way to produce the envelope and render the result. Nothing in the middle
needs to change.

## What already exists

| Asset | Where | Bearing on the API |
| --- | --- | --- |
| Closed wire protocol | `--stdin-envelope`, both entries | The API's request/response body already exists |
| Ground-injected executor | `executeDatabaseCommand` in three languages | The API host needs no execution logic |
| Declared operation vocabulary | `sda-kernel-command-operations.v1`, read at runtime | The API's operation list, already dynamic |
| Declared-option admission | `validateDatabaseCommand` | The API's request validation, already written |
| Observation channel | `onObservation` + declared telemetry allowlist | Streaming API, already filtered for secrets |
| Interface kinds | `interface-binding.v2` (`cli`, `api` siblings) | The ratified home for the declaration |
| Parity gates | `CommandSurfaceConformanceTests`, `command-surface.test.mjs` | The gate to extend, not replace |
| Cross-resolver sharing | SEJ acceptance pilot, 79 cases × 4 languages | The mechanism for one shared behaviour |

## What is missing

### Gap 1 — the wire has no contract

`sfx-command-delivery.v1` is enforced by hand-written field lists. The request's legal fields live in
a JavaScript array literal
([command-carrier.mjs:56](../languages/typescript/src/kernel/bootstrap/command-carrier.mjs#L56)):

```js
const requestFields = ['object','verb','subject','namespace','input','inputType',
                       'query','as','scenario','format','display','observationAltitudes'];
```

Three parallel copies exist in C# and Python. No schema, no projection, no single source. An API
cannot publish a contract that the kernel only asserts in triplicate.

**Needed:** `sfx-command-delivery.v1`, `sfx-command-result.v1`, and
`sda-kernel-command-operations.v1` as kernel schemas, with the three carriers validating against them
rather than against local literals.

### Gap 2 — refusals are untiered and detail-free

| Carrier | Refusal shapes | Tier carried | Detail carried |
| --- | ---: | --- | --- |
| Node | 41 × `throw new Error('CODE')` | none | none |
| C# | 25 × `DatabaseCommandRejectedException`, 14 × `InvalidOperationException` | none | none |
| Python | 26 × `DatabaseCommandRejected`, 13 × `RuntimeError` | none | none |

Against 19 correctly-typed `KernelCarrierError(code, message, exitCode)` in the Node parse layer.
**[verified]**

The consequence is exactly what the audit measured: `error.exitCode ?? 4` defaults every carrier
refusal to 4, and `errorCode: message` where `message === code` produces
`OPTION_NOT_APPLICABLE: OPTION_NOT_APPLICABLE`. Both audit defects, one cause.

**Needed:** a declared refusal authority — code → tier → message template — resolved identically by
every carrier. Tier drives the CLI exit code and the API status code from one declaration.

```text
                 refusal authority (declared, shared)
                 code ──► tier ──► message template
                            │
              ┌─────────────┴─────────────┐
              ▼                           ▼
        CLI exit code                API status
        2 usage / 3 not offered      400 / 404 / 422 / 500
        4 delivery-integrity
```

This is the natural third SEJ obligation. It is pure (no process, no filesystem, no provider), it is
shared by definition, and the acceptance pilot has already proved the mechanism across four
resolvers.

### Gap 3 — no inbound transport

Confirmed absent. `governed-http-effect-ports`, `governed_effect_ports.go` and the vault tests are
all outbound. One reference host must be written.

### Gap 4 — nothing declares the API

`interface-binding.v2` admits `kind: "api"` and explicitly notes *"New API authority uses 'api'."*
No instance exists for either the CLI or the API. The CLI's surface is currently declared only in the
estate's operation vocabulary, which no repository contract describes.

## Correction: the async API is declared but orphaned

An earlier draft of this document said nothing declares an API interface. That was incomplete.
`interfaces/sda-api/` is tracked and carries a real declaration: **[verified]**

| File | State |
| --- | --- |
| `interfaces/sda-api/execution-api.authority.json` (`sda-api-interface-authority.v1`, 4 operations: `submit-governed-execution`, `inspect-governed-execution`, `read-execution-events`, `read-execution-evidence`) | present |
| `interfaces/sda-api/realization-api.authority.json`, `openapi-profile.json`, `openapi-projection-fixture.json`, host profiles | present |
| `tools/src/enterprise/interfaces/http/execution-api-application.ts` (the reference host) | gone |
| `tools/src/adapters/api-interface-projection/node-api-interface-authority-loader.ts` (the loader) | gone |

Nothing in the tree reads those authorities today. The declarations survived `52f4186`; every host,
loader and projector that consumed them did not.

This does not change the plan — that async execution API is a **higher tier** than CLI parity, with
its own authorization and availability characteristics, and folding it in would overprivilege this
surface. But it changes the sequencing argument: that tier is not speculative future work, it is an
orphaned declaration awaiting a host, and whatever session host Phase 3 produces should be the thing
that eventually serves it too.

## Why the prior research does not apply

[`sda-api-and-polyglot-sdk-projection-research.md`](sda-api-and-polyglot-sdk-projection-research.md)
(2026-08-11) recommends an HTTP host that translates wire requests into a canonical
`ExecutionRequest` and delegates to `DurableExecutionOrchestrator`. Every load-bearing asset it names
was deleted in `52f4186`: **[verified]**

| Cited foundation | State |
| --- | --- |
| `tools/src/host/tool-capability-host.ts` | gone |
| `tools/src/enterprise/data-plane/durable-execution-orchestrator.ts` | gone |
| `tools/src/ui-parity/application/ui-parity-server.ts` | gone |
| `capabilities/sda-tooling/catalog.json` | gone |
| `kernel/schemas/execution-request.schema.json` | present |
| `kernel/schemas/interface-binding.schema.json` | present |

Its six-layer architecture and five-SDK projection remain a reasonable long-range shape, but its
starting point no longer exists, and its premise — that the API wraps an orchestrator — is no longer
how the kernel executes. The live path is the declared-operation carrier. The layer conclusions are
worth keeping; the execution plan is not.

[`intent-based-realization-api-implementation-strategy.md`](intent-based-realization-api-implementation-strategy.md)
describes a plan/apply realization product. That is a different surface from CLI parity and is out of
scope here.

## The plan

### Phase 0 — contract the wire (no behaviour change)

Author `sfx-command-delivery.v1`, `sfx-command-result.v1`, and `sda-kernel-command-operations.v1`
schemas. Replace the three `requestFields` literals with schema validation. Add a conformance case
asserting the three carriers admit and refuse the same envelopes.

*Exit:* one contract describes the wire; no carrier asserts field legality locally.

### Phase 1 — tier the refusals (fixes the audit)

Declare the refusal authority. Migrate it as SEJ obligation 3, reusing the pure profile and the
existing verification recipe. Carriers raise `(code, tier, detail)`; entries map tier → exit code.

*Exit:* the audit's defects 1 and 2 are closed, and every refusal carries the tier an API needs.
This phase is independently valuable even if the API is never built.

### Phase 2 — declare the interface

Add `interface-binding.v2` instances for `kind: "cli"` and `kind: "api"` over the same `scenarioIds`.
Project the estate's operation vocabulary into an OpenAPI 3.1 description **at runtime**, because the
surface is per-estate. The projection is a declared operation, not a build step.

*Exit:* the API surface is declared, and its description is derived rather than maintained.

### Phase 3 — one reference host

A single host, in one language, that does exactly this:

```text
  HTTP request ──► envelope ──► executeKernelCommand ──► result envelope ──► HTTP response
                      ▲                                        │
                 same builder                             tier ──► status
                 the CLI uses
```

No new semantics, no second validation, no duplicated vocabulary. Generic endpoint first
(`POST /command` carrying the envelope); per-operation routes are projected later from the same
vocabulary.

*Exit:* a caller can reach every declared operation without a terminal.

### Phase 4 — the parity gate

Extend the shared corpus so every case runs **twice** — once through the CLI, once through the API —
and asserts the result envelopes are identical.

*Exit:* "exactly what the CLI does" becomes a test, not a claim.

### First vertical slice

Phases 0 and 1 against `list` / `reveal` only, with the refusal corpus carrying one case per tier.
That slice fixes the audit's automation-breaking defect, produces the schemas, and proves the tier
mechanism before any transport exists.

## What "exactly" must mean

Parity is not byte-equality of terminal output. The proposed definition:

| Axis | Parity requirement |
| --- | --- |
| Operation set | Both surfaces read the same vocabulary; neither adds a verb |
| Option admission | Same envelope → same accept/refuse decision |
| Refusal identity | Same code, same tier, same detail |
| Canonical outcome | `--json` body and API body are the same document |
| Display projection | API offers it as a format; it is not CLI-only |
| Observations | Same declared telemetry, same allowlist filter |
| Timeout | Same bound, same default |

## Deliberate non-goals

These are things the CLI does that the API should **not** expose:

- **Resolver-0 commands.** `install`, `verify`, `switch`, `provision`, `accept` are dispatched before
  the carrier and are estate lifecycle, not declared operations. They are a separate, privileged
  control surface. **[verified]**
- **`provider-add`.** Same reasoning; it writes credentials.
- **Local file input.** `@file.json` and `-` are terminal affordances; an API takes the value.
- **SDK generation.** Out of scope until the description is stable and projected.

## Open decisions for ratification

1. **Reference host language.** C# has the richest install/credential surface; Node has the thinnest
   host code. One host, not four.
2. **Generic endpoint or projected routes first.** Recommendation: generic first, projected routes
   from the same vocabulary once the description is stable.
3. **Whether the refusal authority is SEJ obligation 3.** Recommendation: yes — it is pure, shared by
   definition, and the mechanism is proven.
4. **Whether `list`/`catalogue` is resolved before projection.** Audit defect 3 is a declaration
   defect; projecting it would publish two identical API operations.

## Risks

- **The vocabulary is estate data, not repository data.** The API surface varies by estate. A static
  committed OpenAPI file would be a lie. The projection must be runtime, and the parity gate must run
  against a declared fixture estate.
- **Tiering 80+ refusal sites across three languages is mechanical but broad.** The SEJ route makes it
  one declaration instead of three edits, which is the argument for doing it as an obligation rather
  than by hand.
- **Phase 2's OpenAPI projection has no projector.** `tools/` is gone and ADR-0015 forbids rebuilding
  it. The projection must be a declared operation resolved by the kernel, not a new tooling tree.

## Relationship to governing law

Under [ADR-0013](decisions/0013-hand-authored-surface-is-language-resolvers-only.md) hand-authored executable code is language
resolvers only. Phase 3's host is resolver code at the transport boundary — argv's peer, and no more
privileged than `KernelEntry`. Phases 0, 1, 2 and 4 are authority, schema, and corpus. Under
[ADR-0015](decisions/0015-remove-the-hand-authored-tooling-surface.md) this work creates no
replacement tooling tree and no projector obligation.
