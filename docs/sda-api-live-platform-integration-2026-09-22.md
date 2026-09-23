# SDA API and live platform integration — plan (2026-09-22)

Audience: engineering team. Purpose: decide and document, without ambiguity, how consumers (first: sfx-platform) reach the circuit, what the SDA API is, and what it must never carry.

## 1. Principles (non-negotiable)

1. **One dependency.** sfx-platform depends only on scenario-driven-architecture. No `sidefx-cli`, no `SIDEFX_PROJECT_DIR`, no sfx-embody imports, no legacy shims.
2. **New interface, not a revival.** The SDA API is designed fresh under current API standards. Prior artifacts (the orphaned `interfaces/sda-api/execution-api.authority.json` declaration, leftover sda-bootstrap test imports) are non-authoritative reference only; nothing is resurrected as-is.
3. **Lean scenario-output endpoints.** Endpoints that serve the scenario output shape carry only what the consumer needs for the UX. Evidence, receipts, raw captures, and other heavy payloads are never inline — they are referenced and routed to an evidence storage provider.
4. **No demo bleed.** The dispatch-pair observer is a semantic reference (sequence, run scoping, event kinds), never code to copy, move, or duplicate. Demo UX (glyphs, terminal rendering) does not enter sfx-platform; the platform has its own rich circuit visualization.
5. **Language-neutral interface.** One declared interface authority; every SDA language host eventually implements it and passes the same conformance vectors.

## 2. Terminology

| Term | Meaning |
|---|---|
| Run | One admitted execution of a scenario/capability with identity, state, and an ordered event stream. |
| Scenario output | The declared result document a consumer renders (finances, authored candidates, etc.). |
| Observation lane | Per-run ordered events (testimony: cell/edge execution, provider exchange/model response shapes, failures). |
| Evidence / receipts | Detailed proof artifacts (exchange shapes, digests, authority reads). Heavy; not for UX payloads. |
| Evidence reference | `{ref, digest, mediaType, size, producer}` — a durable pointer, resolvable through the evidence storage provider. |

## 3. API shape

Transport: HTTP/JSON; live events via cursor-poll baseline and SSE as the streaming variant (same event contract for both).

Resources (v1):
- `POST /v1/runs` — admit a run (`object, operation, subject, namespace?, input`); idempotency key supported; returns run id + state.
- `GET /v1/runs/{id}` — run state (admitted, executing, terminal, failed), timestamps, capability identity echo.
- `GET /v1/runs/{id}/output` — lean scenario-output document only. Hard byte cap; no evidence members.
- `GET /v1/runs/{id}/events?after=<cursor>[&kinds=...]` — observation lane page: monotonic per-run sequence, gap detection, bounded event payloads.
- `GET /v1/runs/{id}/events/stream` — SSE variant; `Last-Event-ID` carries the cursor; same records as the paged endpoint.
- `GET /v1/runs/{id}/evidence` — list of evidence references only (never contents).
- `GET /v1/evidence/{ref}` — resolves through the evidence storage provider (redirect or pointer), never served inline by the run API.

Standards (kept proportional): versioned paths; stable error codes; declared bearer/scopes auth; request size caps; cursor semantics. The interface is declared once as authority — cheap, one small row set — and the host is an execution detail, not the source of truth.

### 3.1 V1 happy path — process supervisor + in-memory event buffer

The first iteration is deliberately the cheapest thing that proves the circuit live:

- **Run = one child process.** `POST /v1/runs` spawns the existing CLI (`sfx capability observe <id> --input ... --trace`, or invoke). stdout is the scenario output; stderr carries `SFX_OBSERVATION` lines. Run start = spawn; terminal = exit; sequence is the child's own event order.
- **Host owns no DB, no vault, no pins.** Session/credential/pin discipline stays where it already is: in the CLI child. The API never opens a database handle.
- **No run correlation.** The host observes its child directly; launcher POSTs and cross-process correlation leave the path until ever needed.
- **Storage:** in-memory per-run buffer. Persistence is a fast follow, not a v1 requirement.
- **Lean by construction:** stdout is already scenario-output-only; events are bounded; evidence is references. One assertion test, not an enforcement framework.
- **Auth:** one bearer middleware reusing the platform's existing token pattern.
- **Happy path (what v1 must prove):** a live invocation of a declared capability from the database, watched as a live circuit trace in sfx-platform. The client sees the real run — nodes activate as observed events arrive, and the lean scenario output lands at completion. SSE, persistence, evidence provider, and multi-language hosts follow once this is proven; the platform trace is v1, not a follow-on.

Payload doctrine (enforced by contract tests):
- Scenario-output endpoints MUST NOT contain evidence, receipts, or raw captures.
- Event payloads are bounded; oversized detail is replaced by an evidence reference.
- Any heavy datum has exactly one home: the evidence storage provider, addressed by reference.

### 3.2 Demo flow (client-facing happy path, exact)

The v1 demo the client watches, on the deployed Azure staging site:

1. **Navigate** to `https://sidefx-staging-fyfhb9gubneqbpaz.eastus2-01.azurewebsites.net/capabilities` (capability index).
2. **Select** a capability, e.g. `/capabilities/estate/resolve-equity-market-price-evidence`.
3. **Enter input — data-driven by the estate.** The form is generated from the capability's declared input contract (already rows in the database), not hard-coded in the UI: for equity price the user is prompted for the stock symbol; every capability prompts its own declared fields. The submitted document is a declared input contract instance.
4. **Click Observe** and watch the execution flow through the circuit live: node live-state transitions driven by real observation events from the SDA API, then the lean scenario output.

The navigation flow and the estate-driven input form are v1 requirements, not later polish.

## 4. Evidence storage provider

Separate concern from the run API. SDA emits references at production time; the provider stores and serves them. Interface: put (internal), get by ref, digest verification, retention policy. The run API's job ends at handing out verifiable references. Selection/implementation of the provider is an explicit open decision below — not assumed in this plan.

## 5. Current state → target state

| Concern | Today | Target |
|---|---|---|
| Kernel events | Emitters and sink exist (stderr `SFX_OBSERVATION`, launcher POST to configured observability URL) | Unchanged as producers; consumed by the SDA API service |
| Run/event transport | Demo observer only (ring, `?since`, `?run`) — reference semantics | SDA API implements paged + SSE per §3; demo untouched |
| Run identity | Launcher-emitted boundaries; cross-process correlation assumed | V1: run = child process; boundaries from process lifecycle; correlation removed from the path |
| Evidence | Inline in invocation envelopes | References only in API; blobs via evidence storage provider |
| Platform data | capability-api → sidefx-cli (broken junction) → sfx-embody; static publication for estate | capability-api replaced by SDA API; estate publication unchanged |
| Platform deps | `sidefx-cli`, `SIDEFX_PROJECT_DIR`, sfx-embody imports in scripts (`publish-lab.ts`, `start-lab.mjs`) | Only scenario-driven-architecture; broken junction deleted |

Note: `sda-bootstrap` and `sidefx-provisioning` are not imported by sfx-platform today; the requirement is that they never are. The leftover sda-bootstrap test that imports the deleted execution-api host is out of platform scope but should be removed when the new interface lands.

## 6. Platform integration

V1 includes the minimum platform work needed for the client demo (items 1–2); tiers and the rest follow.

1. **Plumbing swap (v1).** Point the platform at the SDA API endpoint for run admission and events; remove capability-api/sidefx-cli wiring from the run path; delete the broken `sidefx-cli` junction.
2. **React live-run hook (v1, minimal).** Admit a run, advance a cursor, handle terminal, and map events onto `CircuitViewer` nodes via explicit live-state classes — only what the demo trace needs; no timeline framework, no replay UI.
3. **Tiers.** T1: cursor polling (no new transport). T2: EventSource once SSE passes. Same UI behavior.
4. **Acceptance (the client demo).** On the deployed Azure staging site: the capability index lists declared capabilities; the capability page renders an input form driven by the estate's declared input contract (e.g., stock symbol for equity price); Observe admits a live run; the circuit trace animates from real observations; the lean scenario output appears at completion; no legacy import remains in the path.

## 7. Multi-language plan

Interface authority is language-neutral (declared once). Each language host implements the same endpoints and passes shared conformance vectors: cursor monotonicity, gap detection, terminal states, lean-payload enforcement, error codes, idempotency. Order of implementation is a scheduling decision, not an interface decision.

## 8. Decisions

Locked (2026-09-22):
1. **Evidence storage provider: stubbed.** v1 emits references only; the resolver returns `EVIDENCE_PROVIDER_NOT_CONFIGURED` until a provider is named and implemented.
2. **Auth: reuse.** The platform's existing bearer + scopes pattern is the v1 model, declared as authority (not improvised in the host).
3. **Hosting: Azure.** Packaging, deployment, and the conformance harness target Azure.
4. **V1 host scope:** process supervisor + in-memory event buffer; run = child process; no DB/vault/pins in the host; no run correlation. Declaration is one small interface authority (host needs no boot data-access reads).
5. **V1 happy path:** a live invocation of a declared capability from the database, watched as a live circuit trace in sfx-platform by the client. The minimal platform hook (plumbing swap + live-run hook, §6) is in v1.

Still open:
6. Streaming default for the platform: T1 polling first vs SSE first (plan currently assumes polling first).
7. Generated interface artifact: OpenAPI from declared authority vs declared rows only.

## 9. Non-goals

No demo code or UX migration; no legacy compatibility layer; no inline evidence "for convenience"; no API behavior defined outside the declared interface.
