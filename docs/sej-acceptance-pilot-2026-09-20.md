# SEJ acceptance pilot: implementation and retained evidence

**Date:** 2026-09-20  
**Baseline:** `52f4186d93d3efc60b5c7bcfbf6b55b6c2dbc56c`  
**Status:** Implemented in the working tree. Native verification scope is recorded below; this is not an estate deployment or a Go installation certificate.

## What changed

One [SEJ authority](../kernel/semantic-authority/consumer/kernel-acceptance.sej.v1.json)
now admits acceptance suites, projects observations, evaluates predicates, selects
alternatives, parses delivery text, and constructs the pure decision. Node,
Python, and C# acceptance hosts invoke it through small value adapters. Their
superseded decision implementations are deleted. Go executes the same bytes in
its own process, through its existing transformation engine.

The [bundle](../kernel/semantic-authority/consumer/kernel-acceptance.sej.bundle.v1.json)
pins the executable authority and the [pure profile](../kernel/semantic-authority/consumer/sej-pure-profile.v1.json)
by SHA-256. Node and Python load the installed semantic-authority tree once;
C# embeds these same files as resources. Each program retains its admitted
snapshot. Invocation data cannot select another authority or relax its profile.
The bundle's trust comes from the admitted installation containing it: matching
a candidate's own hashes would not establish permission to install that candidate.

Process launch, timeout, credential isolation, suite retrieval, clocks, and receipt
persistence remain native. No process, filesystem, provider, or database operation
is exposed by this pure profile. The existing declared-change admission, model
pins, and guard restoration are untouched and remain requirements for later
lifecycle migrations.

```text
                  installed bundle: authority + profile digests
                                      |
                                      v
                  +----------------------------------------+
                  | Shared acceptance SEJ                  |
                  | admit -> project -> decide -> report   |
                  +----------------------------------------+
                       |          |          |          |
                       v          v          v          v
                    Node       Python       C#          Go
                    native     native      native      native
                    resolver   resolver    resolver    resolver
                       |          |          |
                       +----------+----------+
                                  |
                       existing acceptance hosts
                       process / credentials / receipt
```

## Semantic contract and admission

This extends `semantic-transformation-authority.v1`; it does not introduce a
second expression language. The closed pure profile permits 28 operations.
Nine generic operations fill the actual gaps: `call`, `refuse`, `type`, `lookup`,
`object-entries`, `object-from-entries`, `structural-equals`, `json-canonical`, and
`matches`. Optional `stripBom` is added to `try-parse-json`. Acceptance vocabulary
and branching are composed in SEJ, never hidden in an acceptance-specific native
primitive. Other language targets are not declared to implement this profile.

| Meaning | Contract in this pilot |
| --- | --- |
| Program admission | Recursively check operation-specific required/optional fields, including dead branches. Reject unknown operations, duplicate transformation IDs, unresolved calls, and call cycles. The host fixes the allowed native operation set; the pinned profile supplies operand shapes. |
| Values | JSON objects/arrays/scalars, Unicode scalar strings, finite binary64 numbers. Integral magnitudes above `2^53 - 1` are refused. This is not an arbitrary-precision monetary profile. |
| Dynamic lookup | Dotted object-property traversal. Missing segments become null; arrays are not traversed. |
| Object construction | Explicit key/value entries; duplicate keys refuse. A key such as `__proto__` is data. Enumeration and canonical diagnostics order keys by UTF-16 ordinal order. |
| Equality | Structural objects, ordered arrays, boolean distinct from number, normalized numeric spelling and negative zero. Existing primitive `equals` is not widened. |
| Presence and emptiness | Encoded entirely in SEJ. Zero and false are present; null and empty string are absent. Empty collections have their explicitly declared behavior. |
| Alternatives | First matching alternative wins. If none matches, preserve the ordered aggregation of failures. |
| Parsing | Exactly one optional leading BOM. Malformed/trailing JSON, nontext, nonfinite or unsafe parsed numbers, and isolated surrogate text do not parse. Delivery still must be an object. |
| Patterns | Whole-string match of an admitted ASCII two-character-class pattern, such as `^[A-Za-z][A-Za-z0-9]*$`. Only ASCII letters/digits and the ranges `A-Z`, `a-z`, `0-9` are admitted in the classes. No groups, backreferences, or arbitrary regular expressions. |
| Work and size | At most 200,000 expression/value visits, depth 64, 20,000 nodes per inspected value, and 262,144 aggregate UTF-16 text units per inspected value, including keys. Inspect inputs, authority, and intermediate results. Check format/join expansion before allocating the expanded string. These are structural limits, not an operating-system CPU quota. |

The [pure decision contract](../kernel/schemas/kernel-acceptance-decision.v1.schema.json)
references the existing suite invocation schema. Recursive executable admission
is performed by the native program loader from the pinned profile; the older
outer transformation schema alone does not establish executable admission.

Compatibility corrections are explicit. Malformed conditions, empty condition
sets, missing operands, duplicate projections, unknown observed references,
unknown fields, malformed optional fields, and invalid projection names now fail
with `KERNEL_ACCEPTANCE_SUITE_REJECTED` instead of being skipped or accidentally
accepted. Native adapters preserve that refusal and exit status 4. Wrong-type
delivery `disposition`/`errorCode` values normalize to null. Canonical failure
diagnostics sort object keys and normalize numbers; Node formatting in this pure
profile treats dollar signs literally, consistently with the other resolvers.
Consumers that snapshot formerly noncanonical or malformed-input diagnostics
must adopt these corrections. Valid receipt field names remain unchanged.

## Verification and its limits

The [acceptance corpus](../conformance/corpus/sej/kernel-acceptance.v1.json)
contains 51 cases. The 34 delivery baseline outputs were captured from the old
Node evaluator before replacement and rechecked against its pinned Git source.
The suite and denial cases state the contract corrections separately. The
[primitive/refusal corpus](../conformance/corpus/sej/pure-profile.v1.json)
adds 28 cases, including dead-branch admission, reference cycles, Unicode/key
ordering, numeric spelling, unsafe parse values, literal formatting, and resource
bounds. Expected results are retained data, not outputs regenerated from the
candidate implementation.

All four native runners execute those shared cases. Node, Python, and C# also
compare their public acceptance adapters with the corpus. Tests check digest
tampering, schema/obligation references, and declared performance bounds. Existing
host tests exercise process launch, receipt writing, mismatch refusal, and adding
an invocation through the suite document. A C# value-ownership bug found by receipt
construction was fixed at the adapter boundary.

The [verification recipe](../governance/sej-migrations/verification.v1.json)
records native commands and absolute pilot performance bounds: cold program load
under 1 second; mean warm pure decision under 50 ms over 20 rounds of the 34
baseline delivery cases. The native tests enforce those bounds. Measurements on
this Windows workspace during development were:

| Resolver | Cold load | Mean warm decision |
| --- | ---: | ---: |
| Node (final run) | 3.5 ms | 0.60 ms |
| Python | 15.5 ms | 8.74 ms |
| C# | 11.3 ms | 2.68 ms |
| Go | 4.2 ms | 0.79 ms |

A separate Node comparison ran 100 rounds / 3,400 decisions against the old
source and the new production adapter: **0.0047 ms old versus 0.6012 ms SEJ**.
Interpretation and admission checking cost time. These results establish ample
room within the absolute acceptance budget, not runtime acceleration. They
exclude process launch and builds and are observations on one machine, not
cross-machine rankings. Budgets were recorded during pilot verification before
release; the original plan's proposed pre-switch performance baseline was not
completed before the working-tree adapters were wired. No historical C#/Python/Go
speedup is claimed.

Reproduce the historical comparison with `npm --prefix languages/typescript run benchmark:sej`
when the baseline commit is available locally. This test-only benchmark reads
the pinned old source from Git, rechecks its golden outputs, and compares both
implementations over the same corpus. Production has no legacy fallback.

Final native checks: **116 Node tests, 300 Python tests, 32 scoped C# tests, and the full Go platform suite passed.** The TypeScript build passed. A final declaration-order admission correction was then rechecked with 85 Node SEJ tests, 81 Python SEJ tests, the three C# SEJ facts, and the full Go platform suite; the shared corpus now has 79 cases per target.

The [evidence inventory](../governance/sej-migrations/kernel-acceptance.evidence.v1.json)
records final test scope, source hashes, and source-line accounting. CI keeps the
existing native suites, adds the Node SEJ route to its native test command, and
runs the Go platform suite. The C# live-ground installation test was attempted
but exceeded a 30-second inactivity bound; it is excluded from the scoped pilot
recipe. Its local run is not counted as passing. No successful live-estate
acceptance or repository-wide full-gate run is claimed.

## What this turn contributes to the flywheel

The [implemented obligation](../governance/sej-migrations/kernel-acceptance.v1.json)
pins the old bodies, names contracts and native boundaries, and links the reusable
verification route. The three acceptance host files shrink by **320 net lines**:
107 Node, 103 Python, 110 C#. The generic interpreter and loader work costs more
native lines than that first removal saves; the evidence inventory counts it
separately: **+1323 generic native lines**, making **+1003 net native lines** across the measured runtime files. Calling this turn a total source reduction would be misleading.

```text
 +-------------------+     +----------------------+     +-------------------+
 | Pin one old body  | --> | Independent cases    | --> | Shared SEJ body   |
 | and its contract  |     | + refusal cases      |     | + pinned profile  |
 +-------------------+     +----------------------+     +-------------------+
          ^                                                       |
          |                                                       v
 +-------------------+     +----------------------+     +-------------------+
 | Next obligation   | <-- | Reusable loader,     | <-- | Native proof,     |
 | uses same ground  |     | primitives + corpus  |     | rebind + deletion |
 +-------------------+     +----------------------+     +-------------------+
```

The [next obligation](../governance/sej-migrations/command-envelope.v1.json) is
deliberately small: move delivery-envelope construction from the same three hosts
into a shared transformation. It reuses `object`, `path`, `if`, `literal`, all
four loaders, and this corpus/verification route. Capture its current shapes and
omission/null rules before authoring; expect zero new native policy primitives.
Then measure native files changed, bodies retired, and verification reused.
That second migration supplies the first direct evidence of acceleration.

Under [ADR-0015](decisions/0015-remove-the-hand-authored-tooling-surface.md), this
work lives in `kernel/`, `languages/`, `conformance/`, and `governance/`. It creates
no replacement tooling tree or projector obligation. The K029-K032 policies are
not represented as automatically enforced repository-wide by these native tests.
