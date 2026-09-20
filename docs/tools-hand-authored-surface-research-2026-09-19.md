# The tools tree: hand-authored surface outside every boundary

**Status:** Research — for team review
**Date:** 2026-09-19
**Scope:** `tools/` (src, tests, cli, providers, compatibility, legacy, scripts)
**Related:** ADR-0013 §2 §5, ADR-0014, K029, [capabilities declared-layer research](capabilities-declared-layer-executable-surface-research-2026-09-19.md), [SEJ resolver opportunity](semantic-executable-json-resolver-opportunity-research-2026-09-19.md)
**Question:** what is in `tools/`, and does it honour what ADR-0013 and ADR-0014 commit to?

## Summary of findings

`tools/` is **53,393 lines across 455 tracked executable files**. `tools/src/`
alone is **33,331 lines across 366 files**. None of it is inside a declared
resolver boundary — no binding manifest names `tools/` — so under ADR-0013 §2
every one of those files must score zero on all twelve forbidden executable
mechanics and carry projection provenance.

**21 of 366 files under `tools/src/` carry any provenance marker at all.**

Four findings, in descending order of consequence:

1. **ADR-0013 §5's monotonic shrinkage commitment is being violated, substantially.**
   From ADR-0014's own baseline revision to HEAD, `tools/src/` grew by a net
   **+7,716 lines**. Excluding the bootstrap compiler that was deleted in that
   window, the growth is **+9,211 lines against 208 lines deleted**.
2. **The K029 sterility scan does not look at `tools/`.** Its projected-executable
   roots are two directories, neither of them `tools/`. The entire 33,331-line
   surface is invisible to the only repository-wide gate that governs it.
3. **The projector freeze is holding exactly — and is structurally unable to
   resolve.** The policy itself records the reason, and it is a genuine deadlock
   rather than an oversight.
4. **The bootstrap compiler replacement completed successfully.** This is the one
   unambiguous win, and it is worth reading as the template for everything else.

## What is actually in tools/

```
tools/  total                                         455 files    53,393 lines
  tools/src/                                          366 files    33,331 lines
  tests (tools/tests, tools/projection-tests, *.test) 76 files     16,683 lines
  cli, providers, compatibility, legacy, scripts, root 13 files      3,379 lines
```

`tools/src/` by subtree:

| Subtree | Files | Lines |
| --- | --- | --- |
| `consumer-projection` | 36 | 11,589 |
| `capabilities` | 138 | 5,141 |
| `adapters` | 43 | 4,171 |
| `enterprise` | 19 | 2,662 |
| `projection` | 42 | 2,116 |
| `interfaces` | 34 | 2,087 |
| `ui-parity` | 11 | 1,839 |
| `ui-presentation` | 5 | 1,376 |
| `gherkin` | 1 | 834 |
| `ports`, `model`, `conformance`, `primitives`, `governance` | 32 | 1,227 |

## Finding 1: the surface is growing, not shrinking

ADR-0013 §5 is explicit:

> The hand-authored surface outside declared resolver boundaries shrinks
> monotonically, measured as a declining line or file count under `tools/src/`
> between successive baselines.

Measured from `0f8c85e` — the revision ADR-0014 records as its own baseline,
2026-08-16 — to HEAD:

| Measure | Added | Deleted | Net |
| --- | --- | --- | --- |
| `tools/src/` total | 9,419 | 1,703 | **+7,716** |
| `tools/src/` excluding `execution-graph` | 9,419 | 208 | **+9,211** |

In roughly five weeks the hand-authored tooling surface grew by about nine
thousand lines. Over the same window, **208 lines were deleted** from everything
that was not the bootstrap compiler. The only meaningful reduction in the entire
period came from retiring a surface that ADR-0014 had already scheduled for
deletion.

Where the growth landed:

| Subtree | Net | Added / Deleted |
| --- | --- | --- |
| `tools/src/consumer-projection` | **+8,610** | +8,633 / −23 |
| `tools/src/adapters` | +291 | +312 / −21 |
| `tools/src/capabilities` | +242 | +247 / −5 |
| `tools/src/projection` | +146 | +146 / −0 |
| `tools/src/interfaces` | +77 | +80 / −3 |
| `tools/src/host` | −156 | 0 / −156 |
| `tools/src/execution-graph` | −1,495 | 0 / −1,495 |

Essentially all of it — **+8,610 lines** — landed in `tools/src/consumer-projection`,
which is the subtree containing the frozen projector. The growth is concentrated
in precisely the area the governance singles out as the problem.

File counts tell the same story and show the oscillation that a monotonic rule is
meant to prevent: 367 files at `0f8c85e`, 354 by 2026-08-27, back up to 365 by
2026-09-17, 362 today. Discounting the 13 deleted bootstrap files, the
non-bootstrap file count went from ~354 to 362 — **up eight**.

**There is no baseline record and no gate for §5.** ADR-0014 gave the bootstrap
compiler a recorded baseline, a growth disposition
(`BOOTSTRAP_SURFACE_EXPANSION`) and a closed file list. ADR-0013 §5 got a
sentence. The difference in outcome is exactly what you would predict.

## Finding 2: the K029 scan cannot see tools/

K029 reads:

> A repository-wide sterility scan runs the twelve-counter evaluator over every
> executable file; any nonzero forbidden-mechanic count outside a declared
> resolver boundary yields `NON_RESOLVER_HAND_AUTHORED_MECHANIC` and rejects
> admission.

The implementation, in `tools/src/adapters/workspace/node-workspace-governance-repository.ts`:

```typescript
const PROJECTED_EXECUTABLE_ROOTS = [
  "capabilities/sda-tooling/projected-tools",
  "examples/generic-capability/projected"
] as const;
```

Two roots. Running the scan today reports 179 resolver bodies and 358 projected
executables. `tools/src/` — 366 files, 33,331 lines, with at least 4,004
documented forbidden mechanics in nine of them — contributes **zero files** to
the scan.

So the rule that exists to govern `tools/` is implemented as a scan that excludes
`tools/`. This is the same shape as the two defects found in the kernel and the
capabilities tree: the gate was written correctly, then wired to a narrower
surface than the rule describes.

Note also that only 21 of 366 files under `tools/src/` carry a provenance marker.
Under ADR-0013 §2 the other 345 are hand-authored executable bodies outside any
resolver boundary — the exact condition K029 names.

## Finding 3: the projector freeze is a genuine deadlock

`governance/projector-surface-freeze.policy.v1.json` freezes nine files in
`tools/src/consumer-projection/projection` at **4,004 forbidden mechanics**,
recorded 2026-09-17 at revision `0bff62b`.

Re-running the policy's own evaluator against the current tree:

| Recorded | Current | Delta | File |
| --- | --- | --- | --- |
| 1,076 | 1,076 | 0 | `csharp/capability-execution-emitter.ts` |
| 880 | 880 | 0 | `node/capability-execution-emitter.ts` |
| 557 | 557 | 0 | `python/capability-execution-emitter.ts` |
| 477 | 477 | 0 | `csharp/expression-emitter.ts` |
| 330 | 330 | 0 | `pattern-binder.ts` |
| 267 | 267 | 0 | `python/expression-emitter.ts` |
| 257 | 257 | 0 | `expression-emitter.ts` |
| 131 | 131 | 0 | `mechanic-registry.ts` |
| 29 | 29 | 0 | `csharp/mechanic-registry.ts` |
| **4,004** | **4,004** | **0** | **TOTAL** |

The freeze is holding perfectly. Nothing grew. But ADR-0013 §5 requires *decline*,
and these nine files (8,356 lines) have not moved.

The policy explains why, in its own words:

```json
"homing": {
  "status": "BLOCKED",
  "missingPrerequisite": "An admitted versioned bootstrap compiler whose closed
     surface projects the central consumer projector, with reproducible
     self-hosting evidence (ADR-0013 section 4).",
  "soleAdmission": "governance/admitted-bootstrap-compiler.policy.v1.json",
  "soleAdmissionState": "CLOSED; enumerates only tools/src/execution-graph/**,
     is not a resolver boundary (ADR-0014 section 2), and ADR-0014 section 5
     forbids a second bootstrap"
}
```

This is a real architectural deadlock, and it deserves to be stated plainly:

- The projector carries 4,004 mechanics and must be projected rather than
  hand-authored.
- Projecting it requires an admitted bootstrap compiler whose closed surface
  covers the projector.
- ADR-0013 §4 and ADR-0014 §5 permit **exactly one** bootstrap compiler.
- That one was spent on the execution graph.

ADR-0014 §5 does name a remedy — future circularity is resolved by extending the
existing compiler's projection obligation rather than admitting a second. But
that compiler's obligation is now `CLOSED`, its self-hosting evidence
`ADMITTED`, and its entire surface deleted from the tree. **The remedy the ADR
provides was consumed when the compiler was successfully retired.**

So the freeze can hold indefinitely and never resolve. It is not a migration
instrument with an end state; as currently written it is a permanent holding
pattern with a disposition name attached.

## Finding 4: the bootstrap replacement worked

The one clear success, and the template worth copying.

`tools/src/execution-graph/` no longer exists. The policy records
`projectionObligation: CLOSED`, `selfHostingEvidence: ADMITTED`, and the closure
evidence file exists at
`capabilities/sda-tooling/projected-tools/compile-semantic-execution-graph/self-hosting-equivalence.evidence.json`.
The successor capability is in place. ADR-0014 §4 said the bootstrap files are
deleted once the replacement is proven; they were.

What made this work, and what §5 lacks, is the same list every time: a recorded
baseline, a closed enumeration, a named growth disposition, a named successor, a
trigger, and an overdue disposition.

One cleanup: the policy's `surface` array still lists 13 files with only one
marked `DELETED`, though all 13 are gone. The record should be closed out so the
policy reads as completed rather than in-flight.

### ADR-0013's own consequences are all still open

ADR-0013 named five surfaces as not-resolver-bodies requiring replacement. The
ADR was accepted 2026-08-14. Every one of the five is still present:

| Named in ADR-0013 Consequences | Status | Lines |
| --- | --- | --- |
| `tools/providers/target-projection-provider.mjs` | present | 171 |
| `tools/providers/registered-source-inspector.mjs` | present | 21 |
| `tools/cli/sda.js` | present | 317 |
| `tools/src/interfaces/*` | present | 2,087 (34 files) |
| `tools/compatibility/adapts-v1-capability-to-v2.js` | present | 115 |

## Long-term solution

### 1. Resolve the bootstrap deadlock — this is the root cause

Nothing else in `tools/` can shrink while the largest hand-authored surface has
no admitted path to projection. Three options, in order of preference:

**(a) Re-open the admitted compiler's obligation with an extended surface.**
ADR-0014 §5 names obligation extension as the mechanism for future circularity.
Applying it now means reviving `sda-execution-graph-bootstrap.v1` as
`sda-bootstrap.v2` with a closed surface covering the consumer projector, a fresh
baseline, and the same replacement machinery that worked the first time. This
honours "no second bootstrap" in substance: one admitted bootstrap lineage,
versioned, with an obligation that reopens when the circularity reappears.

**(b) Amend ADR-0014 §5 to permit a second admission.** Honest and simple, but it
weakens the constraint that made the first replacement succeed, and invites a
third.

**(c) Accept the projector as permanent hand-authored surface and say so.** The
least attractive option, but preferable to the current state, in which the
governance asserts the projector will be homed while recording that it cannot be.

Whichever is chosen, `projector-surface-freeze.policy.v1.json` must stop
recording `BLOCKED` as a steady state. Either it gains a trigger and an overdue
disposition, or it is re-labelled as an accepted permanent exception.

### 2. Put tools/ inside the K029 scan

A two-line change to `PROJECTED_EXECUTABLE_ROOTS`, plus a decision about what to
do with the findings. Expect it to light up most of 33,331 lines.

Land it as a **measured baseline first, hard gate second** — the same sequencing
ADR-0014 used. A scan that immediately fails the whole repository gets disabled;
a scan that records a ceiling and refuses growth changes behaviour from the day
it lands.

### 3. Give ADR-0013 §5 the machinery ADR-0014 got

§5 is currently a sentence with no baseline, no gate and no disposition, and it
is being violated by roughly nine thousand lines. It needs exactly what the
bootstrap policy has:

```json
{
  "policyType": "hand-authored-tooling-surface.v1",
  "subject": "tools/src",
  "baseline": { "recordedAt": "2026-09-19", "files": 366, "lines": 33331 },
  "growthDisposition": "TOOLING_SURFACE_EXPANSION",
  "measurement": "tracked executable lines under tools/src, excluding tests",
  "exemptions": ["surfaces with an open, dated projection obligation"]
}
```

The exemption clause matters: growth inside a surface that is actively being
projected away is different from growth in a surface nobody has scheduled. The
+8,610 in `consumer-projection` would qualify only if the deadlock in step 1 is
resolved first — which is the correct incentive.

### 4. Close out the bootstrap policy record

Mark all 13 surface entries `DELETED`, or replace the array with the closure
evidence reference. A policy that reads as in-flight when the work is finished
costs the next reader the half hour it cost this research.

## Open questions

**Is the +8,610 in `consumer-projection` new capability or new mechanics?** The
freeze covers nine files at a fixed 4,004 mechanics, and those nine did not move.
The growth is in the other 27 files of that subtree. Whether it is sterile
plumbing or more unmeasured mechanics is unknown, because nothing scans it. This
is the single most useful follow-up measurement and it is cheap once step 2
lands.

**Should `tools/tests/` count toward §5?** 16,683 lines, about a third of the
tree. Tests are hand-authored by nature and arguably should be exempt; but they
are also where mechanics hide when production code is frozen, and
`tools/tests/semantic-execution-graph.test.js` alone is 1,912 lines. The measure
should say explicitly which it is, because "line count under `tools/src/`"
currently excludes them by path and that may be accidental rather than intended.

**What is `tools/legacy/` and `tools/compatibility/` still doing?** 202 lines
between them, both named in ADR-0013 as projected seams rather than protected
infrastructure. They are small enough to delete or project as a demonstration
case, and doing so would be the first genuine §5 reduction that was not a
scheduled bootstrap retirement.

**Does the deadlock also block the SEJ work?** The resolver-home research
proposes moving roughly half the kernel carrier into declared data interpreted by
existing engines. That path does not obviously require the projector, which
suggests SEJ may be able to proceed while the projector deadlock is resolved
separately. Confirming that independence would let the two efforts run in
parallel rather than queue.
