# Request — what a frontdoor-only host needs from the resident kernel

Date: 2026-11-03. From: sfx-api (`sfx-api/docs/request-sda-frontdoor-only-host.md`), through the
owner. Rules: `kernel/semantic-authority/execution/resident-delivery.semantic-authority.json`.

## 1. Evidence

The host wants `host/serve.py` to be a frontdoor and nothing else. About 500 of its 716 lines are a
runtime the kernel does not offer. Each of the host's four claims was checked against the kernels at
`29355da`:

| Claim | Finding |
| --- | --- |
| The resident loop serves one envelope at a time. | True in all three kernels (`ResidentDelivery.RunAsync`, `runResidentDelivery`, `run_resident_envelopes`). `docs/request-resident-kernel-delivery.md` deferred parallel envelopes until a host's concurrency need exceeded serialized throughput. A stream or a run holding a kernel for minutes is that need. |
| Each envelope answers with one line. | True in all three. |
| No work outlives an envelope's answer. | True. `docs/declaration-controlled-concurrency-design-2026-09-21.md` keeps detached work out of its first profile. |
| A declared provider's state may not outlive an envelope. | Unverified by the host; it was a parity defect. C# types' statics and Node's module cache keep a provider module for the process. Python executed a file module again on every resolution, so a provider's state survived in two kernels and was lost in the third. No rule said which was right. |

## 2. Decided: a provider module lives as long as the process (R1)

The generic resolver loads a provider module once per kernel process, identified by its resolved
path or name, and never executes it again. Its state is the process's, shared by every envelope.
A factory export is still called per resolution. A provider that keeps state answers for that state
under concurrent envelopes.

- **python:** both resolver loaders (`mechanic_registry._load_export`,
  `declared_provider_operation._load_export`) load through `adapters/provider_modules.py`, one module
  per resolved path for the process.
- **csharp, node:** already so.

Conformance, in each kernel's declared-read port suite: one host provider module resolved twice
through the generic resolver keeps its count across the resolutions. The test fails on the python
kernel at `24ce0c2`.
