# SEJ command envelopes, effect bindings, and observable CLI time

Date: 2026-09-20. Source baseline: `0bdcbd7`; follow-up changes are in the working tree.
The Windows C# install was published, accepted, and selected for `sfx-embody`.

**Follow-up:** [Configurable CLI output and timing](cli-output-and-timing-configuration-2026-09-20.md)
corrects the noisy default and cmd single-quoted input described below. The
measurements and original install identifiers here are historical.

**Performance follow-up:** [One command, one pinned session](cli-performance-2026-09-20.md)
removes the duplicate vocabulary session and records a roughly 13% lower
median CLI wall time. Profiling located the remaining observation cost in a
declared SQL read and its transfer/evidence work; the graph interval alone
does not imply that time was spent in the SEJ interpreter.

The largest measured wall in the reported command is **observation projection**:
constructing its overlay and story after the provider calls. It is not all network
time. A second substantial cost is resolving the command vocabulary through a
separate pinned database session before opening the invocation session.

## Measured execution

Run from `C:\lab\repos\sfx-embody`, in either PowerShell or cmd.exe:

```text
sfx capability observe resolve-equity-market-price-evidence --display --input SPY
```

The final human-display run returned `EQUITY_MARKET_PRICE_EVIDENCE_RESOLVED`,
symbol `SPY`, and a populated payload. Its provider exchanges reported **259.65,
197.43, and 785.40 ms**, replacing the misleading hundredths-of-a-millisecond
readings. Observation projection took **2,074 ms**, display projection **256 ms**,
the measured kernel interval **7,363 ms**, and the external subprocess wall **8,241 ms**.

A separately retained installed `--json` run measured:

| Inclusive interval | Milliseconds |
| --- | ---: |
| Command vocabulary, including its database session | 1,027 |
| Main graph execution, including provider calls | 1,733 |
| Observation projection | 3,879 |
| Display projection | 234 |
| Kernel command, including runtime startup | 8,149 |
| Launcher native-process boundary, including kernel startup/shutdown | 8,367 |
| Launcher command through its final sampled boundary | 8,725 |
| Independent subprocess wall | 8,890 |

These are individual observations, not p50/p95 or a controlled before/after
benchmark. Database, provider, runtime/JIT, allocation, and workstation variation
remain visible. The [retained timing receipt](../governance/sej-migrations/command-timing.live-evidence-2026-09-20.json)
contains the complete phase records, without argv, SQL text, credentials, or bodies.

```text
cmd entry / PowerShell process creation
  |
  +-- shell startup
  +-- delivery selection
  +-- native process ----------------------------------------------+
  |     +-- runtime startup                                         |
  |     +-- command vocabulary -> connect / pin / read / close       |
  |     +-- delivery -> connect / pin                               |
  |     |     +-- read execution delivery and authority              |
  |     |     +-- compile / execute graph -> provider effects        |
  |     |     +-- observation projection  <-- remaining large wall   |
  |     |     +-- display projection                                |
  |     +-- rollback / close                                       |
  |     +-- render / write output                                  |
  |     +-- runtime shutdown                                       |
  +---------------------------------------------------------------+
  +-- launcher cleanup and final sample
```

In the initial implementation, started records were flushed before expensive work. `--json` leaves canonical
JSON on stdout; structured `SFX_TIMING` records on stderr require bound capture (`SFX_TIMING_CAPTURE=1`,
which the Windows launcher binds for an explicit `--trace` or an enabled observability sink), and human
mode renders kernel timing through shared SEJ. The initial Windows launcher always emitted structured
timing records. Both versions preserve the child output and exit code and honor the selected
delivery's interpreter arguments instead of assuming every target is an EXE.

Each process has its own clock domain and process ID. Durations are monotonic
after initial startup calibration. cmd.exe's initial `%TIME%` sample has about
10 ms resolution; direct PowerShell invocation uses process creation time.
C# uses OS process creation time, Node uses its process performance clock, and
Python's portable internal trace starts at module load. The launcher's native
process interval includes the Python interpreter/import time outside that trace.

**Do not add inclusive parents to their children or sum the two clock domains.**
Within a span tree, `selfMilliseconds` subtracts the union of child intervals,
counting overlapping children once. Remaining self time is reported rather than
silently assigned to a provider. `ended` means the scope closed; only an explicit
command result establishes `completed`, `failed`, or `cancelled`. The external
wall also includes cmd dispatch before its first sample, final trace serialization,
shell teardown, and the caller's subprocess overhead. That residual is not zero
and is not claimed as measured inside the kernel.

## Corrections and optimization

- Parent graph cells previously restarted their clock when a child returned.
  C#, Python, and Node now retain the clock across descent/return. Tests advance a
  fake provider clock by 50 ms and require both child and parent to include it.
- C# and Python `processTotal` could report system uptime. Command totals now use
  elapsed intervals. Node's total likewise starts at this command's boundary.
- Database connection, pin/reader setup, declared reads, graph compilation and
  execution, projection, rendering, and cleanup now have native spans. C# also
  exposes each declared carrier port. Python carries timing context into its
  timeout worker; Node isolates async phase contexts so completed phases cannot
  become parents of later siblings.
- The C# generic interpreter borrows a sequence source array for read-only
  iteration instead of copying the complete array at every nested join. Output
  values remain independent copies, and admission/work/value bounds still run.
  An initial comparable debug pair reduced display projection from 860 to 410 ms;
  the installed release measured 234â€“256 ms. These samples establish where work
  was removed, not a universal speedup ratio. Projection can reuse already read
  mechanic authority within the pinned session; no cross-session cache is added.

The remaining work is to profile allocation and repeated traversal inside the
declared observation projection, retain a fixed representative fixture, and
measure cold/warm p50/p95 before another optimization. Preserve the complete
story, overlay, observed-path digest, and failure semantics. Consider sharing
the vocabulary/invocation session only with explicit proof that grammar and
delivery use the same authority/model pin; a process-wide mutable cache would
weaken that guarantee.

## Shared semantics and the flywheel

The existing command-envelope declaration now supplies both invocation and suite
read envelopes in the Node, Python, and C# acceptance hosts. Their old builders
are deleted. Go and Java resolve the same eight fixtures using unchanged generic
loaders and primitives. The [envelope obligation](../governance/sej-migrations/command-envelope.v1.json)
is implemented; its [evidence inventory](../governance/sej-migrations/command-envelope.evidence.v1.json)
records scope and remaining work.

Against `0bdcbd7`, the three acceptance host files change by **-7 Node, -2 Python,
and -4 C# lines**. There are zero new policy primitives. Generic loader adaptation,
C# resource embedding, and native tests remain real implementation cost. This
small second migration reuses the first pilot's expensive resolver work; it does
not imply that this entire observability change reduces total source volume.

The new [command-timing SEJ authority](../kernel/semantic-authority/consumer/command-timing.sej.v1.json)
owns activation and human event formatting. Its pinned bundle and ten independent
vectors resolve in **all five** targets. C#, Node, and Python implement native
clock/stream/context adapters. Phase identifiers describe native boundaries;
the Windows launcher emits the observation ABI directly. Go/Java pure resolution
does **not** constitute a native CLI timing or lifecycle implementation.

```text
 observed defect / repeated policy
             |
             v
  retained examples + failure cases
             |
             v
  one SEJ declaration + pinned bundle
             |
             v
  five native resolvers + shared corpus
             |
             v
  rebind available hosts -> retire duplicate bodies
             |
             v
  live evidence + visible costs -> next bounded responsibility
             |                                      |
             +---------- reuse the same ground <----+
```

Python and C# production bootstrap effect bindings are now invocation-kind-aware
registry resolutions for external credential binding, governed HTTP exchange,
and the credential vault. The three event-port rows are declared; effects cannot
resolve as configuration mechanics. The production invocation retains one effect
context so a bound credential can be consumed by its later exchange. Tests cover
unknown/missing bindings, invocation kinds, context retention, alternate declared
IDs, and C# cancellation/vault behavior. Older projected-consumer maps remain a
separate retirement obligation.

## Installed behavior and verification

The published Windows C# artifact is
`039885e874c5a10dd99a5552d880037e40993295f284f7b751f5e984bcebc4ed`.
Estate selection is committed as `f6df7a6`. Its manifest digest is
`sha256:4e9c911b445e21dfc1ac707f26d4b07c69201b4c017bd36596255348d58987c4`.
Live acceptance is **ACCEPTED, 3/3 matched**, including the agent-observation
invocation (68.46 seconds). (Kernel-scoped result for the kernel selected at
this date; the current installed kernel's live acceptance state is in
[request-declared-change-execution-class.md](request-declared-change-execution-class.md)
§4b.) A separate full C# run excluding that live test passed
292 tests; the final timing/scheduler/SEJ subset passed 17.

Python full conformance passed 397 tests, then all three Windows launcher tests
passed separately. Node passed 198 SEJ-route tests and nine command/vector tests; its TypeScript
build passed. Java passed 144; the full
Go suite passed. Each target resolves 120 existing shared cases, eight envelopes,
and ten timing vectors. Test-method counts and vector counts are different units.
Native Python and permission-restricted Node runs also returned populated SPY
evidence with timing records; they were source-host checks, not installed parity
certificates. Python's physical entry now writes UTF-8 even with legacy redirected
stream encodings.

The quote defect was separate estate meaning: cmd.exe passes apostrophes in
`--input 'SPY'` as data. Estate commit `b170622` changes both fallback selectors
and their future provider-install template to reject missing required fields.
Rollback dry-run, same-transaction valid/invalid preflight, and installed CLI
checks passed. No guards were disabled. Plain `SPY` retains observed-path digest
`sha256:0724765ddbe8da85dc22ca478671087b0ff75ce3fa0332e3b06456aab5efa01d`;
literal apostrophes now produce `NATIVE_MARKET_PRICE_TESTIMONY_REJECTED` with
`REQUIRED_NATIVE_FIELDS_ABSENT`. This presence check is not a complete typed quote
validator. Exit 0 still means command delivery completed; inspect domain status.

Java's native CI job already exists. Still open: Go/Java lifecycle hosts and
effect bindings; Python live SQL declared-change/provider-add receipts; shared
manifest/receipt/routing/transition semantics; and the remaining observation
projection cost. None is certified by a green pure SEJ suite.
