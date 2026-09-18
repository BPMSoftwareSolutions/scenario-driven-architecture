# M0 first slice — the Node boot homed as resolver (0)

Status: landed 2026-09-17 in the working tree (not committed). Unit: M0 of the
estate ledger `sfx-embody:docs/sda-tools-uid-homing.md` §8, first slice
(declare the resolver boundary; move one end-to-end boot path).

Authority: `docs/transistor-model.md` (resolver 0 / declared 1; corollary 2:
the bootstrap is resolver code), `docs/decisions/0013-...` §3,
`governance/workspace/governance-rules.json` K029.

## Boundary declared

- K029(a) defines the resolver boundary as the `projectReferences.kernel` path
  of an admitted language-binding manifest plus its admitted native
  mechanic-provider bodies.
- Node's admitted binding (`languages/typescript/binding/scenario-kernel-node.binding.json`)
  declares `"kernel": "src/kernel"`. The bootstrap is homed at
  `languages/typescript/src/kernel/bootstrap/**`, i.e. **inside that declared
  boundary**. Its admitted native mechanic-provider bodies are the modules named
  by `kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json`
  under `languages/typescript/runtimes/node/`.
- Rule gap (transistor model G1): ADR-0013:48-53 also asks each binding to
  *declare* its boundary in the manifest; `kernel/schemas/language-binding.schema.json`
  carries no boundary key (only `projectReferences`), so the boundary is
  evaluable through `projectReferences.kernel` but not independently declared,
  and the manifest does not name the admitted provider bodies. The smallest
  boundary the rules admit was landed: placement inside the declared kernel
  path. Outstanding: the schema boundary key and per-language declarations
  (transistor model §10 request 1; homing ledger M7).

## Boot path moved

| Estate (before) | SDA (after) |
|---|---|
| `src/database-connect-boundary.mjs` | `languages/typescript/src/kernel/bootstrap/database-connect-boundary.mjs` |
| `src/database-read-session.mjs` | `…/bootstrap/database-read-session.mjs` |
| `src/read-authority.mjs` | `…/bootstrap/authority-read.mjs` |
| `src/read-execution-delivery.mjs` | `…/bootstrap/delivery-read.mjs` |
| `src/restrict-memory-process.mjs` | `…/bootstrap/process-restriction.mjs` |
| `src/credential-vault-realization.mjs` | `…/bootstrap/credential-realization.mjs` |
| carrier in `src/invoke-database-capability.mjs` (`executeEstateCapability`) | `…/bootstrap/declared-operation-carrier.mjs` (platform mechanics only; a Port naming `configuration.estateProvider` fails closed with `ESTATE_PROVIDER_NOT_PERMITTED` — that is the G7 data defect) |
| `src/database-delivery.mjs` invoke path | `…/bootstrap/invocation-boot.mjs` `invokeDeclaredCapability` (config read, DB connect, one pinned read session, declared reads, declared-graph invoke, result envelope) |

Estate delegation: `src/database-delivery.mjs` delegates `operation === 'invoke'`
to `invokeDeclaredCapability`; the other operations remain on the transitional
loader until their unit. The six moved estate modules are one-line re-export
shims carrying no behavior; they are deletion targets once the remaining
consumers (tests, scripts, non-invoke verbs) close.

## Live parity evidence

`sfx capability invoke say-hello-world --input {}` before and after the move:
canonical result (volatile timings removed) byte-identical (15,558 bytes);
`observedPathDigest sha256:20864ba25e20de3698d3affd2303f6064a7f50528ae79db9c33f24847a7f70ba`,
`canonicalGraphDigest sha256:8b859397e5bf18f8d24580ecfb3859fedc09f4150a69b40f7447273cbb014931`,
`realizedGraphDigest sha256:f7655bd9b1897fb19e823a226f0e9538f7ec9f6c85a0374c0f0f866b999a72de`,
one connection / one pin / one reader switch / six queries.
`invokeDeclaredCapability` also runs directly as a physical entry under the
estate delivery's permission profile with the same digest.

## Owed: Python and C# bootstraps (not faked)

Per transistor-model corollary 2 and §9.1, `python` and `csharp` are admitted
projection targets and owe, each, a native path from physical entry to canonical
authority to their resolver floor, without delegating executable semantics to
another runtime. No file was added for either language.

| Language | Kernel boundary (`projectReferences.kernel`) | Owed bootstrap path | Acceptance |
|---|---|---|---|
| python | `src/scenario_kernel/kernel` | `languages/python/src/scenario_kernel/kernel/bootstrap/**` | physical entry → config read → DB connect/query runner → declared authority read → declared capability invoke, natively; `say-hello-world` outcome `Hello, World!` with `canonicalGraphDigest sha256:8b859397…014931` and the declared outcome/observed-path parity reading reproduced; no Node delegation |
| csharp | `src/ScenarioKernel` | `languages/csharp/src/ScenarioKernel/bootstrap/**` | same acceptance, C#-native |

Until those land, the estate invocation path remains Node-only for non-Node
targets (transistor model G6).
