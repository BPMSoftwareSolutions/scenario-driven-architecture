# Request — register and implement `sda-embodiment-plan-port.v1`

Cross-language request for the invocation step of `request-capability-from-objective`.
Date: 2026-09-27. Status: open.
Owners: SDA language maintainers (csharp is the live kernel and unblocks acceptance; node and python complete parity).

Evidence: live database `sidefx` (estate_model_pk 34) and the live csharp kernel install
`41c9cee1ed8d2cfd421fa6f5e728da6f6bb11f111bb9a4b9fbc1ae326fb68698`
(`kernelLanguage csharp`, `sdaRevision b4cb4c7db718142736b182b67036b1e5981a80b9`).
Truth lane: `sfx-embody/sql/inspect/provider-implementation-truth/` (README and files 00–06).
No database or source changes were made by this request.

## 1. Scope

`request-capability-from-objective` (capability 100695, selected version 910966,
scenario version 102226) declares six `invoke-port` operations. Ordinal 5
`request-capability-from-objective.invoke` binds port `invoke-database-capability-port`
(port version 4425, `semantic_object_definition_pk=211713`) to platform capability
`sda-embodiment-plan-port.v1` with `configuration {}`; the runtime-facing graph source
binding equals that verbatim. The platform id has no declared identity anywhere:
0 `model.capability`, 0 `capability_version`, 0 `provider`, 0 `provider_definition`,
0 `provider_capability_implementation` and 0 `semantic_object` rows in any namespace.
It appears only as the platform id in 59 selected Port documents (26 statement-only
declared reads, 3 provider-only, 30 empty configuration). The live csharp kernel resolves
port bindings through its install-side mechanic registry, and no registry in any language
names the id. The invocation step therefore cannot execute. This request fixes the
identity, the per-language implementation, the registry registration and the conformance
evidence; section 6 lists the database rows that are already in place.

## 2. Declared identity to register

| Member | Value |
| --- | --- |
| Platform capability id | `sda-embodiment-plan-port.v1` |
| Capability namespace | `sidefx:platform-capabilities` (FEATURE under `sidefx:features`) |
| Kind | event-port (platform catalog shape, `declaration_profile = sda-platform-capability-catalog.v1`) |
| Status | `ADMITTED` |
| Projection targets | csharp (live kernel), node, python |

Database identity rows to add, exactly the rehearsal-B shape in
`provider-implementation-truth/06-gap-and-rehearsal.sql` (all rolled back there):

- capability identity: `semantic_object` + `semantic_object_definition` +
  `source.content_object` for CAPABILITY and FEATURE, then `model.capability`,
  `model.capability_version`, `model.estate_capability`;
- provider identity + `provider_definition` for each target's consumer-platform
  catalog provider, with capability entry
  `{capabilityId, kind: "event-port", projectionTarget, status: "ADMITTED", implementationRef, conformanceRef}`;
- `model.provider_capability_implementation` linking that provider_definition to the
  new capability_version (role `PLATFORM`), mirroring the live model-side precedent
  pci `150570` → capability `100411` for `sda-projected-capability-invocation-port.v2`.

Constraint: no installed procedure can declare a `sidefx:platform-capabilities`
capability, and `model.capability.feature_pk` is NOT NULL; the identity must be minted
by a preflight/commit migration pair (estate convention), not by `model.add_provider`
alone (that yields an unresolved capability with 0 pci).

Install-side identity: add the catalog entry to
`kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json`
(absent today) and register the mechanic in each language registry (section 4).

## 3. Required per-language implementation

Behavior contract for the provider behind the platform id:

- Resolve as a `kind: "direct"` event port by `platformCapabilityId`; entry signature
  mirrors existing direct ports, `(configuration, input, context)`, with a factory
  available for hosts that bind one provider per invocation.
- Empty configuration (`{}`): execute the invocation envelope carried in the operation
  state — resolve the named selected capability's declared authority and execute it
  through the host runtime, returning the governed result under the port outcome
  contract (`invoke-database-capability-result.v1`, live contract 976 for scenario
  version 102226). This is what the deleted estate provider
  `invoke-database-capability.executeDatabaseCommand` implemented; its module
  `src/invoke-database-capability.mjs` is recoverable from sfx-embody git history at
  `af69dfb^`, and its document survives as orphan definition
  `semantic_object_definition_pk=197333` (not selected, no provider row reaches it).
- Statement configuration: 26 selected bindings (19 invoked by selected operations,
  including ordinals 0 and 3 of the anchor) carry
  `configuration.statement` / `resultColumn`. The direct entry resolves by platform id
  alone, so the provider must keep declared-read behavior — delegate to the existing
  per-language declared-read factory (`sda-declared-read-graph-provider.v1`:
  `createDeclaredReadProvider`, `create_declared_read_provider`,
  `CreateDeclaredReadProvider`) rather than fail or reimplement it.
- No `configuration.providerId` support: the declared-operation carrier refuses estate
  providers (`ESTATE_PROVIDER_NOT_PERMITTED`) and the historical provider row was
  deleted; do not reopen that mechanism.

Required deliverables (module + entry point + factory):

| Language | Module | Entry point | Factory |
| --- | --- | --- | --- |
| csharp | `languages/csharp/src/ScenarioKernel/bootstrap/EmbodimentPlanInvocationProvider.cs` | `InvokeEmbodimentPlanInvocation` | `CreateEmbodimentPlanInvocationProvider` |
| node | `languages/typescript/runtimes/node/embodiment-plan-invocation-provider.mjs` | `invokeEmbodimentPlanInvocation` | `createEmbodimentPlanInvocationProvider` |
| python | `languages/python/src/scenario_kernel/adapters/embodiment_plan_invocation_provider.py` | `invoke_embodiment_plan_invocation` | `create_embodiment_plan_invocation_provider` |

The csharp module lives under `bootstrap/` for carrier re-entry, matching the live
precedent `sda-credential-vault-port.v1` → `bootstrap/CredentialStore.cs` →
`InvokeSecretVault`; the csharp registry resolves providers by type name, so the
`providerModuleRoot` (`ScenarioKernel.Adapters`) does not restrict this path.

## 4. Registry entries per language

One `eventPorts` entry per language, `kind: "direct"`, `invocation: "configuration"`.

`kernel/semantic-authority/consumer/csharp-mechanic-registry.authority.v1.json`:

```json
{
  "platformCapabilityId": "sda-embodiment-plan-port.v1",
  "kind": "direct",
  "providerModule": "bootstrap/EmbodimentPlanInvocationProvider.cs",
  "providerExport": "InvokeEmbodimentPlanInvocation",
  "invocation": "configuration"
}
```

`kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json`:

```json
{
  "platformCapabilityId": "sda-embodiment-plan-port.v1",
  "kind": "direct",
  "providerModule": "embodiment-plan-invocation-provider.mjs",
  "providerExport": "invokeEmbodimentPlanInvocation",
  "invocation": "configuration"
}
```

`kernel/semantic-authority/consumer/python-mechanic-registry.authority.v1.json`:

```json
{
  "platformCapabilityId": "sda-embodiment-plan-port.v1",
  "kind": "direct",
  "providerModule": "adapters/embodiment_plan_invocation_provider.py",
  "providerExport": "invoke_embodiment_plan_invocation",
  "invocation": "configuration"
}
```

Where a host admits the mechanic through the factory shape (as composed and
graph-profile entries do), declare the factory with `"providerExport":
"<create...>"` and `"factory": true`; the factory must return the entry point. If the
node entry is admitted through `node-mechanic-registrations/`, add
`embodiment-plan-invocation.registration.authority.json` with the canonical
`authorityDigest`, following `proof-binding-evaluation.registration.authority.json`.
The csharp kernel must be reinstalled for the live install to pick up the registry
change.

## 5. Conformance evidence expected

- Per-language conformance tests:
  - node `languages/typescript/runtimes/node/embodiment-plan-invocation-port.conformance.test.mjs`;
  - python `languages/python/tests/test_embodiment_plan_invocation_provider.py`;
  - csharp `languages/csharp/tests/ScenarioKernel.ConformanceTests/EmbodimentPlanInvocationProviderTests.cs`.

  They must assert: (a) a selected declared capability executes and returns its governed
  result; (b) `{}` configuration takes the invocation path; (c) statement configuration
  takes the declared-read path; (d) an unresolved/undeclared named capability refuses
  deterministically (the scenario's declared variants are `ADMITTED` success and
  `REFUSED` / `PROVIDER_UNAVAILABLE` failure).

- Database ingestion: `analysis.v_target_capability_provider` /
  `analysis.v_provider_slot_resolution` shows the id per target, and the selected
  provider document carries `implementationRef` + `conformanceRef` with status
  `ADMITTED`, matching the existing three-language coverage (node 38 / python 11 /
  csharp 11 selected definitions).

- Registry parity: registry files updated and digests re-minted; csharp kernel install
  receipt regenerated.

- End-to-end acceptance on the live csharp kernel: invoking
  `request-capability-from-objective` reaches ordinal 5 and returns the governed result;
  the capability deck regenerated from `C:\lab\repos\sfx-providers`
  (`node capability-deck.mjs --capability-id request-capability-from-objective --view
  capability --context-altitude 7 --pptx`) reports `BINDING_NOT_INVOKED` 0 with
  blueprint closure 1 scenario / 6 operations / 6 bindings (the respec-v2 README
  criterion).

## 6. Database side already in place (do not re-declare)

| Item | Live state (measured 2026-09-27) |
| --- | --- |
| Selected Port bindings of the id | 59 total: 26 statement-only (19 invoked by selected operations), 3 provider-only (3 invoked), 30 empty (25 invoked) |
| Anchor invocation binding | ordinal 5 → `invoke-database-capability-port`, port version 4425, sod 211713, platform id, `{}`; graph source binding equal verbatim |
| Twin binding | `invoke-database-capability` (capability 100536) own port version 2025 is also `{}`; history version 1615 carried `providerId = invoke-database-capability.executeDatabaseCommand`, cleared by `delete-obsolete-estate-provider-ports.sql` |
| Declared identity rows | 0 capability / capability_version / provider / provider_definition / pci / semantic_object rows — the DB contribution section 2 adds them |
| Historical provider | 0 provider rows; orphan definition sod 197333 (`module=src/invoke-database-capability.mjs`, `export=executeDatabaseCommand`) is unselected and unreachable |
| Writers | `model.add_provider` and `model.bind_provider` can add provider identity and pci and re-point the Port document; no installed procedure declares `sidefx:platform-capabilities` capabilities |

The binding stays `{}`: do not "fix" it by adding a `statement` (this step is not a
declared read) or a `providerId` (the provider was deliberately deleted and estate
providers are refused by the carrier).

## 7. Non-goals

- Do not modify the 26 statement bindings or their declared-read path beyond delegating
  from the new provider.
- Do not resurrect `invoke-database-capability.executeDatabaseCommand`.
- Do not reorganize `sda-projected-capability-invocation-port.v2`; it resolves a
  config-time projected application, not this input-driven invocation.
- Node/python acceptance does not gate the csharp fix; csharp unblocks the live kernel.

## 8. Exit criteria

- [ ] capability/version, provider/definition, pci and binding rows are present and
      selected; `analysis.v_target_capability_provider` shows the id per target.
- [ ] the three mechanic registries name the id; the csharp kernel is reinstalled.
- [ ] per-language conformance tests pass, including statement delegation and refusal.
- [ ] live invoke of `request-capability-from-objective` reaches ordinal 5 and returns
      the governed result; deck closure 1/6/6 with `BINDING_NOT_INVOKED` 0.
