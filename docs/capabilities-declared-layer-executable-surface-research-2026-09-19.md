# The capabilities tree: executable surface in the declared layer

**Status:** Research — for team review
**Date:** 2026-09-19
**Scope:** `capabilities/` (sda-api, sda-platform, sda-tooling)
**Related:** ADR-0013 §2 (everything else is a projected artifact), K016, K029, [SEJ resolver opportunity research](semantic-executable-json-resolver-opportunity-research-2026-09-19.md)
**Question:** why does the declared(1) layer contain executable code at all, when only resolver(0) should?

## Summary of findings

The question is the right one to ask, and the answer splits cleanly in two.

**On presence: the tree is far cleaner than a file count suggests.** `capabilities/`
holds 387 executable files, which looks alarming. 381 of them sit under a
`projected/` directory, 324 carry `.generated.` in the name, and they average
**six lines each**. The Node capability runtime — 55 of those files — is three
lines: a provenance comment, an import, and a bind call. These are not code
bodies. They are the projection seams ADR-0013 §2 explicitly provides for, and
they score zero on the twelve mechanics because there is nothing in them to
score.

Only **six** hand-authored executable files are tracked outside `projected/`,
and none of them is executed.

**On integrity: the provenance that justifies their presence does not hold.**
Of 1,507 files recorded across 54 projection manifests, **509 do not match their
own recorded digest**. The split is not random — it is total and it is along the
declared/executable line:

| Recorded file kind | Drift |
| --- | --- |
| `capability-runtime.generated.mjs` | 51 / 53 |
| `conformance-query.generated.mjs` | 51 / 53 |
| `capability.projected.test.mjs` | 51 / 53 |
| `<name>-cli.generated.mjs` | 51 / 53 |
| `ProjectedConsumerClient.generated.cs` | 50 / 50 |
| `consumer.generated.py` | 50 / 50 |
| `Program.generated.cs` | 50 / 51 |
| `Directory.Build.props`, `*.csproj` | 50 / 50 |
| `conformance-query.json` | **1 / 53** |
| `consumer-execution-plan.node.json` | **1 / 53** |

**Every JSON declaration matches. Every executable artifact does not.** 50 of 53
capabilities carry drift; 3 are clean.

So the honest answer to "why is there code in the declared layer" is: *because
projection seams legitimately live beside their declarations* — but the evidence
that makes them legitimate is currently false for the executable half of the
tree.

## The presence question, answered precisely

### What the 387 files actually are

```
387  executable files under capabilities/
381  under a projected/ directory
324  named *.generated.*
  6  hand-authored, tracked, outside projected/
  0  in sda-api
```

By file count `capabilities/` is 2,136 JSON + 162 `.feature` + 387 executable —
roughly **87% declaration**.

Sizes, from the tracked tree:

| Artifact kind | Files | Total lines | Per file |
| --- | --- | --- | --- |
| `capability-runtime.generated.mjs` | 55 | 165 | 3 |
| `conformance-query.generated.mjs` | 55 | 165 | 3 |
| `capability.projected.test.mjs` | 55 | 165 | 3 |
| `consumer.generated.py` | 51 | 204 | 4 |
| `Program.generated.cs` | 52 | 233 | 4.5 |
| `ProjectedConsumerClient.generated.cs` | 51 | 1,479 | 29 |

A complete Node capability runtime, in full:

```javascript
// GENERATED PURE PROJECTION SEAM. Do not hand-edit.
import bind from "../../../../../../languages/typescript/runtimes/node/admitted-consumer-platform.mjs";
export const executeCapability = bind(import.meta.url, "../application-binding.node.json");
```

There is no branching, iteration, construction, validation or meaning here. The
meaning is in `application-binding.node.json`; the seam only names it. This is
exactly the shape K016 demands of projected consumer source, and it is the
strongest evidence in the repository that the projection design works.

The one artifact kind worth a second look is `ProjectedConsumerClient.generated.cs`
at 29 lines per file — an order of magnitude above the others. It is still small,
but it is the only emitter output large enough to hide a mechanic, and it should
be spot-checked against the twelve counters rather than assumed sterile.

### The six hand-authored files

| File | Lines |
| --- | --- |
| `verify-scenario-semantic-carrier-validation-conformance/fixtures/valid-managed-validator.carrier.ts` | 310 |
| `verify-scenario-semantic-carrier-extraction-conformance/fixtures/valid-managed-extractor.carrier.ts` | 310 |
| `verify-scenario-semantic-carrier-validation-conformance/fixtures/valid-validator.carrier.ts` | 138 |
| `verify-scenario-semantic-carrier-validation-conformance/fixtures/hidden-meaning.carrier.ts` | 69 |
| `verify-scenario-semantic-carrier-validation-conformance/fixtures/unresolved-identity.carrier.ts` | 59 |
| `verify-scenario-semantic-carrier-extraction-conformance/fixtures/valid-extractor.carrier.ts` | 39 |

**These are never executed.** Every consumer reads them as text:

```javascript
const source = fs.readFileSync(new URL(".../valid-extractor.carrier.ts", repositoryRoot), "utf8");
```

They are inputs to capabilities whose job is to extract and validate semantics
*from* TypeScript carrier source. `hidden-meaning.carrier.ts` is a negative
fixture — it must contain hidden executable meaning, because proving the
validator rejects it is the whole point.

So they are not a violation of "only resolver(0) has code." They are **data that
happens to be shaped like TypeScript**, and treating them as executable surface
would be a category error that breaks the capability they serve.

They are, however, in the wrong place. K006A requires canonical fixtures to live
under `/conformance/corpus`. These sit under `capabilities/`, carry a `.ts`
extension that invites every scanner to treat them as source, and have no
declaration marking them as inert. That is a placement and labelling defect, not
a code-in-the-declared-layer defect.

## The integrity question, which is the real one

### The manifest records outputs but not inputs

Each projected capability carries a `projection-manifest.json`:

```json
{
  "projectionManifestType": "consumer-capability-projection-manifest.v1",
  "generator": "scenario-driven-architecture/tools/src/consumer-projection",
  "authorityRefs": ["capability.authority.json", "semantic-graph.authority.json", ...],
  "files": [{ "path": "...", "executableOrigin": "PROJECTED", "sha256": "..." }]
}
```

`files` carries a SHA-256 per output. `authorityRefs` carries **paths with no
digests** — checked across all 54 manifests, not one records an input digest.

The consequence is structural: the manifest can detect that someone hand-edited a
projected file, but it can never detect that the authority changed and the
projection went stale. Output digests without input digests are half a
provenance record, and it is the half that does not answer the question the
declared layer needs answered.

### The digests were wrong when they were written

The natural assumption is that 509 mismatches are accumulated drift. They are not.

Taking `admit-execution-vector` as the case: the seam and its manifest were
committed in the **same commit** (`887539b`, "promote batch 1B and 1C tooling
capabilities to projected runtimes"), and they disagreed on arrival.

```
manifest records : c9343f53e50bdc30721ef1fae20fcbfbb8c1977c2030958387f8421e06fd2f85
file on disk     : af51a7eab2c4aae62a4bc6b4e312e828416773b3a56a25b4479238d2e1476f0d
file size        : 252 bytes
```

Two hypotheses were tested and rejected. It is not a line-ending artifact — the
files are LF and hash correctly as raw bytes. It is not the varying relative-path
depth between `sda-platform/<cap>/` and `sda-tooling/projected-tools/<cap>/` —
no depth substitution from 1 to 9 produces the recorded digest.

The recorded digests correspond to an **earlier generation of the emitter**,
carried forward when the emitter's output changed. The two clean
`capability-runtime.generated.mjs` files are the two whose emitter output
happened not to change.

This reframes the finding. The provenance is not decaying; for the executable
half of the tree it **was never true**.

### The gate exists, and it is red

This is not a dormant theoretical gap.
`tools/tests/conformance/capability-authority.test.js` already asserts exactly
this invariant for any capability bound through `provider-bindings.json` with
`protocol: projected-consumer-runtime-v2`:

```javascript
assert.equal(manifestEntry?.sha256,
  crypto.createHash("sha256").update(fs.readFileSync(implementationPath)).digest("hex"));
```

Run today, **2 of 11 subtests fail** — `workspace-governance` and
`execution-vector-projection` — on precisely the `c9343f53…` / `af51a7ea…`
mismatch above.

So the design was right, the check was written, and it is failing. The 509-file
drift is the same defect in the capabilities that have no provider binding and
therefore no gate at all.

### The declared layer is imported as a code dependency

```typescript
// tools/src/capabilities/workspace-governance/admit-language-declaration/provider.ts
import { executeCapability } from
  "../../../../../../capabilities/sda-tooling/projected-tools/admit-language-declaration/projected/node/capability-runtime.generated.mjs";
```

`tools/` reaches six levels up and into `capabilities/` for a runtime body. This
is the promotion path working as designed — a tool provider replaced by its
projected capability — but it means `capabilities/` is on the runtime import
graph, not merely the authority graph. A stale or drifting artifact there is not
inert documentation; it is live code.

### The layer's own contract never admitted a code directory

`capabilities/README.md` documents the per-capability structure as:

```
capability-name/
├── feature/
├── scenarios/
├── contracts/
├── semantic-authority/
└── fixtures/
```

There is no `projected/` in it. The actual layout is `capability.authority.json`,
`*.authority.json`, `contracts/`, `features/`, `fixtures/`, **`projected/`**. The
README also still describes top-level `system/` and `examples/` directories that
do not exist; the real top level is `sda-api`, `sda-platform`, `sda-tooling`.

Executable output was added to the declared layer without the layer's own stated
contract being updated to admit it. That is the documentation trace of the
question being asked here: nobody decided the declared layer should hold code;
it accreted.

## Long-term solution

### The principle

The layer holds two different kinds of thing that have been conflated:

- **Declaration** — authored authority. Reviewed, diffed, owned by humans. This
  is what `capabilities/` is for.
- **Admitted projection evidence** — bytes a projector emitted, retained because
  admission is byte-identity based (`previously-admitted-and-untargeted-artifacts-remain-byte-identical`).
  Reviewed only by machine, never edited, meaningful only in relation to the
  inputs that produced it.

Both legitimately exist. Storing the second inside the first, under a directory
the layer's contract never admitted, with a provenance record that omits its
inputs, is what produces the confusion.

### Four steps

**1. Complete the provenance record before anything else moves.**

`consumer-capability-projection-manifest.v1` gains input digests:

```json
"authorityRefs": [
  { "path": "capability.authority.json", "sha256": "..." }
]
```

plus a `projectorDigest` identifying the emitter generation. A manifest then
answers both questions: *were these bytes hand-edited* and *are these bytes
current*. Without this step, any regeneration produces a fresh set of digests
that are equally unverifiable, and the problem recurs on the next emitter change.

**2. Regenerate, and make the existing gate repository-wide.**

The digest assertion in `capability-authority.test.js` is correct and should not
be rewritten — it should be lifted out of a per-capability test into a scan over
all 54 manifests, reporting `PROJECTION_PROVENANCE_MISMATCH`. Today it covers
only capabilities that happen to have a provider binding, which is why 509 files
drift unobserved while 2 subtests fail loudly.

Sequencing matters: regenerate *after* step 1, or the regeneration records
another round of input-free digests.

**3. Decide where admitted projection bytes live, and write it down.**

Two defensible answers:

- *Keep them in place*, and update `capabilities/README.md` and the governance
  policy to admit `projected/` explicitly as machine-owned evidence — with a
  stated rule that nothing under `projected/` is hand-edited, reviewed as source,
  or counted as declared surface.
- *Move them to an evidence root* (`artifacts/` already serves this role for
  conformance results), addressed by capability id and projector digest, leaving
  `capabilities/` as pure declaration.

The first is less disruptive and preserves the co-location that makes the
promotion path readable. The second gives the cleaner answer to the question that
prompted this research. Either is better than the current state, which is the
first without having said so.

Note the constraint: `tools/` imports directly from `capabilities/*/projected/`.
Moving the bytes means rewriting those imports, so option two is a larger change
than it appears.

**4. Relocate and relabel the six carrier fixtures.**

Move to `conformance/corpus/` per K006A. Give them an extension that does not
invite execution, or a sibling declaration marking them inert test input. The
negative fixtures in particular (`hidden-meaning.carrier.ts`) will trip any
mechanic scanner that treats them as source, and the correct response to that
trip is "this is data", which the tree currently has no way to say.

### What this does not require

It does not require removing the projection seams. They are three lines, they
carry provenance, they score zero on the twelve mechanics, and they are the
mechanism by which a capability becomes runnable without hand-authored execution
code — K014 and K015 in working form. The instinct that code in the declared
layer is wrong is right in general and does not apply to these.

## Open questions

**Is `ProjectedConsumerClient.generated.cs` sterile?** At 29 lines per file it is
the only emitter output with room for a mechanic. It should be run through the
twelve-counter evaluator rather than assumed clean, since nothing currently
scans `capabilities/` for mechanics at all.

**Why did the emitter output change without the manifests being rewritten?** The
answer determines whether step 2 is a one-off repair or a recurring failure mode.
If the projector writes artifacts and manifests in separate passes, or preserves
an existing manifest when regeneration is partial — and
`preserve-admitted-projection-on-incomplete-regeneration` suggests partial
regeneration is an anticipated state — then the mismatch is designed in and the
fix belongs in the projector, not in the data.

**Should `capabilities/` be on the runtime import graph at all?** The promotion
path deliberately puts it there. That is defensible, but it means the declared
layer's integrity is a runtime correctness concern, not a documentation concern,
and it should be gated accordingly — which today it is not.

**How many capabilities are actually promoted?** 53 carry projected output; only
a subset are bound through `provider-bindings.json` and reachable at runtime. The
remainder are projected but unwired. Whether those are in-flight promotions or
abandoned ones changes whether the drift matters, and neither the manifest nor
the capability declaration records promotion state.
