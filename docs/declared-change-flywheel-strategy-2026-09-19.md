# The declared-change flywheel

**Status:** Design proposal — for team review
**Date:** 2026-09-19
**Scope:** `provider add` lifecycle, declared change documents, the data-access fabric, estate schema projection, authoring
**Related:** [data-access fabric](data-access-fabric-design-2026-09-19.md), [statement authority and blocking](statement-authority-and-violation-blocking-strategy-2026-09-19.md), [SEJ resolver opportunity](semantic-executable-json-resolver-opportunity-research-2026-09-19.md), ADR-0012, ADR-0013

**Implementation update:** Sequencing steps 1–2 are implemented for the provider
pilot. `prepare` replaces `render`; the request uses bound parameters and a
restoring guard scope. See [implementation and live verification](declared-change-provider-pilot-2026-09-19.md).
Step 3 now adds `declared-change.v1`, mandatory per-kind admission, and a bounded
scenario-registration pilot. See [family implementation and verification](declared-change-family-2026-09-19.md).
The proposal below records the starting state and downstream sequence.

**Shared runtime plan:** [SEJ migration plan](semantic-executable-json-migration-plan-2026-09-19.md)
sets out how language-independent behavior can be authored once, including the
later lifecycle extraction and the safety properties it must preserve.

## Summary

The flywheel already exists. It runs end to end, today, for exactly one artifact
kind.

`provider add` is a **six-stage conveyor**: author the change through a declared
read, render the installer, dry-run it uncommitted, preflight by invoking the
target capability from inside the uncommitted transaction, install, then verify
with a live invocation. Its own doc comment states the discipline — *"the change
itself is data … no provider-specific code path exists here."*

Five of those six stages are declared or lifecycle-driven. **One — `render` —
escapes into hand-rolled interpolated T-SQL**, and that is the stage that
produced every violation in the blocking document.

The safety primitive that makes a flywheel like this viable is also already
built. `invoke-from-transaction.mjs` applies an authored change uncommitted
inside one pinned session, invokes the selected capability through the kernel's
own declared reads on that same connection, checks declared estate cases, and
rolls back. **You can execute a declared change, exercise what it produces, and
discard it — before anything commits.** That is the hard part of a
self-extending platform, and it is done.

So the proposal here is not to build a flywheel. It is to notice that one turn of
it works, generalise its artifact kind, and replace its one hand-rolled stage
with the data-access fabric's `execute-declared-change`.

The three threads in scope resolve differently, and it is worth being clear about
that up front:

| Thread | Verdict |
| --- | --- |
| Declared artifacts (providers, bindings, mechanics, scenarios, contracts, UX) | **Ready.** Generalising one working conveyor. |
| Full database projection | **Plausible, unscoped.** The estate schema is still hand-authored SQL by design. |
| LLM-assisted authoring | **Blocked on an ADR reading**, and probably already permitted. |

## What exists: one turn of the flywheel

### One turn, as it runs today

```text
        change document  (provider-binding-change.v1 -- data, not code)
                    |
   =================|=============================================
                    v
    1  author       declared read: validate vs outcome contract,
                    mint endpoint content address            [DECLARED]
                    |
                    +-- HELD ------------------> stop. nothing written.
                    v
    2  render       RenderMigration()                    >>> NOT DECLARED
                    interpolated T-SQL, hard-coded schemas,
                    DROP TRIGGER cursor, no restore
                    |
                    v
    3  dry-run      run-migration.mjs ................... ROLLBACK
                    result sets prove route/contract/slots
                    |
                    v
    4  preflight    invoke-from-transaction.mjs .......... ROLLBACK
                    applies the change UNCOMMITTED, then invokes
                    the capability through the kernel's own
                    declared reads on that same connection
                    |
                    v
    5  install      same migration ...................... COMMIT
                    |
                    v
    6  verify       live invocation, provider testimony   [DECLARED]
   =================|=============================================
                    v
           installed route  --->  the next change is cheaper
                    |
                    +--------> feeds stage 1 of the next turn
```

Stages 3 and 4 are the safety boundary: everything above `install` can be
executed and exercised, then discarded. Stage 2 is the only tooth that does not
reach for declared authority — because, per the fabric document, there was no
declared write for it to reach.

### The six stages

| Stage | Mechanism | Declared? |
| --- | --- | --- |
| `author` | `author-provider-configuration-change` — a declared read validates the change against its outcome contract, mints the endpoint content address, returns HELD to stop | **Yes** |
| `render` | `RenderMigration` — interpolated T-SQL string | **No** |
| `dry-run` | `run-migration.mjs`, migration ends in `ROLLBACK`, result sets prove the route | Lifecycle |
| `preflight` | `invoke-from-transaction.mjs` — invoke the capability from the uncommitted change | Lifecycle |
| `install` | Same migration, ends in `COMMIT` | Lifecycle |
| `verify` | Live invocation of the installed capability, provider testimony reported | **Yes** |

A `HELD` authoring result stops before anything is written. The change document
is `provider-binding-change.v1` — data, contract-identified, validated before
use.

This is a genuinely good design. The gap is narrow and specific.

### Why `render` is the whole problem

The data-access fabric has no write path. So the one stage that must *change* the
estate had nowhere declared to go, and became a string:

```csharp
EXEC model.install_provider_binding_change @document = N'{document}';
```

with schema names, a trigger-naming convention, a cursor that drops integrity
guards and never restores them, and `.Replace("'","''")` as the only defence.

Every other stage reaches for declared authority because declared authority was
available. `render` did not, because it was not. **The flywheel's one broken
tooth is exactly the tooth the fabric is missing.**

## Thread 1: generalising to every declared artifact kind

### The claim

`provider-binding-change.v1` is one member of a family. A scenario, a mechanic
registration, an input contract, an outcome contract, an event authority, a UI
authority, a presentation profile — each is a declared(1) artifact that today
arrives in the estate by some other route. Each could arrive as a change
document through the same six stages.

The conveyor does not need to know what kind of artifact it carries. It needs:

1. **A change-document family** — `declared-change.v1` with a `changeKind`
   discriminator, of which `provider-binding-change.v1` becomes the first member.
2. **A declared authoring read per kind** — generalising
   `author-provider-configuration-change` into an authoring read resolved by
   `changeKind`, returning ADMITTED or HELD with reasons.
3. **A declared installer per kind** — the fabric's `execute-declared-change`,
   replacing `RenderMigration` entirely. The installer is named by the
   declaration, parameters are bound not interpolated, and guard suspension
   carries `restoreRequired`.
4. **A declared verification per kind** — provider bindings verify by invoking
   the route; a scenario verifies by executing its fixtures; a UI authority
   verifies through the parity gate. Each kind names its own verification; the
   conveyor just runs it.

Stages 3 and 4 of the six — dry-run and preflight — need no change at all. They
are already artifact-agnostic: they run a migration uncommitted and invoke
through the kernel's declared reads on the same connection. That is the part that
would have been hardest to generalise, and it generalises for free.

```text
              declared-change.v1 { changeKind, payload, contract }
                                    |
     +----------+----------+--------+--------+-----------+----------+
     |          |          |                 |           |          |
  provider   scenario   mechanic         contract       ui       presentation
  binding              registration     (in / out)   authority     profile
     |          |          |                 |           |          |
     +----------+----------+--------+--------+-----------+----------+
                                    |
                                    v
                    ONE conveyor -- six stages, artifact-agnostic
                                    |
      +-----------------------------+-----------------------------+
      |                             |                             |
   PER-KIND                      SHARED                        PER-KIND
   author(kind)            dry-run + preflight                verify(kind)
   install(kind)          (no per-kind work at all)
      |                             |                             |
   declared                  uncommitted, then                declared
   authoring read            rolled back                      verification
   ADMITTED | HELD                                            route / fixtures
                                                              / parity gate
```

The split matters: widening the discriminator costs per-kind authoring,
installation and verification. It costs nothing at the transaction boundary.

### Why this is the flywheel

Each turn makes the next turn cheaper, and the compounding is structural rather
than rhetorical:

- A new **provider** is a change document, not code.
- A new **mechanic** is a registration change, and every capability can then
  resolve it.
- A new **contract** is a change document, and the fabric's result validation
  starts enforcing it.
- A new **scenario** is a change document, and the SEJ substrate already executes
  declared graphs in six languages.
- A new **presentation** is a change document, which is precisely what ADR-0012
  already mandates — *"authored only through the ordinary semantic capability
  conveyor."*

The compounding is not that changes get easier to write. It is that each
installed change widens what the *next* change can declare:

```text
                        +---------------------------+
                        |   install a MECHANIC      |
                        |   (registration change)   |
                        +---------------------------+
                          ^                       |
                          |                       v
          more can be   +-+                       +-> every capability
          declared      |                              can now resolve it
          without code  |                                    |
                        |                                    v
      +-----------------+-----------+        +---------------------------+
      |   install a PRESENTATION    |        |   install a CONTRACT      |
      |   (ADR-0012's conveyor)     |        |   (fabric now enforces    |
      +-----------------------------+        |    it on every result)    |
                          ^                  +---------------------------+
                          |                                    |
                          |                                    v
                        +-+-----------------------------+      |
                        |   install a SCENARIO          | <----+
                        |   (SEJ substrate already      |
                        |    executes it in 6 languages)|
                        +-------------------------------+
                                      |
                                      v
                        richer declared vocabulary
                                      |
                                      +--> the next change is a document,
                                           not a code change in 3+ homes

      the loop only closes because stage 4 (preflight) lets a turn be
      tried and discarded.  without it, each turn is a bet on production.
```

ADR-0012 described this conveyor for presentation. `provider add` implements it
for provider bindings. Neither knows about the other. **The generalisation is
mostly recognising they are the same machine.**

### What it buys the lagging languages

The SEJ research found Go and Java already carry a transformation engine and pass
the execution-vector fixtures, but have no resolver home — 3,700 to 7,000 hand-
authored lines each. The flywheel narrows that further. If artifacts arrive as
declared changes executed through a bounded mechanic family, a new language needs
providers for that family, not a bespoke install path per artifact kind.

## Thread 2: database projection

### Where it actually stands

`run-migration.mjs` states the current position plainly:

> The migration .sql stays estate authority.

The estate schema — the `model` and `source` schemas, `install_provider_binding_change`,
the guard and immutability triggers — is hand-authored SQL, run through a
two-phase lifecycle (verify with `ROLLBACK`, install with `COMMIT`) documented in
the estate's own `sql/README.md`. There is no schema projection anywhere in this
repository, and no `DDL` or schema-projection tooling in `tools/src`.

### What is and is not proposed

The honest version of this thread is narrower than "full database projections."

**In reach:** the *change* surface. Once `execute-declared-change` exists with a
declared installer catalogue, the set of operations that may touch the estate is
enumerated, contract-bound and reviewable. That is most of the practical benefit
and it follows directly from thread 1.

**Plausible next:** projecting *migrations* from declared model deltas, so that a
new contract or scenario table arrives as a generated migration rather than an
authored one, with the existing two-phase lifecycle unchanged.

**Not yet scoped:** projecting the schema itself — tables, triggers,
constraints — from canonical declaration. This is a large undertaking with a
significant failure mode: the guard and immutability triggers currently protecting
`model` and `source` are integrity controls, and a projection that generates them
incorrectly is worse than one that never generates them. Note that
`RenderMigration` already drops them and does not restore them, which is evidence
that this area needs care rather than ambition.

Recommendation: take the change surface now, the generated-migration step after a
second differently-shaped pilot, and treat full schema projection as a separate
decision with its own ADR.

## Thread 3: authoring through declared LLM providers

### The constraint

ADR-0013 Consequences states:

> Model-invocation, authoring, and conveyor families live in the Agentic Harness,
> outside SDA, and are the mechanism rather than SDA surface.

Read literally, that places this thread outside SDA entirely.

### Why it is probably already permitted

The operative phrase is *"rather than SDA surface."* The concern the ADR is
addressing is SDA accreting hand-authored model-invocation code — the same
concern behind every other clause in that document.

A declared LLM provider is the opposite of that. It is a `provider-binding-change.v1`
document naming an endpoint, a contract and a credential reference, installed
through the conveyor, invoked through the same declared mechanics as any other
provider. No model-invocation code enters SDA. The estate's own
`obtain-governed-model-response` and `request-capability-from-objective`
capabilities already work this way today — they are estate authority invoked
through declared bindings, which is why they appear in this repository only as
names in an acceptance suite and a timing harness.

So the distinction that resolves the tension:

| Shape | Verdict |
| --- | --- |
| Model invocation as SDA executable surface | Forbidden by ADR-0013, correctly |
| An LLM as a declared provider installed through the conveyor | Already how the estate works |
| The Agentic Harness driving the conveyor from outside | Exactly what ADR-0013 §5 describes |

**But this should be confirmed by decision rather than by argument in a strategy
document.** The reading above is defensible and it is still a reading. A short
ADR note stating that declared model providers are estate authority and not SDA
surface would close it, and would cost far less than discovering the ambiguity
mid-implementation.

### What the authoring turn would look like

With that settled, the conveyor's `author` stage is where a model provider
contributes: a candidate change document is drafted, the **declared** authoring
read validates it against its outcome contract, `invoke-from-transaction`
exercises it uncommitted, and it installs only if it passes — or returns HELD
with reasons.

The critical property is that **the model never has commit authority**. It
proposes a document; declared authority admits or holds it; the transaction
boundary decides. That is the same discipline ADR-0012 already describes for
presentation authoring — *"semantic candidate authoring, retained testimony,
deterministic repair, admission"* — and it is the reason the preflight primitive
matters more than the authoring one.

## Sequencing

The dependency chain is strict and short.

1. **The fabric's write path** ([data-access fabric](data-access-fabric-design-2026-09-19.md) step 3).
   Nothing else in this document is possible without `execute-declared-change`.
   Piloted on `install-provider-binding-change`, which removes the live violation.
2. **Replace `render`.** `provider add` becomes six declared stages. One artifact
   kind, fully declared, end to end — the reference turn.
3. **Generalise the change family.** `declared-change.v1` with `changeKind`;
   migrate `provider-binding-change.v1` under it; add a second kind. Scenario or
   mechanic registration is the natural second, because both have existing
   verification paths.
4. **Generalise authoring and verification by kind.** At this point the conveyor
   is artifact-agnostic.
5. **Generated migrations** for model deltas, lifecycle unchanged.
6. **Declared model providers in the `author` stage**, once the ADR note lands.

Steps 1 and 2 are the whole near-term argument: they fix a live violation and
produce the reference implementation. Everything after is generalisation that can
be paced.

## Risks and open questions

**A general change conveyor is a general write path to the estate.** The current
`provider add` is safe partly because it is narrow. Generalising `changeKind`
without generalising admission would produce a mechanism that installs anything a
document describes. The change family needs per-kind admission — which changes an
install path may invoke, with what privileges — before the second kind lands, not
after.

**`RenderMigration` is not a good template to generalise from.** It drops
integrity triggers without restoring them. If that behaviour is copied into a
generic installer it becomes a platform-wide property. The guard-suspension model
with `restoreRequired` must land *with* step 1, not as a follow-up.

**Preflight is stronger than it looks, and narrower than it looks.** `invoke-from-transaction`
proves a change works inside one pinned session on one connection. It does not
prove the change is safe under concurrency, nor that it composes with a second
uncommitted change. As the conveyor generalises, that gap widens.

**The estate is not this repository.** Most of what this document describes lands
in estate authority — the declared reads, the installers, the schema. SDA
contributes the fabric, the mechanic family and the conveyor. Keeping that line
clear is what makes the ADR-0013 reading in thread 3 hold; blurring it is how the
Agentic Harness's job migrates into SDA one convenience at a time.

**Flywheel language invites over-claiming.** One artifact kind works end to end.
Generalising it is real and valuable and is still six ordered steps, of which the
first two matter most. The compounding is genuine; it is not automatic, and
nothing here is free.
