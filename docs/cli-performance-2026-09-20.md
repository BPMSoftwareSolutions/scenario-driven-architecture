# CLI performance: one command, one pinned session

**Next measured improvement:** [SEJ output experience](sej-output-experience-2026-09-20.md)
removes the optional full overlay/story projection from default human display.
The measurements below describe the preceding one-session change, where full
projection still ran on every observation.

The installed equity observation command improved from **7.707 s to 6.694 s
median external wall time**, approximately **13%**, across five fresh-process
runs before and five after. C#, Node and Python now resolve the command grammar
and execute the command using the same connection, transaction, model pin,
reader identity and data-access authority. The installed measurement is C#;
this is not a cross-language speed comparison.

The [evidence receipt](../governance/sej-migrations/command-performance.evidence-2026-09-20.json)
retains samples, session counts, phase records, acceptance and verification.
It follows the [output/timing configuration work](cli-output-and-timing-configuration-2026-09-20.md).

## What changed

```text
BEFORE
  start -> connect -> pin -> vocabulary -> rollback/close
        -> connect -> pin -> execution -> observation -> display -> close

AFTER
  start -> connect -> pin ------------------------------------------+
                         vocabulary -> parse -> execute             |
                                       -> observation -> display    |
                       one authority/model version throughout      |
                    +-----------------------------------------------+
                    v
              rollback/close -> render -> final timing
```

The grammar receives the operations read inside the delivery session. The same
operations and data-access instance reach execution. Unknown operations close
that session before any graph execution. There is no cross-command authority
cache, static command vocabulary, or new native semantic rule. Help still has
its own read because it has no delivery. Closed-envelope execution remains a
single-session path. Node's separate legacy project lifecycle retains its own
session boundary and existing refusal behavior.

The greeting command's evidence now counts eight queries instead of seven:
the vocabulary query previously happened in a separate session outside that
evidence. Total work fell; the reported session includes more of the command.

C# also exposes native `database-serialize-input`,
`database-execute-and-read`, and `database-canonicalize-evidence` spans. They
separate JSON preparation, the SQL/transport/read interval, and evidence
construction without attributing network waits to interpreter work. These
extra native subphases are currently C# instrumentation; shared timing policy
is unchanged, and Go/Java native CLI parity is not claimed.

## Installed measurements

Every measured invocation ran from `C:\lab\repos\sfx-embody` through `cmd.exe`:

```cmd
sfx capability observe resolve-equity-market-price-evidence --display --input 'SPY' --json
```

| External subprocess wall, milliseconds | Before | After |
| --- | ---: | ---: |
| Run 1 | 11,179.076 | 6,693.844 |
| Run 2 | 7,406.853 | 6,625.326 |
| Run 3 | 7,706.890 | 6,504.647 |
| Run 4 | 8,499.925 | 7,775.001 |
| Run 5 | 7,421.349 | 6,824.593 |
| Median | **7,706.890** | **6,693.844** |
| Pinned sessions per command | **2** | **1** |

Each run used a new process, with normal workstation/database/provider caches.
The batches were sequential, not randomized; caches were not flushed. Five
samples are enough to expose this local improvement, not to establish a
production tail-latency SLA or a cold-machine p95. Provider and database timing
remain variable. Inclusive phase durations must not be added to their parents.

Median vocabulary phase time changed from 1,000.524 to 66.105 ms, but its
boundary changed: the old phase included the extra connect/pin/close, while
the new phase is nested inside the shared session. Use external wall and
session counts to assess the saving; it is not a 15-fold faster grammar parser.

Observation projection was **2,062.105 ms before and 2,161.103 ms after** at the
median. This change removes duplicate startup work; it has not solved the
observation read's substantial remaining cost.

The exact human command, without `--json`, returned **SPY 761.69 USD**, market
state `CLOSED`, attribution `Delayed Quote`, and a populated equity payload.
That is the retained provider observation, not a current-price guarantee. It
printed three timing lines, retained **136 timing records**, and took
6,769.956 ms externally. Console timing configuration still controls
presentation independently of capture and result visibility.

## Where the remaining observation time goes

The observation builder is a **declared SQL read**, not a large SEJ expression.
The initial generic `executeDeclaredGraph` interval included that read and its
transport; it did not identify interpreter CPU as the bottleneck.

The retained representative workload has:

| Compact JSON component | Bytes |
| --- | ---: |
| Bound observation request | 1,637,367 |
| Expected complete overlay and story | 974,400 |

A five-iteration replay of the unchanged statement in the Debug conformance
harness measured
1,796.046 / 1,528.991 / 1,616.090 / 1,458.306 / 1,741.253 ms. Instrumented
replays placed approximately 1.35–1.72 s inside SQL execution/transfer/read,
5–14 ms in input serialization, and 43–83 ms in evidence canonicalization.
The installed CLI measurements above use the published Release artifact.
Process-wide allocated-byte deltas were roughly 139–170 MB per replay; they
include runtime/driver work and are not exact allocation attribution.

Sampled thread time showed waits and SQL client network callbacks. Allocation
samples were dominated by strings, character arrays and byte arrays. These
observations do not establish a SQL-client defect or an exact network-only
duration. A separate `STATISTICS TIME` run reported about 687 ms summed SQL
elapsed time across its messages against 2,067.5 ms for the native read;
server statistics and client intervals are different measurements.

The checked-in [compressed fixture](../conformance/corpus/performance/equity-observation.v1.json.gz),
[digest metadata](../conformance/corpus/performance/equity-observation.v1.metadata.json)
and [replay tool](../languages/csharp/conformance/observation-benchmark/README.md)
make this investigation repeatable without provider calls during replay. The
tool uses a real pinned SQL reader; it is not offline. Every iteration compares
the complete overlay/story, and the retained gzip workload passed three replays.

The next optimization should reduce repeated JSON/SQL transfer and construction
using declared input/output semantics, with this complete-output comparison as
its gate. Any smaller observation request belongs in a declaration that every
host resolves. Handwritten per-language field pruning would create exactly the
parity burden the SEJ migration is meant to remove. Streaming, synchronous
driver reads and SQL index experiments did not establish a reliable saving and
were not retained. No estate SQL authority was changed in this turn.

## Verification and selection

- C#: 22 focused entry, timing and SEJ acceptance tests passed.
- Python: 47 entry/timing tests passed.
- Node: 54 timing, command, provider lifecycle and session checks passed,
  including both explicitly enabled live SQL session tests, zero skipped.
- Success/refusal tests in all three hosts require one connection, one pin
  setup, one cleanup, and vocabulary nested inside that session. Success
  retains the greeting observed-path digest; refusal executes no graph.
- All ten live equity samples returned a positive SPY price and the same
  observed-path digest. The human display check preserved the actual data.
- Installed C# acceptance: **ACCEPTED, 3/3 matched**, for the kernel selected
  at this date. The current installed kernel's live acceptance state (2/3,
  equity one-of drift recorded) is in
  [request-declared-change-execution-class.md](request-declared-change-execution-class.md)
  §4b.

Run Node's live regression route with `SFX_CLI_SQL_TESTS=1` and
`npm --prefix languages/typescript run test:cli-sql`. It is deliberately skipped
without that explicit opt-in. C#/Python live cases require the configured boot
credential vault; those cases ran successfully here.

Accepted artifact:
`f6fddc7968ce12dea5ab034bc8eec49b581805e1b37932ed15b97ca28bb778d2`.
Manifest:
`sha256:13375f31378de1ab904136c9dae9f9f4386bce560bc0bff57c469a568f38e089`.
Estate commit `ae064e3` selects it. The source baseline is `148552a` plus the
recorded working-tree changes; this document does not claim a clean-source
release. The existing configurable timing work is preserved.
