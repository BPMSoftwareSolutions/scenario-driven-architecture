# Delete tools/ and capabilities/

**Status:** Decision proposal — for team review
**Date:** 2026-09-20
**Scope:** `tools/` (53,393 lines), `capabilities/` (387 executable files, 2,136 declarations)
**Archive destination:** `https://github.com/BPMSoftwareSolutions/sda-legacy`
**Supersedes:** the tooling-surface commitments in ADR-0013 §4 and §5 (see [Consequences](#consequences-for-the-accepted-adrs))

## The finding

**`tools/` and `capabilities/` have no external consumers.**

Three repositories in the workspace reference them. Not one of those references
is an import, an invocation, or a dependency. They are generated evidence files
that happen to record paths, plus one vendored copy.

Inside this repository, `tools/` has exactly one consumer: the repo's own build
and test surface — 47 of 58 npm scripts and two CI workflows.

This matters because it changes what `tools/` *is*. It is not a library with
users, a published surface, or a product with a compatibility obligation. It is
**the conformance apparatus for `languages/`** — 33,331 lines of hand-authored
TypeScript whose entire purpose is to gate the code that sits beside it.

And that reframes every question about its future. A surface with no external
consumers is far cheaper to **delete** than to relocate, because nothing has to
keep working afterwards.

## The measured dependency graph

```text
                    kernel/  (schemas, semantic-authority, registries)
                       ^                              ^
                       |                              |
                       |                              |
                  languages/  <-------------------  capabilities/
                       ^         216 refs, all to        ^
                       |    languages/typescript/        |
                       |         runtimes/node           |
                       |                                 |
                       +------------  tools/  -----------+
                             28 languages   49 capabilities
                             20 kernel      45 conformance
                             10 artifacts    2 governance

              languages/  --->  tools/         ZERO
              languages/  --->  capabilities/  ZERO
```

## The decision

**Delete `tools/` and `capabilities/`. Do not project them. Do not keep them
frozen.**

They are archived to **`https://github.com/BPMSoftwareSolutions/sda-legacy`**
first, with history, so the removal is reversible. That archive is a resting
place, not a second home: nothing is built, gated, developed or depended on
there. See [Execution](#execution).

Nothing in the product reads either tree. Nothing outside this repository calls
into either tree. The gates they provide are substantially already not gating,
and the repository's own default test command has been broken long enough that
nobody noticed.

This is not a cleanup recommendation. It is the cheapest available option, and
the evidence below is why.

## The product does not use them

The kernel binary that runs the estate builds without either tree.
`ScenarioKernel.csproj` references exactly three projects — `Contracts`,
`Execution`, `Adapters` — all inside `languages/csharp/src`. There is no
reference, direct or transitive, to `tools/` or `capabilities/`.

**At runtime the kernel reads exactly two repository paths**, both under
`kernel/semantic-authority/`:

```text
MechanicRegistry.cs:17   kernel/semantic-authority/consumer/csharp-mechanic-registry.authority.v1.json
KernelInstaller.cs:118   kernel/semantic-authority
```

That is the complete list. No projected capability seam is reachable from any
kernel execution path. Capability authority is read from the **database** — 323
capabilities resolve live through `capability list` — not from `capabilities/`
on disk.

`languages/` depends on nothing downstream, verified four ways: no imports, no
project references, no `providerModule` in any of the six mechanic registries
pointing outward, and no process spawn into either tree.

## Nothing outside this repository calls them

Three repositories in the workspace match a search for these paths. None of the
matches is a call.

| Repo | Files | What they actually are |
| --- | --- | --- |
| `sfx-embody` | 78 | **74 under `evidence/capability-wiring-audit-20260919/`** — audit output that records paths. Plus 2 docs, 1 example, 1 research note. Zero invocation. |
| `content-creation-mission` | 16 | All under `outputs/scenario-visual-evidence/` — generated evidence recording paths. |
| `sda-bootstrap` | 9 | A **vendored copy** of the capabilities tree, not a caller. |

Inside the repository, `tools/` is referenced by 47 of 58 npm scripts and two CI
workflows. That is its entire consumer base: the repo's own build.

**There is no compatibility obligation to anybody.** Deleting breaks no caller,
no published surface, no downstream migration.

## They are already rotting

`npm test` — the repository's default test command — invokes four capability
test files that **no longer exist**:

```text
capabilities/resolve-admitted-market-facts/…              MISSING
capabilities/resolve-strategic-market-signals/…           MISSING
capabilities/detect-established-strategic-market-patterns/…  MISSING
capabilities/decode-physical-capability-capsule/…         MISSING
```

Five of 74 path references across the npm scripts are broken. Nobody noticed,
because nobody runs them — CI runs `test:language-resolution` instead.

The gates that deletion would "cost" are in this condition:

| Gate | State |
| --- | --- |
| K029 sterility scan | **Cannot see `tools/`** — its projected roots are two directories, neither is `tools/` |
| Capability projection digests | **509 of 1,507 drifted**; the test that checks them fails 2 of 11 |
| ADR-0013 §5 shrinkage | **No baseline, no gate.** `tools/src` grew +9,211 lines net in five weeks against 208 deleted |
| Consumer projector | **Frozen** at 4,004 forbidden mechanics, `homing: BLOCKED`, no admitted path forward |
| `npm test` | **Broken** |

You are not giving up working machinery. You are stopping payment on machinery
that stopped working and kept billing.

## What to keep

Deletion needs a boundary, or it produces a different panic. Keep these:

| Keep | Why |
| --- | --- |
| `languages/` | The product. The kernel and every resolver home. |
| `kernel/` | The kernel reads `kernel/semantic-authority/` at runtime. `kernel/schemas/` is the source for schemas projected into each home. Non-negotiable. |
| `conformance/corpus`, `conformance/expectations` | The canonical fixtures each language's **native** suite runs against — C# 281 under `dotnet`, Python 220 under `pytest`. These run without `tools/`. |
| `governance/*.json` | The written law and the recorded baselines. Cheap to keep, and the specification if anything is ever rebuilt. |
| `docs/` | Including this document and the decision record. |

**Be honest about what `governance/` becomes.** The K029/K030/K031 scanners live
in `tools/src/capabilities/workspace-governance/`. Deleting `tools/` leaves the
policies as documentation rather than enforcement. That is a real loss and it
should be stated rather than glossed: the rules survive, the automatic checking
does not.

Given that K029 cannot currently see its own primary subject and §5 has never
been gated at all, the practical delta is smaller than it sounds — but it is not
zero, and pretending otherwise is how the last round of confusion started.

## What breaks, precisely

| Lost | Consequence |
| --- | --- |
| Cross-language aggregate conformance (`test:language-resolution`, 6 sub-gates) | Per-language native suites still run and still gate. The aggregate roll-up goes. |
| The consumer projector | No new capability embodiments are projected to disk. The declared-change flywheel authors capabilities into the estate database, which the kernel interprets directly — the path the product actually uses. |
| K029 / K030 / K031 scanners | Policies become documentation. |
| `capabilities/` declarations | 2,136 JSON + 162 `.feature` describing SDA's own tooling capabilities. They describe the deleted apparatus. |

The one item worth a second look before pulling the trigger is the last: confirm
that no `capabilities/` declaration is the source of record for anything in the
estate database. The evidence says they are SDA's own tooling capabilities
(`sda-api`, `sda-platform`, `sda-tooling`), distinct from the estate's 323, but
this is the single check that would be expensive to get wrong.

## Execution

Both trees move to **`https://github.com/BPMSoftwareSolutions/sda-legacy`**,
then come out of this repository.

**`sda-legacy` is an archive, not a new address.** It exists so the history stays
recoverable and nothing more. Nothing is built there, gated there, depended on
from there, or developed there. The move *is* the deletion; the destination only
makes it reversible. Mark the repository archived on GitHub once the push lands,
so this cannot quietly become a relocation.

### 1. Confirm the one open check

No `capabilities/` declaration is the source of record for estate database
content. This is the only step that is expensive to get wrong.

### 2. Export both trees with their history

Run on a **fresh scratch clone**, never on the working repository —
`git filter-repo` rewrites history in place.

```bash
git clone https://github.com/BPMSoftwareSolutions/scenario-driven-architecture.git sda-legacy-export
cd sda-legacy-export
git filter-repo --path tools --path capabilities
git remote add origin https://github.com/BPMSoftwareSolutions/sda-legacy.git
git push -u origin --all
git push origin --tags
```

`git-filter-repo` is available on this machine. It drops the original remote by
design, which is why `origin` is re-added explicitly. The result is a repository
containing only those two trees, with every commit that touched them.

Create `BPMSoftwareSolutions/sda-legacy` empty beforehand — `gh` is not on PATH
here, so create it through the web UI or an interactive shell.

### 3. Verify the archive before deleting anything

Confirm the pushed repository contains both trees at full depth and that its
commit count is non-trivial. **Do not proceed until this is confirmed.** Deleting
before the archive is verified is the one irreversible mistake available here.

### 4. Tag the removal point

```bash
git tag -a tools-capabilities-archived -m "tools/ and capabilities/ archived to sda-legacy"
git push origin tools-capabilities-archived
```

### 5. Delete

```bash
git rm -r tools capabilities
```

### 6. Repair `package.json`

Remove the 47 scripts referencing `tools/`, the 3 referencing `capabilities/`,
and the broken paths in `test`. Leave the per-language native suites.

### 7. Repoint CI

`.github/workflows/conformance.yml` currently runs `build:tools` and
`test:language-resolution`, both of which disappear. Point it at the
per-language native suites — `dotnet test` for C#, `pytest` for Python — which
already run without `tools/`.

### 8. Subsidiary cleanup

`artifacts/` is almost entirely untracked build output: `artifacts/cb`,
`artifacts/conformance` and `artifacts/projection` have **zero** tracked files,
and `artifacts/tools` has one. Once `tools/` is gone, `artifacts/tools/dist`
is stale local output — remove it locally; nothing in git depends on it.

`artifacts/ui-parity` has **30 tracked files** and needs its own call: if it is
evidence produced by the deleted tooling, it goes with them; if it is retained
parity evidence someone still reads, it stays. Decide explicitly rather than
letting it drift.

### 9. Record the decision

An ADR superseding the tooling-surface clauses of ADR-0013 (see below).

## Consequences for the accepted ADRs

This decision contradicts two accepted records, and leaving that unresolved is
exactly how the confusion regenerates.

**ADR-0013 §4 (the fractal closure)** commits that "every language resolver
projects its own full tooling surface … No central hand-authored projector
survives." That promise assumed SDA's tooling would be how capabilities get
authored. **The declared-change flywheel replaced that**: capabilities are now
authored as change documents installed into the estate database and executed by
the kernel interpreting declared graphs. Projecting the tooling surface per
language is now an obligation to build something nothing will call.

**ADR-0013 §5 (monotonic shrinkage)** measures the hand-authored surface under
`tools/src`. Deleting `tools/` satisfies it absolutely and retires the metric.

**ADR-0014** is unaffected and should be read as the precedent that worked: the
execution-graph bootstrap compiler was admitted with a baseline and a scheduled
successor, replaced, and deleted. It is the only surface in this repository that
shrank on purpose.

A superseding ADR should state: the hand-authored surface outside language
resolver bodies is not projected, it is removed; `languages/` and `kernel/` are
the repository; tooling that gates them runs natively per language.

## What this document does not argue

It does not argue that the tooling was a mistake to build, that the governance
rules were wrong, or that conformance does not matter. The per-language native
suites remain and still gate.

It argues one thing: **a 53,393-line surface that the product does not read, that
nothing outside calls, whose own default test command is broken, and whose gates
do not currently gate, should be deleted rather than relocated, projected, or
frozen** — because deletion is the only option with no ongoing cost and no
compatibility obligation.
