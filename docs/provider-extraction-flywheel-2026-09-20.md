# Provider extraction flywheel: research and plan

**Status:** Research and plan — for team review
**Date:** 2026-09-20
**Baseline:** `0bdcbd776437c3baf995d157ea38d45a46890cc1`
**Question:** What would it take to extract a RapidAPI provider from the web, and create or update a
SideFX provider from the extracted endpoint shapes, using an LLM provider already in the estate?
**Method:** Direct reading of the `provider add` lifecycle, the estate's author-stage validator, the
governed HTTP effect port, and the generic LLM connector seam, plus live fetches of the RapidAPI and
CNCF pages named as targets. Claims are marked **[verified]** where reproduced at this baseline.

## Finding in one page

**The destination already exists, and it is stronger than expected.** `provider add` is a six-stage
declared lifecycle — author, prepare, dry-run, preflight, install, verify — that takes a
`provider-binding-change.v1` JSON document and installs a provider binding end to end
([provider-add.mjs:23-52](../languages/typescript/src/kernel/install/provider-add.mjs#L23-L52)).
**[verified]**

**The estate already grades the work.** The author stage does not accept a binding on faith. It
resolves the declared outcome contract, walks its required payload fields, and checks every mapped
native path against a real `observedSample`, refusing with named findings:
`CANONICAL_MAPPING_ABSENT`, `NATIVE_PATH_NOT_OBSERVED`, `NATIVE_TYPE_MISMATCH`,
`SECRET_MATERIAL_REJECTED`, `OUTCOME_CONTRACT_SCHEMA_UNRESOLVED`. **[verified]**

That is the whole safety argument for putting an LLM in this loop. **The model proposes; the estate
disposes.** A hallucinated field mapping is not a production defect here — it is a `HELD` result with
a finding naming the field. This flywheel is unusually well suited to automation precisely because
the verification oracle was built before the generator.

**The blocker is not inference. It is acquisition — and it is worse than assumed.** Both RapidAPI
surfaces named in the request are JavaScript shells with no endpoint content in the HTML. Fetching
the playground URL returns a document whose entire content is the title *"Stock Pulse"*; the API
overview page is the same. **[verified, live fetch]** There is nothing for an LLM to extract.

So the plan below inverts the naive design. Do not scrape the page. Make the **code snippet plus one
live response** the input, and let the existing lifecycle prove it.

## What the flywheel actually is

```text
  RapidAPI code snippet ──┐
  (host, path, params,    │
   headers — the panel    ├──► LLM proposal ──► provider-binding-change.v1
   RapidAPI already       │    (Gemini, in the      { providerId, bindingId,
   renders for you)       │     estate today)         endpoint{host,method,pathPrefix},
                          │                           credential{ruleId,referenceName},
  declared outcome ───────┘                           effectScope, outcomeContractId,
  contract (canonical                                 mapping{}, preflight{input,expected} }
  payload fields)                                              │
                                                               ▼
                                            ┌──────────────────────────────────┐
                                            │  provider add — six stages       │
                                            ├──────────────────────────────────┤
     author   ─► validates mapping vs contract + sample; mints endpointAuthorityDigest
     prepare  ─► pins installer authority; binds change as JSON parameter
     dry-run  ─► appends the route UNCOMMITTED (ROLLBACK)
     preflight─► invokes the capability live through the uncommitted route  ◄── real response
     install  ─► same change commits, guards restored
     verify   ─► installed capability invoked live; provider testimony reported
                                            └──────────────────────────────────┘
                                                               │
                                                               ▼
                                          PROVIDER_CHANGE_AUTHORED  or  HELD + findings
```

### The chicken-and-egg is already solved

Outbound HTTP is not open. `observeGovernedHttpExchange` admits a call only when the payload's
`endpointAuthorityDigest` matches a declared endpoint authority whose `urlPrefixes` and `methods`
cover the request
([governed-http-exchange-provider.mjs:73-77](../languages/typescript/runtimes/node/governed-http-exchange-provider.mjs#L73-L77)).
**[verified]** So you cannot call an endpoint to sample it before the binding exists.

The lifecycle resolves this without any new mechanism. The author stage mints the digest
deterministically from the endpoint record; **dry-run** appends the route uncommitted; **preflight**
invokes the capability live through that uncommitted route; only then does **install** commit. The
live response obtained at preflight is the evidence. No separate probe capability is needed, and no
ungoverned fetch is introduced.

This is the single most important finding for scoping: the expensive part of this flywheel is
already built and tested.

## What already exists

| Asset | Where | Bearing |
| --- | --- | --- |
| Six-stage provider lifecycle | `provider add`, three languages, ~1,240 lines | The installer; needs no change |
| Author-stage validator | Estate authority (SQL), `provider-binding-change.v1` | The grading oracle |
| Governed outbound HTTP | `governed-http-exchange-provider.mjs` | Credential injection, endpoint admission, evidence |
| Generic LLM connector seam | `generic-llm-connector-provider.mjs` | Gemini is reachable as a declared provider |
| Credential isolation | Injection rules; `SECRET_MATERIAL_REJECTED` in the author stage | Keys never enter the change document |
| Declared-change conveyor | `declared-change.mjs`, `run-declared-change.mjs` | Guarded install and rollback |
| Agent lane precedent | `request-capability-from-objective` | Natural language → capability, already live |

## What is missing

### Gap 1 — acquisition (the real problem)

Verified by live fetch: RapidAPI renders nothing server-side. The options, honestly ranked:

| Route | Viability | Cost |
| --- | --- | --- |
| **Paste the RapidAPI code snippet** | Works today; the panel already contains host, path, params, headers | One human action |
| RapidAPI internal SPA API | Unverified, undocumented, no stability contract | Discovery + breakage risk |
| Headless browser render | Works, but adds a native automation dependency | Heavy; ADR-0013 friction |
| OpenAPI download where offered | Best input when present; not universal | Per-API availability |

**Recommendation:** start from the snippet. It is not a compromise — it is the highest-fidelity
artifact RapidAPI exposes, it carries exactly the fields the change document needs, and it removes
the entire scraping problem. Automate acquisition later, per-source, once the loop is proven.

### Gap 2 — no contract for the change document in this repository

`provider-binding-change.v1` has no schema among the 109 kernel schemas; its shape is asserted only
by the estate's author-stage SQL. **[verified]** An LLM cannot be prompted reliably against a
contract that is not published, and the proposal cannot be validated before it reaches the estate.

**Needed:** the change document contract as a kernel schema, so the model is constrained locally
and the estate's refusal is the second gate rather than the first.

### Gap 3 — no capability wraps the proposal step

The LLM is reachable, but nothing declares "propose a provider binding from a snippet and a
contract." This should be a declared capability with a declared outcome contract, not a script.

### Gap 4 — update is unproven

The request asks to *create or update*. The lifecycle demonstrably creates. Whether re-running
against an existing `providerId` amends the binding or is refused is not established by anything read
here, and the author stage's `PROVIDER_NOT_DECLARED` check implies create and update take different
paths. **This needs a deliberate test before it is claimed.**

## The plan

### Phase 0 — publish the contract

Author `provider-binding-change.v1` as a kernel schema matching the author stage's actual
requirements: `providerId`, `bindingId`, `endpoint{host,method,pathPrefix}`,
`credential{injectionRuleId,referenceName}`, `effectScope`, `outcomeContractId`, `mapping`,
`observedSample`, `preflight{input,expected}`. Add a conformance case per author-stage finding code.

*Exit:* the generation target is a published contract, and every refusal has a named test.

### Phase 1 — one binding by hand, end to end

Take `yahoo-finance127`, write the change document manually from the snippet, and run all six stages.
Record the `HELD` findings encountered along the way.

*Exit:* a known-good document and a measured refusal surface. **This is the prompt's ground truth.**
Do not put a model in the loop before this exists.

### Phase 2 — the proposal capability

Declare a capability that takes `{snippet, outcomeContractId}` and returns a candidate change
document, resolved through the estate's existing Gemini connector. Its declared outcome contract is
the Phase 0 schema. The capability proposes only; it installs nothing.

*Exit:* natural-language-to-candidate, with no install authority.

### Phase 3 — close the loop

Chain proposal → `provider add`. On `HELD`, feed the findings back as a bounded retry — the findings
are already field-named and machine-readable, which makes this a repair loop rather than a reroll.
Cap the attempts; a persistent hold is a human's problem.

*Exit:* snippet in, installed and verified provider out, or a named refusal.

### Phase 4 — update, then scale

Establish the update path explicitly (Gap 4). Only then generalise acquisition per source.

## On the CNCF scale-out

Worth correcting before it is planned against. `landscape.yml` is a well-structured catalogue of 300+
entries — `name`, `homepage_url`, `repo_url`, `project` status, category, and an `extra` block — and
it carries **no API or endpoint information at all**; entries reference external resources by URL
only. **[verified, live fetch]**

So the landscape is a **discovery index, not a shape source**. It tells you what exists and where to
look; each project's interface still has to be acquired in its own form. The generalisation is
therefore:

```text
  catalogue (landscape.yml, RapidAPI category, …)
        │   what exists
        ▼
  per-source acquisition  ◄── the part that does not generalise
        │   host, path, params
        ▼
  proposal capability ──► provider add ──► installed binding
        └── these two DO generalise, unchanged
```

Two thirds of the pipeline generalise for free. Acquisition is per-source and always will be. That is
a good trade, but it should be planned as N small adapters, not one universal extractor.

## Why this is a good flywheel

Most LLM automation fails because nothing can check the output. Here the check predates the
generator, is deterministic, is field-level, and refuses closed. The model is confined to proposing a
document that the estate will grade against a live response before anything commits. A wrong answer
costs one `HELD` result.

That property is worth protecting. Specifically: **do not let the model author the outcome contract.**
The contract is the measuring stick; a model that writes both the mapping and the thing the mapping is
checked against grades its own work.

## Risks and open decisions

- **Credential handling.** See [Credential exposure](#credential-exposure-the-guard-misses-this-case)
  below. The existing guards do **not** cover the RapidAPI case; this is the sharpest risk in the
  design and it needs a deliberate fix, not a reliance on current behaviour.
- **Preflight cost.** Preflight makes a real call. For metered APIs this is a real charge per attempt,
  which argues for the retry cap in Phase 3.
- **Outcome contract selection.** Choosing the wrong `outcomeContractId` produces a plausible document
  that maps onto the wrong canonical shape. Recommend the contract be supplied, not inferred, in v1.
- **Update semantics.** Unestablished; see Gap 4.
- **Decision — where the proposal capability runs.** As an estate capability (consistent, governed) or
  as a resolver-0 command like `provider add` itself. Recommendation: estate capability, since it needs
  the LLM connector and no install authority.

## Credential exposure: the guard misses this case

An earlier draft of this document claimed the author stage "refuses secret material outright."
**That is wrong for the RapidAPI case specifically**, and the correction matters enough to state in
full.

### What the guard actually is

The author stage lowercases the whole change document and substring-searches for seven **quoted key
names** (`.tmp/provider-admission-source.sql:12-15`, built into the estate authority):

```sql
DECLARE @lower nvarchar(max)=LOWER(@change);
IF CHARINDEX(N'"password"',@lower)>0 OR CHARINDEX(N'"secret"',@lower)>0 OR CHARINDEX(N'"apikey"',@lower)>0
 OR CHARINDEX(N'"api_key"',@lower)>0 OR CHARINDEX(N'"token"',@lower)>0
 OR CHARINDEX(N'"credentialvalue"',@lower)>0 OR CHARINDEX(N'"privatekey"',@lower)>0
   INSERT @findings(code,field,message) VALUES(N'SECRET_MATERIAL_REJECTED', ...)
```

It matches on the **name of the field**, never on the shape of the value. Reproducing that predicate
exactly against RapidAPI-shaped documents: **[verified]**

| Change document fragment | Author stage |
| --- | --- |
| `{"headers":{"X-RapidAPI-Key":"…"}}` — verbatim from the snippet | **passes, no finding** |
| `{"headers":{"x-rapidapi-key":"…"}}` | **passes, no finding** |
| `{"preflight":{"input":{"X-RapidAPI-Key":"…"}}}` | **passes, no finding** |
| `{"observedSample":{"request":{"x-rapidapi-key":"…"}}}` | **passes, no finding** |
| `{"apiKey":"…"}` | rejected — `"apikey"` |
| `{"token":"…"}` | rejected — `"token"` |
| `{"credential":{"referenceName":"RAPID_API_KEY"}}` — correct form | passes (correctly) |

`"apikey"` requires an opening quote immediately before `apikey`. In `x-rapidapi-key` the preceding
characters are `rapid`, and the name is hyphenated — so neither `"apikey"` nor `"api_key"` matches.
**The one header RapidAPI actually hands you is the one spelling the denylist does not cover.**

### The port has the same blind spot

`governed-http-exchange-provider.mjs:84` denies credential-bearing headers by name:

```js
const credentialHeaderNames = new Set(["authorization", "proxy-authorization", "x-api-key", "x-goog-api-key"]);
```

`x-rapidapi-key` is not in that set either. What still stands at the port is the **allowlist** on
line 83 — `safeHeaders` must appear in the endpoint authority's `allowedRequestHeaders`. That is real
protection, but note who writes that list: the change document, which in this flywheel is authored by
the model from a snippet that displays `X-RapidAPI-Key` as a required header. A faithful
transcription declares it allowed, and then both name-based guards are silent.

### Where a plaintext key would actually come to rest

Four places, in order of severity:

1. **The LLM prompt.** If the raw snippet is pasted into the proposal capability, the key leaves the
   estate entirely and reaches an external model provider. Nothing in the kernel can retract that.
   **This is the exposure that matters most, and it happens before any kernel guard runs.**
2. **The change document**, carried through author → prepare → dry-run → install and bound as a JSON
   parameter to the declared change — persisted in estate change history.
3. **The workspace file.** `provider-add.mjs:237-239` writes the full change request to
   `%TEMP%/sfx/provider-add/<uuid>/provider-add-<providerId>.change.json` in plaintext, and there is
   **no `rmSync` anywhere in that file** — it persists after the run. **[verified]**
4. **`preflight.input` / `observedSample`**, which are sub-objects of the same document.

Not at risk: the evidence record. `httpExchangeEvidence` retains hashes, status, timing and lineage
only — it never captures `safeHeaders`. **[verified]**

### Where the key is supposed to live

`governed-http-exchange-provider.mjs:116` is the **only** line in the exchange that touches a real
secret:

```js
headers: { ...safeHeaders, [rule.headerName.toLowerCase()]: `${rule.valuePrefix ?? ""}${binding.credential}` }
```

`binding.credential` comes from a single-use opaque binding that is deleted on consumption and
validated against invocation identity, endpoint digest, injection rule and header name
(`consumeCredentialBinding`, lines 46-59). The change document names only
`credential.injectionRuleId` and `credential.referenceName`. **The design is correct; the guards
protecting it are name-based and incomplete.**

### What to do

- **Strip at acquisition, before the model.** Redact the header value the moment the snippet is
  taken, and carry the header *name* only. This is the one control that closes exposure 1.
- **Widen both denylists** to cover `x-rapidapi-key`, and prefer a value-shaped check (a header value
  that is a long opaque token) over a name denylist that must enumerate every vendor's spelling.
- **Refuse any `allowedRequestHeaders` entry ending in `-key`, `-token`, or `-secret`** at the author
  stage. The allowlist is the load-bearing control once names fail; it should not be authorable into
  a credential channel.
- **Clean the workspace,** or write it under a mode-restricted directory.
- **Treat this as a precondition of Phase 2, not a follow-up.** Phase 1 is done by hand and is safe;
  the moment a model is in the loop, exposure 1 is live.

## Relationship to governing law

Under [ADR-0013](decisions/0013-hand-authored-surface-is-language-resolvers-only.md) the proposal step
is declared authority resolved through the existing connector seam, not new hand-authored executable
code. Under [ADR-0015](decisions/0015-remove-the-hand-authored-tooling-surface.md) this creates no
tooling tree: the installer already exists as resolver-0, and the generator is a declared capability.
