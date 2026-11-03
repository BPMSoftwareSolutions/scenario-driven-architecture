# Request — compile each declared graph once per process

Date: 2026-11-03. From: sfx-api, through the owner. Rules:
`kernel/semantic-authority/execution/compiled-plan-cache.semantic-authority.json` (P1–P5).

## 1. Evidence

sfx-api measured one warm envelope (WSL, the host bundle, `GET /sfx/v1/session` answered 401) and found
most of its time around the SEJ rather than in it: about 0.25 s of session setup, about 0.5 s compiling
and realizing `serve-http-request` (242 cells) and `serve-api-request` (422 cells), about 0.2 s
executing cells with their digests and testimony, and microseconds per operator.

The kernel compiled every graph from its sources on every envelope, although U12 makes a compiled plan
depend on the declared sources only.

Measured here on `serve-api-request`'s graph source from the host bundle (minimum of 20 runs):

| C# kernel | `serve-api-request` | `serve-http-request` |
| --- | --- | --- |
| compile, before | 325 ms | 107 ms |
| compile, after the compiler fixes (§3) | 104 ms | 24 ms |
| a warm envelope's compile, served from the cache | 3.7 ms | 1.0 ms |

Node compiles `serve-api-request` in about 53 ms and Python in about 155 ms. Each kernel's canonical
graph digest for it is `sha256:16e4f6e6…`, unchanged by everything below.

## 2. Rules

- **P1 sources.** A compiled plan is a function of the declared sources alone. A process compiles each
  distinct declared source once and serves later compiles of it from its cache, with the envelope's
  own input.
- **P2 key.** The SHA-256 of the declared sources as the compilation port reads them. Any change to
  them is another plan. No generation, pin, session or capability identity is part of the key, so the
  cache serves estate and host-bundle capabilities alike and cannot serve a stale plan.
- **P3 budget.** 32 MiB of serialized plans per process, least recently used out; a larger plan is
  compiled and never held.
- **P4 identity.** A served plan equals a fresh compile: graph, source map and canonical digest.
- **P5 parity.** csharp, node and python.

| Mechanic | csharp | node | python |
| --- | --- | --- | --- |
| Cache | `Graph/CompiledPlanCache.cs` | `runtimes/node/compiled-plan-cache.mjs` | `adapters/compiled_plan_cache.py` |
| Compile through it | `SemanticExecutionGraphCompilationProvider.CompileThrough` | `compileThrough` | `compile_through` |

Conformance, the same four tests in each kernel
(`CompiledPlanCacheConformanceTests.cs`, `compiled-plan-cache.conformance.test.mjs`,
`test_compiled_plan_cache.py`): a served plan equals a fresh compile with the envelope's own input;
changed sources are another plan; the held plans stay within the budget, least recently used out; a
plan larger than the budget is never held.

## 3. The C# compiler, made faster without changing a byte

The C# compiler took three to six times as long as Node's on the same sources. Each change below keeps
the compiled bytes and every digest identical; the cross-language digest vectors in the suites pass
unchanged.

- **Canonical digests are streamed.** `GraphCanonical.Sha256` and the scheduler's per-cell `Digest`
  built a canonical copy of the value before hashing it, and `Digest` created a new
  `JsonSerializerOptions` on every call. Both now write the canonical bytes straight to the hash buffer
  (`Graph/CanonicalJsonDigest.cs`). The scheduler's testimony digests use the same path.
- **Compiled fragments move instead of being copied.** A transformation fragment's cells were cloned
  at every level of the expression they came from, and twice more on assembly.
- **The validator indexes once.** It searched every edge for every cell, and ran one breadth-first
  search per edge to find undeclared cycles. It now builds its lookups once and finds cycles from
  strongly connected components. Its findings are sorted, so their order is unchanged.
- **Normalization is checked once.** The validator normalized the compiler's already-normalized graph
  twice to prove idempotence; for that graph one normalization proves it.

## 4. Not done here

- **Lighter testimony.** Testimony is part of a run's result and of its observed path. Whether a run
  nobody observes may carry less of it is a rule change for the delivery-observation authority, to be
  decided after sfx-api measures what the faster digests above leave of the ~0.2 s.
- **Session setup.** The ~0.25 s per envelope is the kernel's own estate session (KV-001).

## 5. Exit criteria

- [x] Rules admitted; conformance passing in all three kernels.
- [ ] sfx-api measures a warm envelope on sfx-api-test with the kernel built from this change.
