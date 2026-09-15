# SDA change request — capability projection

## Primitive

**Capability-scope, per-language full-mechanics projection.** Given a compiled declared capability (the same input `consumer-execution-embodiment-compiler` already receives), emit that capability's executable mechanics as each target language's code — resolved through that target's own mechanic registry — and route the projection so `--full-mechanics` produces it instead of seams.

Specifically:

1. **Per-language capability execution emitter.** Input: compiled canonical graph + contract catalog + per-mechanic resolutions read from `kernel/semantic-authority/consumer/{node,python,csharp}-mechanic-registry.authority.v1.json` (which already carry `graphProviderProfiles[].providerModule/providerExport`, `schedulerProviders`, `contractAdmissions`, `eventPorts`, `stateProjections`). Output: `ProjectionPlan` files (`relativePath`, `content`, `digest`, `sourcePointers`) — the same contract as `tools/src/projection/model/projection-plan.ts`, and the same refusal discipline as `execution-rendering.ts` (emit or fail, never fall back).
2. **Resolution, not compatibility fallback.** Pure-mechanic bindings must name the target's real module/export. Today 132/137 bindings in every target say `graph-v1-compatibility-provider`.
3. **K020 compiler-emitted transformations.** Emit native target operations for the capability's declared transformations (`map` → `.map()` / `Select` / comprehension). No runtime expression/transformation interpretation in the emitted body — retire the AST interpreters for projected consumers (`semantic_transformation_evaluator.mjs`, `SemanticTransformationEngine.cs`, python `adapters/core.py` engine).
4. **Manifest.** The published manifest carries per-file `digest` + `sourcePointers` (as `.sda-projection-manifest.json` already does for `generated/` and `generated_execution/`). The consumer `projection-manifest.json` must stop dropping them to `{path, executableOrigin, sha256}`.
5. **Route the interface.** `project:consumer-capability` (or a sibling) selects the emitters under `--full-mechanics`; the seam providers (`tools/src/consumer-projection/providers/{node,python,csharp}/consumer-application-provider.ts`) stay, but they are no longer what `--full-mechanics` returns.

## Why kernel

Emission is language resolution, and the project has already classified it that way: ADR-0013 (hand-authored surface is resolver bodies only), inventory §4 `COMPILER-EMITTED` ("runtime AST interpreters … eliminated by projector-emitted native target code"), and §10 fractal closure. A shared TS template that emits one seam per language is precisely the facade the classification rejects. Node/python/csharp differ in syntax and execution mechanics, so the emitter must be target-native, owned per language.

## Affected languages

node, python, csharp. (java/go when the mechanism generalizes.)

## Data that binds it

- Staged workspace: `embodiments/resolve-equity-market-price-evidence/` — 12 SDA-conforming documents, contracts, fixture `equity-qqq-evidence-resolves`.
- Compiled graph: 149 cells (148 mechanic + 1 scenario), 137 provider slots.
- Mechanics to embody: 64 `path`, 34 `literal`, 11 `object`, 11 `identity`, 3 `array`, 3 `equals`, 1 each `format`, `let`, `base64-decode-utf8`, `filter`, `length`, `try-parse-json`; 3 `sda-authority-transformation-port.v1`; 1 `sda-external-credential-reference-binding-port.v1`; 1 `sda-governed-http-exchange-port.v1`. 2 contracts.
- Per-language registries already exist: `python-mechanic-registry.authority.v1.json` (e.g. `python-deterministic-semantic-value-provider.v1` → `adapters/semantic_transformation_evaluator.py#evaluate`), and the node/csharp equivalents.

## Evidence

- The emissed seams: `projected/node/capability-runtime.generated.mjs`, `projected/python/consumer.generated.py`, `projected/csharp/Program.generated.cs` — 2 lines each.
- Binding resolution per target: **132/137 = `graph-v1-compatibility-provider`**; only 5 real (3 transformation evaluator + 2 effect ports).
- `tools/src/projection/providers/execution-rendering.ts:20-25` admits exactly the 5 kernel steps and throws on anything else — capability scope cannot be embodied by that path.
- Node host interprets expression JSON at runtime (`admitted-consumer-platform.mjs` `evaluateExpression`); python `platform/consumer.py` and csharp `AdmittedConsumerPlatform.cs` read the plan.
- Inventory §6.1 names the transformation evaluators' target home as `execute-authority-transformation` (K020), canonical feature already written in the harness.

## Acceptance (exact)

1. For each target, the emitted body runs fixture `equity-qqq-evidence-resolves` to `disposition: terminated`, `outcomeVariant: EQUITY_MARKET_PRICE_EVIDENCE_RESOLVED`, with the same outcome digest across targets; `canonicalGraphDigest` shared (`sha256:6d8e145c…`), `realizedGraphDigest` per target.
2. Zero `graph-v1-compatibility-provider` in emitted bindings; every one of the 137 slots names a real target module/export.
3. No behavior interpreted from JSON at runtime. Configuration may be data; behavior is code.
4. Every emitted file carries `digest` + `sourcePointers`; the published manifest carries them.
5. Unresolved mechanic ⇒ hard refusal (`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED`), never a fallback provider.

## Not needed

No new execution primitives (schedulers, primitives, effect ports, schema admission exist in all three languages), no schema changes, no kernel-vector changes.

---

On landing, the estate routes `sfx capability project --full-mechanics` to this and stops the seam path; until then `--full-mechanics` refuses.
