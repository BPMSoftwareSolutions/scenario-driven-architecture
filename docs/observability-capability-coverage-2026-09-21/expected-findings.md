# Expected observability profile for six estate capabilities

Audit date: 2026-09-21. Read-only. No estate file, config, server, or DB was modified.
Primary sources: live kernel reads (`sfx capability catalogue`, `sfx capability reveal <id> --as meaning --json`,
`sfx capability invoke read-observation-telemetry-authority`), estate SQL migrations, estate docs/evidence.
Raw reveal captures are in the same directory as this file (`<id>.meaning.json`, `child-*.meaning.json`).

Shape vocabulary used below is the declared telemetry contract, not invented names:

- cell in=/out= = `inputShape`/`outcomeShape` (contractId + payload or payloadRef)
- provider-exchange-shape = `requestShape` + `responseShape` + `providerEvidence`
- model request/response = `modelResponse` (+ request/response shapes on the governed exchange)
- declaration: `sql/migrations/extend-observation-telemetry-shapes.sql:5-15,48,50`
- live readback: `read-observation-telemetry-authority` invoke output (see Environment/contract section)

## Shared context

- All six capabilities exist in the live catalogue with `circuitAvailable:false`; definition digests and scenario
  counts are in the identity line of each section below.
- None of the six declares a provider host itself. Hosts appear only in the projected child
  `obtain-governed-model-response`, whose declared governed exchange targets
  `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent`
  (and OpenAI fallback `https://api.openai.com/v1/chat/completions`) with credential `LOC_GEMINI_API_KEY`
  injected as `x-goog-api-key` (`sql/migrations/compose-declared-projection-chain-bindings.sql:200058,200062,
  200072,200074`; child reveal hosts; `sql/migrations/compose-declared-consumer-bindings.sql:343-388`).
- No RapidAPI/Yahoo host belongs to these six; `rapidapi-x-rapidapi-key.v1` / `yahoo-finance15.p.rapidapi.com`
  belong to the equity capability (`sql/migrations/declare-credential-capabilities.sql:307`,
  `sql/migrations/install-finance15-equity-fallback.sql:51-62`).
- Feature records: no `.feature` file for any of the six exists in the repo (`features/` holds only
  `resolve-equity-market-price-evidence.feature`; `git ls-files` confirms). Feature bytes survive only in the
  live kernel (returned by reveal as `capabilities/<id>/capability.feature`) and in the migration review record
  `docs/research/canonical-feature-migration/review-20260911.json:3374-3431,3563-3571,19569-19576`.
- Nested-execution risk common to five of them: each projected port is named in the 2026-09-18 retirement list
  "whose pinned projections exist in no commit" (`sql/migrations/compose-declared-projection-chain-bindings.sql:
  203338-203346`, installed at :203458). The migration deletes `bindingRef`/`bindingBase` so the row
  "fails closed on the missing declaration instead of reaching for a removed folder" (file header :23-30).
  The current repo has no `embodiments/**` or `providers/**` folders. If the kernel cannot resolve the child
  application from the retained `bindingDigest`+`capabilityAuthorityDigest` pair alone, no nested child cell and
  no provider exchange can be observed even though the parent cell ran.
- Nested linkage: all five projected ports declare `lineageMode:"retain-nested-execution"` and the telemetry
  contract carries `rootExecutionId`, `parentCellExecutionId`, `sourceCellExecutionId`, `childScenarioId`,
  `parentScenarioId` (`sql/migrations/extend-observation-telemetry-shapes.sql:48`), so child executions are
  expected to surface. The retirement removes the estate's ability to guarantee that; the C# reference's
  sink-threading has no declared counterpart in these rows today.

## 1. author-capability-candidate-from-feature-reference

- Identity: `definitionDigest sha256:ab85eb2f4d843d4ac9d567fd1ea0a49386af3da4972886dfdfe8a5cc18f6dac7`, 7 scenarios.
- Declared input: `blueprint-bound-capability-authoring-request.v1` (`contractId`, `payload`; carrier carries the
  governed feature reference plus the approved canonical blueprint review).
- Declared mechanisms: `sda-canonical-capability-feature-resolution-port.v1` (feature read), six
  `sda-authority-transformation-port.v1` cells, one `sda-projected-capability-invocation-port.v2`
  (`invoke-projectable-capability-candidate-author-port` -> child `author-tooling-capability-candidate`,
  `sql/migrations/compose-declared-projection-chain-bindings.sql:203342`). Feature text: "A model proposes meaning
  inside one selected cell" - the parent itself runs no model.
- Expected shapes: cell in=/out= for the six deterministic cells; on success, a nested child execution
  (`childScenarioId`) with the child's own cells and, if the child wires the model chain, provider
  request/response/modelResponse shapes. No direct provider-events from the parent.
- Duration class: medium-to-long (nested per-cell authoring; ~2 s process floor per invocation per
  `docs/capability-estate-research.md:114,130`, child may run model attempts).
- Zero-event risks: (a) absent/divergent blueprint review makes `bind-approved-blueprint-authority` emit
  `REVIEW_ABSENT_OR_DIVERGENT`, and every downstream port is `invocationCondition`-guarded with
  `whenFalse:"preserve-carrier"` (reveal `interfaces.authority.json`), so the child invocation is skipped by
  design - no child events, no provider shapes; (b) retired projected binding (SQL:203342) fails closed;
  (c) child known to fail `SIDEFX_FAILURE` in the 2026-09-19 audit
  (`evidence/capability-wiring-audit-20260919/report.md:46,81`). This capability itself was "Not exercised"
  (report:76) - no retained observation receipt exists.

## 2. author-capability-scenario-conveyor

- Identity: `definitionDigest sha256:a518ad7fe50fcd854433edd053210f1bcfcbe1d7ed4c310523253840accda667`, 30 scenarios.
- Declared input: `capability-scenario-authoring-conveyor-request.v1` (required `capabilityId`, `attemptBudget`;
  optional `featureBytes`, `targetScenarioId`, `executionStatus`, `slots`).
- Declared mechanisms: 28 `sda-authority-transformation-port.v1` ports - including `model-invoker-port`,
  `obtain-one-scenario-authority-fragment-testimony`, `switch-scenario-author-model-after-declared-failure` -
  plus one projected port `delegate-scenario-route-resolution-port` -> child `resolve-governed-scenario-route`
  (pure authority transformations; `sql/migrations/compose-declared-projection-chain-bindings.sql:203343`).
- Expected shapes: cell in=/out= per ledger/selection/request/admission/integration unit; the model request
  appears only as a cell outcome (`bounded-scenario-authoring-model-request`), because the model invocation is
  declared through transformations, not through `sda-governed-http-exchange-port.v1`. Therefore
  provider-exchange-shape is NOT expected from this capability's own declaration even when it "invokes a model";
  only a nested child execution could emit provider shapes, and the child here resolves routes, not models.
- Duration class: long by declaration (30 scenario units, attempt budgets, resume, provider switch, deterministic
  replay; ~2 s floor per unit plus model time if it is ever wired to one).
- Zero-event risks: refusal (`reject-invalid...`), hold (`hold-capability-scenario-selection-with-no-eligible-unit`),
  rejection and budget/cancellation/stop paths are explicitly model-free and provider-free; retired route
  projection (SQL:203343) fails closed so no scenario advancement; actor is a "downstream authoring circuit", so
  the capability produces nothing at all unless an external caller drives it. Audit status: Not exercised
  (`evidence/capability-wiring-audit-20260919/report.md:77`).

## 3. author-one-scenario-candidate

- Identity: `definitionDigest sha256:edc19681139e413fb1fce86df1802f19bd42b0c7aa69e0a77b8752ef62c4b4f2`, 5 scenarios.
- Declared input: `bounded-scenario-meaning-request.v1` (required `carrierType`, `scenarioIdentity`,
  `scenarioIntent`, `capabilityMeaning`, `declaredConnectors`, `vocabularyAuthority`,
  `governedModelInvocationProfile`).
- Declared mechanisms: five `sda-authority-transformation-port.v1` cells and one projected
  `sda-projected-capability-invocation-port.v2` (`obtain-scenario-meaning-testimony` -> child
  `obtain-governed-model-response`; `sql/migrations/compose-declared-projection-chain-bindings.sql:203344`).
- Expected shapes: cell in=/out= for boundary/request construction/resolution; on success the nested child emits
  its own cells plus governed-exchange `requestShape`/`responseShape`, `modelResponse`, and `providerEvidence`
  (`reachedStage`,`exchangeCount`,`transportDisposition`,`redactionVerified`,`httpStatus`). Host expected:
  `generativelanguage.googleapis.com` (primary) or `api.openai.com` (fallback).
- Duration class: long. Per-attempt HTTP timeout is 60,000 ms and credential lifetime 120,000 ms
  (`sql/migrations/compose-declared-projection-chain-bindings.sql:200062,200072`;
  `sql/migrations/compose-declared-consumer-bindings.sql:368`); CLI invocation ceiling default 600,000 ms.
- Zero-event risks: (a) the model port is documented as retired/fails closed
  (`docs/implementation-plan-capability-demand-flywheel.md:289`), matching "Not exercised" in the audit
  (`evidence/capability-wiring-audit-20260919/report.md:78`); (b) retired projected binding (SQL:203344) means
  the child may be unresolvable - parent `obtain` cell can fail with no nested execution and no provider shapes;
  (c) missing `governedModelInvocationProfile` or missing vault credential fails before/at the child.

## 4. author-one-scenario-solution

- Identity: `definitionDigest sha256:1a3465e30a9569729727a3647d9da97b50e2675ed0202dddc9b4046972bcee80`, 4 scenarios.
- Declared input: `bounded-scenario-solution-request.v1` (required `carrierType`, `scenarioCandidate`,
  `authoringProfile`, `vocabularyAuthority`, `governedModelInvocationProfile`).
- Declared mechanisms: five authority-transformation cells plus projected
  `obtain-scenario-solution-testimony` -> child `obtain-governed-model-response`
  (`sql/migrations/compose-declared-projection-chain-bindings.sql:203345`).
- Expected shapes: same profile as section 3 - cell in=/out= plus nested provider exchange/modelResponse. The
  feature explicitly requires an attributable representation finding carrying the raw response digest when the
  provider returns unadmissible content (feature text), which means provider shapes must still appear on that
  failure path (the exchange happened).
- Duration class: long (same 60 s/120 s bounds as section 3).
- Zero-event risks: same retired projection (SQL:203345) and parent-side skip; audit status Not exercised
  (`report.md:79`). The `gemini`/`openai` tokens inside this capability's reveal are fixture leakage indicators,
  not hosts - do not read them as provider declarations.

## 5. author-tooling-capability-candidate

- Identity: `definitionDigest sha256:f86cca76bf229a41aa5808f4b7a008c0190ccb39be6d419478eadbe6c276d17e`, 19 scenarios.
- Declared input: `capability-authoring-context.v1` (`contractId`, `payload`; fixture input carries
  `blueprintIdentity`, `feature`, `selectedCell`, `existingAuthority` -
  `evidence/capability-wiring-audit-20260919/author-tooling-capability-candidate.fixture-input.json`).
- Declared mechanisms: 20 `sda-authority-transformation-port.v1` ports, no projected port and no
  `sda-governed-http-exchange-port.v1` in the reveal. However the OS-credential bindings list it among the
  `requestingCapabilityIds` for `LOC_GEMINI_API_KEY` (gemini-x-goog-api-key.v1) and `LOC_OPENAI_API_KEY`
  (openai-bearer-authorization.v1) with `effectScopes:["governed-model-invocation"]`
  (`sql/migrations/compose-declared-consumer-bindings.sql:343-388`), so a governed model invocation is expected
  through a child capability even though the port is not exposed as projected.
- Expected shapes: many cells (context admission, profile, ledger, selection, readiness proof, envelope,
  testimony, admission, classification, repair, integration, closure). Provider shapes only if the model child
  actually runs; readiness may legitimately hold before any model invocation (feature text).
- Duration class: long (multi-attempt/repair/provider-switch loop; each attempt bounded by the 60 s HTTP timeout
  and 120 s credential lifetime above).
- Zero-event risks: (a) live fixture run on 2026-09-19 exited 4 with `SIDEFX_FAILURE` after 3,963.9 ms and no
  run receipt (`author-tooling-capability-candidate.run-meta.json`, `report.md:46,81`) - parent may fail before
  any model cell; (b) preflight hold is model-free by design; (c) missing vault credential fails the model
  attempt; (d) because no projected model port is declared on the interface, even a successful cell may emit no
  request/response/modelResponse shapes - the analysis should not read their absence as proof the model never
  ran without checking nested child execution ids.

## 6. construct-capability-author-delegate-request

- Identity: `definitionDigest sha256:e31476e0f142ab2451a7d0ec688e480f3ed90b47b7fc8c528262ac43a8e701fd`, 5 scenarios.
- Declared input: `capability-author-delegate-construction-request.v1` (required `carrierType`,
  `featureReference`, `authoringProfileId` const `gemini-sda-eleven-artifact-author.v1`, `runId`,
  `requestLineage`; optional `repositoryObservationRequest`).
- Declared mechanisms: five transformations, one projected
  `observe-delegate-canonical-feature-port` -> child `observe-governed-repository`
  (`sda-governed-repository-observation-port.v1`; `sql/migrations/compose-declared-projection-chain-bindings.sql:203346`),
  and one effect port `publish-capability-author-delegate-request-port` ->
  `sda-filesystem-artifact-store.v1` writing a `.model-request.authority.json` file with
  `existingDestinationPolicy:"reject"` (reveal `interfaces.authority.json`).
- Expected shapes: cell in=/out= for all five cells; nested repository-observation child cells; outcome carries the
  publication reference. No model request/response, no provider host - the feature states the request is produced
  "without invoking a model" and "without invoking the provider". Provider-shape absence is expected, not a
  failure.
- Duration class: fast-to-medium (deterministic transforms + repository read + one file write; ~2-4 s floor).
- Zero-event risks: (a) retired repository projection (SQL:203346) fails closed; (b) publish refuses if the
  destination exists (`existingDestinationPolicy:"reject"`); (c) missing required carrier fields rejects the
  input before any cell (exit 2 class). Audit status: Not exercised (`report.md:94`).

## Environment / contract

- Observability server: `curl.exe -s http://localhost:8787/health` -> `{"status":"ok"}` (2026-09-21).
  Declared sink: `http://localhost:8787/events`, `enabled:true` (`sfx.config.json:26-29`).
- Kernel root (from `sfx.config.json:7-8,17-18`):
  `C:\Users\Sidney Jones\AppData\Local\sfx\kernel\7d0e606e2874d537886104875f4fdb174c6d1220998d625999d46ff6e3f81cbe\KernelEntry.exe`
  (exists; cwd is the same folder, launched with `--stdin-envelope --config kernel-host.json`).
- Live telemetry authority (`sfx capability invoke read-observation-telemetry-authority --input '{}' --json`):
  - `authorityType` `observation-telemetry-authority.v1`; 40 `observationFields`; 5 `entryFields`.
  - `objectFields.providerEvidence` = `["reachedStage","exchangeCount","transportDisposition","redactionVerified","httpStatus"]`.
  - `objectFields.deniedMembers` = 20 members: authorization, proxy-authorization, x-api-key, x-goog-api-key,
    api_key, apikey, password, passwd, secret, client_secret, token, access_token, refresh_token, credential,
    credentials, credentialReference, opaqueCredentialBinding, privateKey, vaultKeyHandle, environment.
  - `objectFields.shapes`:
    `inputShape`=[contractId,payload,payloadRef]; `outcomeShape`=[contractId,payload,payloadRef];
    `requestShape`=[method,host,path,query,headers,bodyHash,byteLength];
    `responseShape`=[status,headers,body,bodyRef,byteLength,bodyHash,lineageId,effectLineage,providerProfileId];
    `modelResponse`=[contractId,payload,payloadRef,providerProfileId,lineageId,effectLineage].
  - Bounds: `payloadByteBound` **4096**, `eventByteBudget` **65536**, `invocationByteBudget` **524288**.
  - Declared at `sql/migrations/extend-observation-telemetry-shapes.sql:48-50` with bounds documented at
    :13-15 and the install note at :148-150. Consequence for this audit: provider bodies up to 1,048,576 bytes
    (`compose-declared-projection-chain-bindings.sql:200076`) can only surface as `bodyRef`/hash, and any payload
    over 4096 bytes arrives as `payloadRef` - raw model content will not be visible verbatim.
  - Caveat: `httpStatus` is now a declared provider-evidence member; the 2026-09-19 note in
    `sql/migrations/declare-observe-provider-observability.sql:36-38` says it does not render before the SDA
    bound lands. This audit could not confirm live population.
- Default traces: `%LOCALAPPDATA%\sfx\observations` is **absent** (`Test-Path` False) - there is no default
  trace archive on disk, so any "observability failed to emit" analysis must be grounded in the :8787 sink or in
  explicitly retained evidence, not in local trace files.

## Method / read-only attestation

Commands run: `sfx capability catalogue --json`, `sfx capability reveal <id> --as meaning --json` for the six and
for `obtain-governed-model-response`, `resolve-governed-scenario-route`, `observe-governed-repository`,
`sfx capability invoke read-observation-telemetry-authority --input '{}' --json`, `curl.exe -s .../health`,
`Test-Path` on the observations dir, `git log/status/ls-files`, and read-only `Select-String`/grep over
`sql/`, `docs/`, `evidence/`, `examples/`. No file in `C:\lab\repos\sfx-embody` was created, modified, or
committed; no server was started, stopped, or reconfigured.
