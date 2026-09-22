# Provider-bridge disposition runway: vault-harden vs delete

**Date:** 2026-09-22. **Companion:** `analysis.md` (§4 decision matrix), `inspection.sql` (read-only probes).
**Scope:** the two actionable rulings. Keep-as-bridge (status quo, env secrets, self-asserted admission) has no runway because it is not ruleable — see `analysis.md` §4 option A and the vault verdict §1.5. This file gives the exact runway for (A) vault-harden with dated shrink plan and (B) delete.

**Classification legend** (per `SDA:docs/compact-altitude-request-plan-2026-09-22.md:27`): **EXISTING PROCEDURE** = an estate procedure / CLI lifecycle that exists and is admitted today; **DERIVED DML** = SQL/JSON derived from a cited committed pattern; **PROPOSED** = a new declaration, code change, or operation with no admitted precedent. Bridge-repo code edits and host operations are marked **PROPOSED (bridge)** since no estate procedure governs them. Every step carries its class.

**Preconditions for either runway** (do first, both rulings): run `inspection.sql` p0–p11 read-only and record the result; expected today is all bridge counts zero with the two positive controls returning rows (`analysis.md` §3.1). If any bridge count is nonzero, stop and attach the rows to the ruling record before proceeding. [Class: DERIVED DML — SELECT probes derived from `E:sql/migrations/declare-provider-command-reads.sql:67-184` read patterns and `SDA:docs/authoring-altitude-model-stubs-2026-09-21/inspection.sql:1-51`.]

---

## Part A — Vault-harden path (bridge lives, under law, shrink-only)

Goal state: the eleven HTTPS services run with **no secrets in env**, the Gemini call resolves through the vault reference flow (or is removed stub-only), every binding is an estate-declared `provider-binding-change.v1` row set, and each altitude retires on its dated trigger until the repo is empty.

### A1. Remove secrets from the bridge process [PROPOSED (bridge)]

A1.1 — Gemini key: delete the env read. In `P:server.mjs:259` remove `process.env.GEMINI_API_KEY || process.env.LOC_GEMINI_API_KEY` and replace with a vault-reference resolution. Two admitted shapes (pick one at ruling):
- (i) **Stub-only (recommended for the bridge):** delete the key variable, `callGemini`, and the `modelCall` augmentation (`P:server.mjs:12-16` consts, `:102-169` prompt+fetch, `:184-195` attach, `:222` diagnostic, `:248-249,:270-271` health booleans become constant `providerExecution: "stub"`, `modelCallConfigured: false`). `P:README.md:176-182` response contract keeps `providerExecution: "stub"`; `P:README.md:183-198` honest-status section is rewritten to "no model path; stub only". No secret exists to protect. [PROPOSED (bridge)]
- (ii) **Vault-backed model path:** the server reads only a reference name from a checked-in non-secret config (e.g. `bridge.vault.json`: `{"credentialReference":"BRIDGE_GEMINI_API_KEY","injectionRuleId":"<admitted rule>","endpointAuthorityDigest":"<google digest>"}`), resolves it through the OS vault realization at startup (same realization family as `P:bindings/evidence/provider-add-runtime.json:1-9`, `windows-credential-store-provider`), holds the plaintext only for the single header injection, zeroes it after, and exposes only `modelCallConfigured: true/false` as today (`P:server.mjs:270-271`). Env names `GEMINI_API_KEY`/`LOC_GEMINI_API_KEY` must be absent from the bridge process environment at acceptance (mirror `E:docs/architecture-achieved.md:143-151`). [PROPOSED (bridge)]

A1.2 — PFX password: delete the hardcoded default `P:server.mjs:10` (`'sfx-providers'`) and the `?? DEFAULT` fallback (`P:server.mjs:381`); require the password from the vault entry (same store as A1.1) with fail-closed startup (`VAULT_SEALED`-equivalent refusal, no fallback) when unavailable. Mirror in `P:setup-cert.ps1:7` (no default; password from vault or interactive prompt only, never a literal). Rotate the localhost cert after the change and re-run trust (`P:setup-cert.ps1:1-91`). [PROPOSED (bridge)]

A1.3 — Providers: no secret handling is added to any `P:providers/altitude-NN.mjs`; deterministic candidate construction is unchanged (it never touches the key — the key lives only in `P:server.mjs:123-195,259`). If (i) stub-only is chosen, `modelPrompt` exports may remain as documentation of the successor's generation intent or be deleted with the file at retirement; they must not be wired to any fetch. [PROPOSED (bridge) — deletion-or-retain at file retirement, no new code.]

A1.4 — Tests: extend `P:tests/altitude-request.test.mjs` with (a) a no-env-read test (start handler with `GEMINI_API_KEY`/`LOC_GEMINI_API_KEY`/`PROVIDER_CERT_PASSWORD` set and assert they are ignored/absent from behavior), (b) a non-disclosure test (assert `JSON.stringify` of every response + health body contains neither the sentinel nor the `x-goog-api-key` value). Keep zero npm deps (`P:package.json:1-15`). [PROPOSED (bridge)]

A1.5 — Docs: rewrite `P:README.md:183-198` to the hardened status (vault reference names + `modelCallConfigured` boolean only, or stub-only); record the vault locator (same `%LOCALAPPDATA%\sfx\vault` as `E:sql/migrations/switch-credential-authorities-to-vault.sql:53`) and the rotation procedure. No secret values in docs. [PROPOSED (bridge)]

Acceptance for A1: bridge process env contains none of `GEMINI_API_KEY`, `LOC_GEMINI_API_KEY`, `PROVIDER_CERT_PASSWORD` (audit mirroring `E:docs/architecture-achieved.md:143-151`); `GET /health` + all 11 `/health` return `modelCallConfigured` boolean only; full `npm test` green; a sentinel sweep of responses/logs/health shows the sentinel absent (mirror `E:docs/vault-manager-capabilities.md:463-477`). Evidence stays in `%TEMP%`; the ruling record carries digests only.

### A2. Vault entries for the bridge references [EXISTING PROCEDURE]

Store each bridge credential reference the hardened server needs. If stub-only (A1-i), the only entry is the PFX password; if vault-backed model path (A1-ii), also the Gemini key under a bridge-specific reference (do NOT reuse `LOC_GEMINI_API_KEY` — the bridge is a distinct requesting capability with its own endpoint digest).

- Via the admitted `store-credential` capability (`E:docs/vault-manager-capabilities.md:420-428`, V2 installed): `sfx capability invoke store-credential --input - --json` with the reference name on stdin (never argv). [EXISTING PROCEDURE]
- Verify with `resolve-credential` returning the application outcome only (`CREDENTIAL_BOUND`, no plaintext member) (`E:docs/vault-manager-capabilities.md:426-428`). [EXISTING PROCEDURE]
- Reference names (PROPOSED values, vault-backed shape): `BRIDGE_GEMINI_API_KEY` (model path only), `BRIDGE_LOCALHOST_PFX_PASSWORD` (always). The stub reference `ALTITUDE_LOCAL_NO_CREDENTIAL` from `P:bindings/altitude-01.binding.json:33-39` is NOT stored as-is: either each bridge route gets a real vault entry under its own reference, or the coordinator lands the admitted no-credential exchange change (B2, step A5). [Decision: PROPOSED.]

### A3. Declare the eleven providers [EXISTING PROCEDURE]

One migration, coordinator-serialized, via the estate lifecycle (dry-run → from-transaction preflight → commit → verify → one commit). Procedure `model.add_provider` exists (`E:sql/schema/authoring-procedures.sql:812-859`); names/operations below are taken from each binding's `provider` member (pattern: `P:bindings/altitude-01.binding.json:4-11`; full per-altitude operations in `P:bindings/README.md:13-28` + each `altitude-NN.binding.json`).

```sql
-- A3: declare the eleven bridge providers. EXISTING PROCEDURE (model.add_provider).
-- Lifecycle: dry-run with ROLLBACK, preflight, then COMMIT copy, then verify.
SET NOCOUNT ON;
SET XACT_ABORT ON;
BEGIN TRANSACTION;
DECLARE @lock int;
EXEC @lock = sys.sp_getapplock @Resource = N'sidefx:model-write', @LockMode = N'Exclusive',
  @LockOwner = N'Transaction', @LockTimeout = 300000;
IF @lock < 0 THROW 51000, N'BRIDGE_PROVIDERS_LOCK_FAILED', 1;

EXEC model.add_provider @provider_id = N'sfx-authoring-altitude-01',
  @name = N'Authoring altitude 01 provider (feature parse)',
  @operations_json = N'["feature.resolve","intent.parse","feature.pin"]';
EXEC model.add_provider @provider_id = N'sfx-authoring-altitude-02',
  @name = N'Authoring altitude 02 provider (capability meaning)',
  @operations_json = N'["meaning.author"]';
EXEC model.add_provider @provider_id = N'sfx-authoring-altitude-03',
  @name = N'Authoring altitude 03 provider (scenario io)',
  @operations_json = N'["scenario.author"]';
EXEC model.add_provider @provider_id = N'sfx-authoring-altitude-04',
  @name = N'Authoring altitude 04 provider (contracts schemas)',
  @operations_json = N'["contract.author","contract.validate"]';
EXEC model.add_provider @provider_id = N'sfx-authoring-altitude-05',
  @name = N'Authoring altitude 05 provider (semantic authority envelope)',
  @operations_json = N'["semantics.author"]';
EXEC model.add_provider @provider_id = N'sfx-authoring-altitude-06',
  @name = N'Authoring altitude 06 provider (transformation ast)',
  @operations_json = N'["ast.author","ast.normalize","ast.repair"]';
EXEC model.add_provider @provider_id = N'sfx-authoring-altitude-07',
  @name = N'Authoring altitude 07 provider (execution authorities ports)',
  @operations_json = N'["authority.author","port.bind"]';
EXEC model.add_provider @provider_id = N'sfx-authoring-altitude-08',
  @name = N'Authoring altitude 08 provider (providers bindings overlays)',
  @operations_json = N'["provider.author","provider.read","overlay.bind"]';
EXEC model.add_provider @provider_id = N'sfx-authoring-altitude-09',
  @name = N'Authoring altitude 09 provider (interface cli display)',
  @operations_json = N'["interface.author"]';
EXEC model.add_provider @provider_id = N'sfx-authoring-altitude-10',
  @name = N'Authoring altitude 10 provider (fixtures proof)',
  @operations_json = N'["fixture.author","proof.obligation.author"]';
EXEC model.add_provider @provider_id = N'sfx-authoring-altitude-11',
  @name = N'Authoring altitude 11 provider (alignment evaluation)',
  @operations_json = N'["alignment.evaluate","candidate.decide","alignment.broadcast"]';

-- Proof: eleven rows.
SELECT N'a3_providers' AS result_set, p.provider_id, pd.name
FROM model.provider p
JOIN model.provider_definition pd ON pd.provider_definition_pk = (
  SELECT MAX(pd2.provider_definition_pk) FROM model.provider_definition pd2 WHERE pd2.provider_pk = p.provider_pk)
WHERE p.provider_id LIKE N'sfx-authoring-altitude-%'
ORDER BY p.provider_id;
IF (SELECT COUNT(*) FROM model.provider WHERE provider_id LIKE N'sfx-authoring-altitude-%') <> 11
  THROW 51000, N'BRIDGE_PROVIDERS_COUNT_WRONG', 1;
ROLLBACK TRANSACTION;
-- Install: flip to COMMIT TRANSACTION and re-run per lifecycle, then verify with
-- sfx capability invoke read-projected-bodies / list-providers reads.
```

Clears **B1** (author read `PROVIDER_NOT_DECLARED`, `E:sql/migrations/fix-provider-mapping-array-path-read.sql:39-41`).

### A4. Binding documents (vault-backed, compact preflight) [DERIVED DML + EXISTING PROCEDURE]

Author eleven `provider-binding-change.v1` documents derived from `P:bindings/altitude-NN.binding.json` with two mandatory updates: (1) `credential` names a real vault entry (A2) with an admitted injection rule/header — the stub `ALTITUDE_LOCAL_NO_CREDENTIAL` / `altitude-local-no-credential.v1` / `x-altitude-local-credential` (`P:bindings/altitude-01.binding.json:33-39`) is replaced; (2) `preflight.input` uses the compact shape from the estate contract (`altitude`, `toolId`, `objective`, `inputContractId`, `contextRefs`, `contextSlices`, `E:sql/migrations/declare-altitude-model-request-contracts.sql:84-89`), not the legacy `{contractId, payload}` (`P:bindings/altitude-01.binding.json:72-80`). Full example for altitude 01 (altitudes 02–11 identical in shape with their ids/tools/contracts from `P:bindings/README.md:13-28`):

```jsonc
// provider-binding-change.v1 — altitude 01, vault-hardened specimen. DERIVED DML.
// Derive 02..11 by substituting providerId/bindingId/routeId/endpoint path/
// outcomeContractId/toolId/objective/inputContractId per the §1 table in
// P:bindings/README.md:13-28 and each altitude's toolInputContract in
// P:providers/altitude-NN.mjs (inputShape.toolInputContract).
{
  "contractId": "provider-binding-change.v1",
  "providerId": "sfx-authoring-altitude-01",
  "provider": {
    "name": "Authoring altitude 01 provider (feature parse)",
    "operations": ["feature.resolve", "intent.parse", "feature.pin"]
  },
  "capabilityId": "authoring-altitude-model-stubs",
  "outcomeContractId": "altitude-1-feature-parse-output.v1",
  "bindingId": "sfx-providers-altitude-01",
  "route": { "routeId": "sfx-providers-altitude-01", "resolvedDisposition": "AUTHORED" },
  "endpoint": {
    "host": "localhost:8790",
    "method": "POST",
    "pathPrefix": "/altitude-01/feature.resolve",
    "requestTemplate": "https://localhost:8790/altitude-01/feature.resolve",
    "safeHeaders": { "content-type": "application/json" },
    "allowedResponseHeaders": ["content-type"],
    "timeoutMilliseconds": 60000,
    "maxResponseBytes": 524288
  },
  "credential": {
    "referenceName": "BRIDGE_ALTITUDE_01_CREDENTIAL",
    "injectionRuleId": "<admitted rule id — replaces altitude-local-no-credential.v1>",
    "headerName": "x-bridge-altitude-credential",
    "source": "vault",
    "storeLocator": "%LOCALAPPDATA%\\sfx\\vault"
  },
  "effectScope": "ONE_BOUNDED_HTTPS_EXCHANGE_NO_REDIRECT_NO_RETRY",
  "nativeShape": "candidate",
  "mapping": {
    "contractId": "candidate.contractId",
    "altitude": "candidate.altitude",
    "altitudeId": "candidate.altitudeId",
    "altitudeName": "candidate.altitudeName",
    "stub": "candidate.stub",
    "shapeSource": "candidate.shapeSource",
    "canned": "candidate.canned"
  },
  "observedSample": {
    // Fresh live capture at install time, clipped exactly as
    // P:bindings/README.md:201-208 prescribes; raw capture stays in %TEMP%.
  },
  "preflight": {
    "input": {
      "altitude": 1,
      "toolId": "feature.resolve",
      "objective": "<declared objective for the install preflight>",
      "inputContractId": "capability-feature-authoring-request.v1",
      "contextRefs": [],
      "contextSlices": []
    },
    "expected": { "disposition": "AUTHORED" }
  }
}
```

Notes: `capabilityId` stays `authoring-altitude-model-stubs` (only selected owner circuit, `P:bindings/README.md:31-32`); `nativeShape: "candidate"` and the `candidate.*` mapping are unchanged (`P:bindings/README.md:37-38`); the canonical endpoint record hashed for the digest is `{host, method, pathPrefix, providerId, bindingId, credentialInjectionRuleId, effectScope}` (`P:bindings/README.md:195-199`; installer recomputes identically at `E:sql/migrations/declare-provider-binding-change-install.sql:81-89`), so changing the rule id re-mints all eleven digests — record the new digests at author time. Author each with the declared read `author-provider-configuration-change` [EXISTING PROCEDURE] and `sfx provider add --dry-run` [EXISTING PROCEDURE]; expected once B1–B6 clear: author `PROVIDER_CHANGE_AUTHORED` → prepare `PREPARED` → dry-run `ROLLED_BACK` → preflight `ROLLED_BACK`/`AUTHORED` → install `COMMITTED`.

### A5. Clear B2–B6 (per-blocker runway)

- **B2 credential mode.** Either (i) store eleven (or one shared, if the coordinator admits sharing) vault references + admitted injection rules/headers and use them in A4 [EXISTING PROCEDURE for store; PROPOSED for any new rule id], or (ii) land the admitted no-credential exchange change [PROPOSED — SDA change request, kernel + estate admission]. Until one lands, the kernel refuses `rejected-credential` (`SDA:languages/csharp/src/ScenarioKernel.Adapters/Graph/GovernedEffectPorts.cs:378-380`). The stub rule in the current docs is never installed.
- **B3 endpoint trust.** Keep HTTPS (installer hardcodes `https://`, `E:sql/migrations/declare-provider-binding-change-install.sql:293`; C# admits https only, `SDA:languages/csharp/src/ScenarioKernel.Adapters/Graph/GovernedEffectPorts.cs:333-334`). Trust the rotated localhost cert (A1.2) on the kernel host [PROPOSED (bridge/host operation)]; verify with an estate-side exchange to `https://localhost:8790/altitude-01/health` carried as `provider-exchange-shape.v1` evidence. If trust is withheld, every route fails `rejected-endpoint` — that is a stop condition, not a document fix. No `allowLoopbackHttpForConformance` in production (conformance-only seam, `SDA:languages/typescript/runtimes/node/governed-http-exchange-provider.mjs:68-72`).
- **B4 installer generalization.** Either (i) declare per-altitude capabilities with `<capabilityId>-blueprint.v1` blueprints satisfying the current installer (`E:sql/migrations/declare-provider-binding-change-install.sql:385-389`, `:402-403`) [DERIVED DML — blueprint rows derived from the equity blueprint pattern; installer still re-points the equity event at `:382-383`, so this needs coordinator review], or (ii) land the generalized mechanism-B installer [PROPOSED — SDA change request per `SDA:docs/compact-altitude-request-plan-2026-09-22.md:72` out-of-scope note]. Until one lands, dry-run fails `EQUITY_BLUEPRINT_ABSENT`.
- **B5 payload wrap.** Either (i) revise the eleven altitude output contracts to the provider-route envelope (`contractId`/`disposition`/`payload.*`/`providerTestimony`, `E:sql/migrations/declare-provider-binding-change-install.sql:181-189`) [PROPOSED — contract revision, breaks the current top-level shape in `P:providers/altitude-01.mjs:24-41` and the estate's 11-outputs-unchanged gate at `E:sql/migrations/declare-altitude-model-request-contracts.sql:157-165`], or (ii) change the route-selection expression to preserve top-level members [PROPOSED — installer change]. Coordinator decision required; no document edit clears it.
- **B6 runner config.** Always pass `--config` with the absolute vault locator + realization (regenerate `P:bindings/evidence/provider-add-runtime.json:1-9` per host) [EXISTING PROCEDURE — documented invocation flag].

Install order once A1–A5 are green (coordinator-serialized, per `P:bindings/README.md:150-187`): start server → trust cert → A3 committed → A2 stored → A4 authored → per altitude `sfx provider add --input … --dry-run --config …` then without `--dry-run`, 01→11; same-route replay reports `already_installed` [EXISTING PROCEDURE].

### A6. Dated shrink schedule [PROPOSED]

Baseline 11 remains (`P:bridge.policy.json:13-19`); `providers_retired + providers_remaining = 11` at all times (`P:docs/swap-in-map.md:20-24`). Each retirement requires the successor installed AND the invocation + lane-event proof captured before the counter moves (`P:docs/swap-in-map.md:20-24`, `:228-238`); a successor admitted while the bridge is still selected is `PROVIDER_BRIDGE_SUCCESSOR_OVERDUE` (`P:bridge.policy.json:29-30`). Triggers below quote each provider's `revisitTrigger` (`P:bridge.policy.json:31-208`) and verification (`P:docs/swap-in-map.md:55-226`).

| Window (PROPOSED dates) | Altitude(s) | Deletion trigger (all must hold) | Retirement action | Proof to capture (%TEMP% → digests in record) |
|---|---|---|---|---|
| 2026-09-29 | — | A1–A5 green; 11 routes installed; `inspection.sql` p3/p4/p5 show 11 prefixes/rules/digests | Ruling checkpoint: harden complete or ruling reverts to delete | vault env audit (no key names), 11 `provider add` install receipts, `inspection.sql` full output |
| 2026-10-06 | 01, 08 (`admittedAsDeclaredData: true`, `P:bridge.policy.json:20-27`) | A1: `feature.resolve` overlay binding declared + `feature-binding-change` admitted; live lane emits 200 (`P:bridge.policy.json:45`); A8: `provider-binding-change.v1` published as kernel schema + proposal capability declared (`P:bridge.policy.json:157`) | Delete `P:providers/altitude-01.mjs`, `P:providers/altitude-08.mjs`; retire placements `authoring-altitude-model-stubs-port` / `altitude-8-...-stub-port` via `model.retire_model_placement` or mechanism retire (`P:docs/swap-in-map.md:69-71,175-177`) | text-lane invoke + `provider-exchange-shape.v1` 200 + `modelResponse` (A1, `P:docs/swap-in-map.md:72-75`); `provider add --dry-run` + install + replay `already_installed` (A8, `P:docs/swap-in-map.md:178-181`) |
| 2026-10-20 | 02, 03, 04, 06, 07 | Kind admitted + placement writer available per trigger (`P:bridge.policy.json:61,77,93,125,141`); nested `provider-exchange-shape.v1` 200 + `modelResponse` on the owning invocation (`P:docs/swap-in-map.md:91-93,106-107,119-120,148-149,161-163`) | Delete the five provider files; C-R1 fail-closed retire + C-R2 op removal + C-R3 placement delete (`P:docs/swap-in-map.md:88-90` pattern) | per-altitude invoke + lane events as listed in `P:docs/swap-in-map.md` §§2–4,6,7 |
| 2026-10-27 | 05, 09, 10 (ride parents) | Parent kinds admitted; parent `modelResponse` binds to the parent writer (`model.put_semantic_definition` / `model.configure_interface` / `model.add_example`, `P:bridge.policy.json:109,173,189`) | Delete the three files with the parent swap (`P:docs/swap-in-map.md:131-132,191,203`) | parent invocation proof + selected-definition / CLI-doc / fixture-preflight reads (`P:docs/swap-in-map.md:133-135,192-193,205-207`) |
| 2026-11-03 | 11 | Evaluator capability + `alignment-evaluation` + `candidate-decision` kinds admitted with ACCEPTED gate; broadcast emits one exchange + `modelResponse` per branch; `candidate.read` returns `convergenceDistance` (`P:bridge.policy.json:205`) | Delete `P:providers/altitude-11.mjs`; retire D stub (`P:docs/swap-in-map.md:221-222`) | broadcast prepare→verify run + per-branch lane events (`P:docs/swap-in-map.md:224-225`) |
| 2026-11-10 | — | `providers_remaining = 0`, `providers_retired = 11` | Delete `P:server.mjs`, `P:runner.mjs`, `P:src/`, `P:setup-cert.ps1`, `P:certs/`; archive repo; decommission endpoint per Part B steps B1–B2 | `inspection.sql` p3/p4/p5/p6/p10/p11 return to zero; `P:bridge.policy.json` + `P:docs/swap-in-map.md` closed with final counters |

Overdue rule: any provider whose successor is admitted while its file still exists and its placement still selected is recorded `PROVIDER_BRIDGE_SUCCESSOR_OVERDUE` and retires within 7 days (`P:bridge.policy.json:29-30`, `P:docs/swap-in-map.md:236-238`). Growth rule: any twelfth provider is refused `PROVIDER_BRIDGE_GROWTH_REFUSED` (`P:bridge.policy.json:18`, `P:docs/swap-in-map.md:24`).

Retire-writer classification: `model.retire_model_placement` is PROPOSED until declared (`P:docs/swap-in-map.md:53`, `:230-231`); the D-R1 authority re-mint and `DELETE model.estate_definition` de-select patterns are DERIVED DML (precedent `E:sql/migrations/refresh-os-credential-binding-digest.sql:69-71` cited at `P:docs/swap-in-map.md:69-71`); overlay/binding removals follow their installers' inverses where admitted or are PROPOSED where no inverse exists.

---

## Part B — Delete path (bridge removed, estate contracts retained)

Goal state: no bridge process, no bridge files outside an archive, no estate row referencing the bridge; the compact contracts and altitude outputs remain as estate law.

### B1. Stop and decommission the endpoint [PROPOSED (bridge/host operation)]

1. Stop the server (Ctrl+C per `P:README.md:142-143`; `P:server.mjs:400-402` closes on SIGINT/SIGTERM). Verify the port is closed: `Test-NetConnection -ComputerName 127.0.0.1 -Port 8790` fails (or the `PROVIDER_PORT`-overridden port, `P:server.mjs:377`). [PROPOSED (bridge)]
2. Remove the localhost PFX/PEM/CER from `P:certs/` and, if the ruling requires, remove the self-signed cert from the current-user root store (thumbprint was printed by `P:setup-cert.ps1:78-84`). Rotate any Gemini key that was ever present in the bridge env (it lived outside the vault, `analysis.md` §1.2). [PROPOSED (bridge/host operation)]
3. Record the decommission receipt (stop time, port-closed probe, cert-removal result, key-rotation ticket) in `%TEMP%`; the ruling record carries digests only.

### B2. Archive the repo [PROPOSED (bridge)]

The repo has zero commits (all files untracked, `master` without HEAD — observed via `git status` during research). Either (i) create one archive commit + tag `bridge-archive-2026-09-22` and bundle (`git bundle create <temp>/sfx-providers-archive.bundle --all`), then delete the working tree; or (ii) zip the tree to `%TEMP%`/records and delete the working tree without committing. Do NOT leave a live checkout that can be restarted by accident. `P:bridge.policy.json:20-27` successor notes and `P:docs/swap-in-map.md` retire instructions remain valid as analysis inputs for the declared-data work even after deletion. [PROPOSED (bridge)]

### B3. Estate retention: what stays [no-op + verification]

- `altitude-model-request.v1` and `altitude-model-response.v1` STAY (estate contracts declared via `model.declare_contract`, `E:sql/migrations/declare-altitude-model-request-contracts.sql:89-90`; request cap metadata at `:114-135`; the estate header explicitly says the shape matches the bridge but the rows are estate law, `:25-41`). [No estate write; retention is the absence of a drop.]
- The eleven `altitude-N-<name>-output.v1` contracts STAY (untouched gate, `E:sql/migrations/declare-altitude-model-request-contracts.sql:157-165`). [No estate write.]
- The `authoring-altitude-model-stubs` capability and its eleven stub ports STAY as the declared surface the successors replace (`E:sql/migrations/declare-authoring-altitude-model-stubs.commit.sql:1-39`; port inventory `SDA:docs/authoring-altitude-model-stubs-2026-09-21/inspection.sql:16-51`). [No estate write.]
- Verify retention with `inspection.sql` p9 (expect 13 rows). [DERIVED DML — SELECT.]

### B4. Bridge-ref removal: what goes (currently zero) [DERIVED DML verify; PROPOSED if removal needed]

Expected today: nothing to remove (static estate grep for `sfx-authoring-altitude|localhost:8790|ALTITUDE_LOCAL_NO_CREDENTIAL` returns zero migration hits; `P:bindings/README.md:224-229` records no install). Verify, in order:

```sql
-- B4 verification (READ-ONLY; full probes in inspection.sql p1-p11).
-- Expect: all bridge counts zero; vault + contract controls nonzero.
-- (Paste of inspection.sql p11 duplicated here for the checklist record.)
SET NOCOUNT ON;
DECLARE @estate bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
SELECT N'b4_bridge_disposition' AS result_set,
  (SELECT COUNT(*) FROM model.provider p
    WHERE p.provider_id LIKE N'sfx-authoring-altitude-%') AS bridge_provider_rows,
  (SELECT COUNT(*) FROM analysis.v_selected_semantic_definition d
    CROSS APPLY OPENJSON(JSON_QUERY(d.definition_json, '$.semantics.configuration.endpointAuthorities')) ea
    CROSS APPLY OPENJSON(JSON_QUERY(ea.value, '$.urlPrefixes')) u
    WHERE d.estate_model_pk = @estate AND d.object_kind = N'PORT'
      AND (u.value LIKE N'%:8790/%' OR u.value LIKE N'%sfx-providers%')) AS bridge_endpoint_prefixes,
  (SELECT COUNT(*) FROM analysis.v_selected_semantic_definition d
    CROSS APPLY OPENJSON(JSON_QUERY(d.definition_json, '$.semantics.configuration.credentialAuthorities')) ca
    WHERE d.estate_model_pk = @estate AND d.object_kind = N'PORT'
      AND JSON_VALUE(ca.value, '$.referenceName') = N'ALTITUDE_LOCAL_NO_CREDENTIAL') AS bridge_stub_credentials;
```

[DERIVED DML — SELECT.] If any count is nonzero (e.g. a partial install happened after this writing), removal is per-row: provider rows have no admitted deleter (append-only route history, `E:sql/migrations/declare-provider-binding-change-install.sql:18-24`; same-route replay is `already_installed`, `P:bindings/README.md:186`) — de-select via `DELETE model.estate_definition` [DERIVED DML, precedent `P:docs/swap-in-map.md:69-71`] and retire placements via `model.retire_model_placement` [PROPOSED]. Record every removed row.

### B5. Prove nothing resolves to the bridge [DERIVED DML / EXISTING PROCEDURE]

1. `inspection.sql` p1–p11: all bridge probes zero, both positive controls green. [DERIVED DML]
2. `E:sql/inspect/hand-authored-module-references.sql:1-68`: target zero rows (no declaration names a bridge module). [EXISTING PROCEDURE — committed inspect query.]
3. `SDA:docs/authoring-altitude-model-stubs-2026-09-21/inspection.sql:29-51` (i1): eleven stub ports still resolve to `sda-authority-transformation-port.v1`, none to a bridge URL. [EXISTING PROCEDURE — committed inspect query.]
4. Live negative: invoke the stub circuit and assert no `provider-exchange-shape.v1` event names `localhost:8790` (observation lane testimony). [EXISTING PROCEDURE — declared invocation + observation.]
5. Non-disclosure close-out: confirm no bridge secret remains in env (`GEMINI_API_KEY`, `LOC_GEMINI_API_KEY`, `PROVIDER_CERT_PASSWORD` absent), docs, or logs (mirror `E:docs/architecture-achieved.md:143-151` + `E:docs/vault-manager-capabilities.md:463-477`). [PROPOSED (bridge/host audit)]

### B6. Delete-path acceptance [—]

Bridge deleted when: (1) no process listens on 8790; (2) repo archived and working tree removed; (3) `inspection.sql` bridge counts all zero with controls green; (4) stub circuit + compact contracts verified retained; (5) secret sweep clean. Dated consequence: the authoring surface runs on stub placements + live A/C lanes only; every altitude's model generation awaits its declared successor per `P:docs/swap-in-map.md:55-226` (no bridge acceleration). Reversing deletion means re-entering through Part A from scratch (new cert, new vault entries, new digests).

---

## Appendix A — Full install SQL (vault-harden, per altitude)

After A1–A5 are green and the A4 document for altitude NN is finalized as `@document` (compact preflight, real vault credential), the estate install is one procedure call per altitude inside the migration lifecycle. The call below is the complete statement; the surrounding migration (applock, guard inventory, baseline digests, ROLLBACK→COMMIT) follows the `declare-provider-binding-change-install.sql` wrapper pattern via `sfx provider add` (preferred, runs author→prepare→dry-run→preflight→install→verify) or the direct procedure for the coordinator:

```sql
-- Appendix A: install one bridge route. EXISTING PROCEDURE (model.install_provider_binding_change).
-- Prefer: sfx provider add --input '@<altitude-NN.binding.json>' --config '<runtime.json>'
--   --sda-root 'C:\lab\repos\scenario-driven-architecture' --estate 'C:\lab\repos\sfx-embody'
-- Direct-procedure form (coordinator only, inside a lifecycle migration):
DECLARE @document nvarchar(max) = N'<full provider-binding-change.v1 JSON from A4, single-quotes escaped>';
EXEC model.install_provider_binding_change @document = @document;
-- Expected result set: provider_change_installed
--   (provider_id, capability_id, route_id, native_shape, endpoint_authority_digest, operation_count).
-- Replay: already_installed (idempotent on binding port, E:...install.sql:22-23).
-- Then: verify AUTHORED via the capability invocation + provider-exchange-shape.v1 evidence.
```

## Appendix B — Runtime config specimen (B6)

Regenerate per host; never commit with a real path outside the host record (values below are the observed shape from `P:bindings/evidence/provider-add-runtime.json:1-9`):

```json
{
  "configurationType": "sfx-database-memory-runtime.v1",
  "credentialVaultStoreLocator": "C:\\Users\\<user>\\AppData\\Local\\sfx\\vault",
  "credentialStoreRealization": {
    "providerProfileId": "windows-credential-store-provider",
    "module": "languages/typescript/runtimes/node/windows-credential-store-provider.mjs",
    "export": "createWindowsCredentialStoreRealization"
  }
}
```

## Appendix C — Step/class index

| Step | Action | Class |
|---|---|---|
| Pre | `inspection.sql` p0–p11 baseline | DERIVED DML |
| A1.1–A1.5 | Bridge secret removal, vault flow/stub-only, tests, docs | PROPOSED (bridge) |
| A2 | Vault store + resolve-credential verify | EXISTING PROCEDURE |
| A3 | Eleven `model.add_provider` migration | EXISTING PROCEDURE |
| A4 | Eleven binding docs (compact preflight, real credential) + author/dry-run | DERIVED DML (docs) + EXISTING PROCEDURE (lifecycle) |
| A5-B2 | Real vault refs or no-credential admission | EXISTING PROCEDURE or PROPOSED |
| A5-B3 | HTTPS trust on kernel host | PROPOSED (bridge/host operation) |
| A5-B4 | Per-altitude blueprints or generalized installer | DERIVED DML or PROPOSED |
| A5-B5 | Contract envelope revision or route-shape preservation | PROPOSED |
| A5-B6 | `--config` on every `provider add` | EXISTING PROCEDURE |
| A6 | Dated retirements 2026-09-29 → 2026-11-10 | PROPOSED (schedule); retire writers DERIVED DML / PROPOSED |
| B1–B2 | Stop, decommission, archive, delete tree | PROPOSED (bridge/host operation) |
| B3 | Retain compact + output + stub rows (verify p9) | no-op + DERIVED DML |
| B4 | Bridge-ref removal (expect zero; else de-select/retire) | DERIVED DML / PROPOSED |
| B5 | Nothing-resolves proof (inspect + live negative + sweep) | DERIVED DML + EXISTING PROCEDURE + PROPOSED (audit) |
