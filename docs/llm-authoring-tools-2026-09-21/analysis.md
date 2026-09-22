# LLM authoring tools — synthesis

**Date:** 2026-09-21
**Status:** Research record; uncommitted. Premise: models are staff and need declared, reusable tools; the platform executes tools; the model only proposes. Reuse-first applies throughout.

## Documents

- [`model-tool-substrate.md`](model-tool-substrate.md) — what exists for tool use today.
- [`altitude-tool-catalog.md`](altitude-tool-catalog.md) — 31 tools across the 11 authoring altitudes, classified reuse-first.
- [`tool-execution-and-write-path.md`](tool-execution-and-write-path.md) — tool-call/result envelopes, registry, write-path matrix, authority separation, phases.
- [`tool-to-altitude.v1.json`](tool-to-altitude.v1.json) / [`tool-to-altitude-shapes.md`](tool-to-altitude-shapes.md) — the JSON shape for every tool-to-altitude mapping (31 definitions, machine-readable).
- [`tool-registry-and-write-sql.md`](tool-registry-and-write-sql.md) — the SQL: registry, envelopes, receipts, and the per-tool writer map (19 writer patterns), all reads validated with rollback batches.

## What the research found

**Substrate.** No native tool-calling exists: the connector request is closed structured generation (no `tools`/`functionDeclarations`). But the propose→execute loop already works: the relevance read computes a visible capability set, the builder renders it into the request, the model returns `{capability,input}`, a resolver checks declaration existence, a route admits it, and the platform invokes it. The three most reusable primitives are authority-transformation ports, declared reads, and the candidate filing kind with receipts. Gaps: a tool registry (curated catalog projected as `{tool,arguments}`) and a tool-result flow (tool-call intent, tool-result envelope, conversation identity, a second model turn).

**Catalog.** 31 tools: **10 REUSE, 4 COMPOSE, 12 PROFILE, 5 NEW**; about **9 callable today**. Shared tools cover inventory reading, capability search, contract reads, preflight, candidate filing/receipts, and observation reading. The first five to build: `preflight.run`, `candidate.file`, `inventory.read` + `capability.search`, `provider.author`, and `capability.document.install` (guarded by the proposed `capability-authoring` kind). The do-not-rebuild list is explicit: family authoring procedures, `declare_capability_document`, the declared-change executor and kinds, the provider flywheel, the live intent lane, declared readers, inspection SQL, placements A/B, concurrent dispatch, candidate schemas, telemetry authority, and the scaffold derivation.

**Write path.** Tool calls use `governed-tool-call.v1` and results `governed-tool-result.v1`, projecting existing evidence fields. A tool is a declared capability; the registry is a receipt-only `TOOL` kind plus a `list-tools` declared read, never model-authored. Write classes: read/derive (no writes), propose (`capability-candidate` filing, live), install (`provider add` / `install_provider_binding_change`, live, HELD installs nothing), content (proposed kinds reusing the existing authoring procedures), evaluate/decide (alignment receipts). Authority separation is structural: closed envelopes, ADMITTED-before-write, exactly-one kind and grant, guard restore, and model output is data only.

**SQL + JSON.** The per-tool JSON defines `{toolId, altitude, purpose, classification, callableToday, implementation, input, output, admission, writeClass}` for all 31 tools. The SQL maps each tool to a writer: **15 existing procedures**, 1 declared-read SELECT, 2 derived DML, 1 proposed wrapper; 3 tools already ride admitted kinds, 14 need proposed kinds, 12 are read-only, 2 have no kind yet (`overlay.bind`, `proof.obligation.author`). Reads were validated live in rollback batches, including `admit-tool-call` returning `ADMITTED []` / `HELD TOOL_INPUT_CONTRACT_MISMATCH` and a call→result digest-match chain.

## Bottom line

The factory already owns most of the machines. The work is: publish the tool catalog and envelopes (contracts only), build the first five tools on existing primitives, and declare the missing content kinds as each altitude is reached. Nothing here requires starting over.
