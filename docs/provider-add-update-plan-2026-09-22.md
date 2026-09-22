# Provider add/update — one-turn plan (2026-09-22)

Goal: `sfx provider add` works from both the CLI and the C# wrapper for a Gemini `generateContent` provider (real JSON body), `sfx provider update` exists, and the 11 altitudes scale with one command each plus a live call. No new architecture.

## Blockers as filed

- **A (C# wrapper).** `ProviderAddCommand.cs` prepare fails `VAULT_SEALED` 4/4; identical prepare succeeds from the shell 5/5. Not vault state, not cwd/config/change content/spawn mechanics — it is the C# child-process context, which does not carry the pinned, unsealed invocation session the CLI path establishes.
- **B (body).** `sql/migrations/declare-provider-binding-change-install.sql:235` hardcodes `requestBodyText":{"op":"literal","value":""}`, so every admitted exchange POSTs an empty body; `generateContent` cannot be expressed. The estate already models bodies via `prepare-http-exchange-port` / `requestBodyProjectionEvidence` (`compose-declared-projection-chain-bindings.sql`), so this is a threading job, not new machinery.

## Changes (3 small ones)

1. **Estate — declared request body (sfx-embody).** Author successor `generalize-provider-binding-request-body.sql`: the installer's author read accepts a declared `requestBodyExpression` and installs it as the provider's `requestBodyText`; default stays literal `""` so existing bindings are unchanged. Reuse existing projection op vocabulary (`object`/`format`/`path`/`literal`); no new mechanic. Never edit the installed migration — successor version only, history retained.
2. **SDA — `provider update`.** Add the update verb beside add, same pipeline: prepare → dry-run → install, semantics = new provider version + relink, credential refs and prior versions preserved. Same body-template support.
3. **SDA — C# wrapper session context.** In `ProviderAddCommand.cs`, stop re-preparing in a spawned child; route prepare through the same invocation/request path the CLI uses (pinned, unsealed), or explicitly forward the unsealed session. Add the regression test that would have caught `VAULT_SEALED` from a child context. This is the one sanctioned SDA change in this plan.

## One-turn execution (3 lanes, serialized installs)

- **W1 (estate author, dry-run only).** Successor installer migration per change 1; dry-run proof: a Gemini spec with a payload-wrapped JSON body composes correctly, existing empty-body bindings byte-identical, refusal codes unchanged.
- **W2 (SDA author).** Changes 2 and 3 plus tests; no estate writes.
- **W3 (single executor + prover, after W1 and W2).** Install W1's successor in one short transaction (lock timeout 30000, model pin not held); run `sfx provider add` for the 11 altitude providers; run it once from C# (the A regression); one live call per altitude (honest count if quota-limited); run the suite; report evidence from the lane, not raw dumps.

## Acceptance

- C# `provider add` succeeds 1/1 (was 0/4) and sends a non-empty wrapped body observed at the exchange.
- 11 provider adds emit 11 live calls (or the honest count with reasons).
- `provider update` on one provider yields a new version + relink with the old retained.
- Existing empty-body bindings and unrelated graph digests unchanged; suite green.
- Any failure reported exactly, not worked around.

## Non-goals

Pin lease/heartbeat/reaper design; bridge policy changes; context/envelope refactors; new commands beyond add/update.
