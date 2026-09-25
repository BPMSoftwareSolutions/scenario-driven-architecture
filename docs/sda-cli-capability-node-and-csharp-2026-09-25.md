# The SDA CLI as a capability: Node and C# scenarios, providers, and boundaries

**Status:** Recorded from code at `c49236a` (2026-09-25). Research only; no code changed.

**Primitives:** this document uses only **capability**, **scenario**, **provider**, **boundary**
(described as input shape and output shape), and **provider binding**. Earlier CLI notes used other
words; for this subject, this document is the cleared description.

**Evidence:** every claim carries a `file:line` reference. A fact that lives only in an estate row
or outside the files read is marked **NOT DETERMINABLE HERE**.

---

## 1. The capability

The capability is the SDA CLI. It has two admitted embodiments in scope: Node and C#.

| Embodiment | Entry | Invocation forms |
| --- | --- | --- |
| Node | `runKernelEntry(argv, {stdout, stderr, stdin})` — `languages/typescript/src/kernel/bootstrap/entry.mjs:373`; process entry `:491-502` | argv `[object, verb, ...operands]` plus options (`entry.mjs:120-138`); `--stdin-envelope` reads one `{deliveryType:"sfx-command-delivery.v1", operation, request}` from stdin, 8 MiB bound (`entry.mjs:143-147`, `:273-283`); `--input` inline, `@file`, or `-` (`:243-247`) |
| C# | `KernelEntry.RunKernelEntryAsync(argv, stdout, stderr, stdin, physicalEntry)` — `languages/csharp/src/ScenarioKernel/bootstrap/KernelEntry.cs:592`; `Main(string[] args)` `:161` | argv with the same option set (`KernelEntry.cs:35-63`, `:228-273`); `--stdin-envelope` (`:283-291`, `:444-458`); `--input` inline/`@file`/`-` (`:418-442`) |

**Where scenarios are declared.** Both embodiments resolve their scenario vocabulary from the
retained `sda-kernel-command-operations.v1` through the sql-data-access provider, named input
`{readId:"provider-authority", input:{authorityId}}`:

- Node: `command-carrier.mjs:19-20`, `:32-41`; the returned document shape is
  `{operations, defaultView, defaultFormat}` (`:22-28`).
- C#: `CommandCarrier.cs:27-28`, `:36-63`; entry resolution
  `KernelEntry.LoadCommandOperationsForEntryAsync` `KernelEntry.cs:460-481`.

Neither entry carries a scenario table. Help renders the declared rows when the provider is
reachable (`entry.mjs:84-103`; `KernelEntry.cs:110-134`).

**Retained scenario inventory** (the live estate count is NOT DETERMINABLE HERE): capability
`list`, `find`, `catalogue`, `reveal`, `circuit`, `invoke`, `observe`; media `artifact`; provider
`list`, `reveal`, `set`; kernel `acceptance-suite`
(`docs/estate-mcp-and-database-expressiveness-2026-09-21/inspection-sql.md:842-846`), plus
`compile` (`languages/typescript/test/conformance/command-surface.test.mjs:99-107`;
`interfaces/sda-api/sda-api-v1.authority.json:116`) and `provider update` in C#
(`languages/csharp/src/ScenarioKernel/Install/ProviderUpdateCommand.cs:22-65`).

---

## 2. Scenario inventory

| Scenario | Declared row | Behavior in code | Handled by | Node | C# | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `capability observe` | yes | yes | carrier | yes | yes | row supplies presence/options/path selection; selected capability behavior is declared |
| `capability invoke` | yes | yes | carrier | yes | yes | — |
| `capability reveal` | yes | yes | carrier | yes | yes | row declares views and readers |
| `capability list` | yes | yes | carrier | yes | yes | reader `list-capabilities` |
| `capability catalogue` | yes | yes | carrier | yes | yes | resolves to `list-capabilities` |
| `capability find` | yes | yes | carrier | yes | yes | reader NOT DETERMINABLE HERE |
| `capability circuit` | yes | yes | carrier | yes | yes | reader `read-capability-circuit` |
| `capability compile` | yes | yes | carrier | yes | yes | row declares `stopWhen` member `canonicalGraph` |
| `media artifact` | yes | yes | carrier | yes | yes | reader NOT DETERMINABLE HERE |
| `provider list` | yes | yes | carrier | yes | yes | reader NOT DETERMINABLE HERE |
| `provider reveal` | yes | yes | carrier | yes | yes | reader NOT DETERMINABLE HERE |
| `provider set` | yes | yes | carrier | yes | yes | used internally by `provider add` |
| `kernel acceptance-suite` | yes | yes | carrier | yes | yes | served to `accept` |
| `capability project` | no | yes | entry branch | yes | no | removed projector; row intentionally absent; refused |
| `install` | no | yes | entry branch | yes | yes | resolver bootstrap scenario |
| `verify` | no | yes | entry branch | yes | yes | resolver bootstrap scenario |
| `switch` | no | yes | entry branch | yes | yes | resolver bootstrap scenario |
| `provision` | no | yes | entry branch | yes | yes | resolver bootstrap scenario |
| `accept` | no | yes | entry branch | yes | yes | resolver bootstrap scenario |
| `provider add` | no | yes | entry branch | yes | yes | resolver bootstrap scenario |
| `provider update` | no | yes | entry branch | no | yes | resolver bootstrap scenario |
| `help` / no arguments | no | yes | entry branch | yes | yes | entry surface, not an estate scenario |

**Correction note.** An earlier revision had one column, "Resolved from vocabulary", with values
"yes" and "direct". That conflated two questions and read as if a "yes" scenario's behavior were
declared. It is not: for every row above the behavior lives in carrier or entry code; a declared
row only supplies presence, options, and path selection. The same column also softened the fact
that "direct" scenarios have **no declared row at all** — some are admitted resolver bootstrap,
one is the entry help surface, and `project` is a removed projector. The table now states
declared-row, behavior-in-code, and handled-by separately.

**The behavior-in-code column is uniformly yes.** No CLI scenario's behavior is declared today.
A declared row selects among code paths; it does not declare behavior. The column exists so that
fact is stated rather than buried in a note. The differences that matter for declaration are
therefore: does the scenario have a row (13 of 21), and where does its behavior live (carrier or
entry).

`--stdin-envelope` is not a scenario; it is an invocation form that carries any declared scenario
(see section 1). Entry-branch scenarios are handled by the entry before any declared row is
resolved (Node `entry.mjs:380-392`; C# `KernelEntry.cs:170-183`).

## 3. Row-declared scenarios

### 3.1 Shared input shape

Both embodiments admit the same input shape for every declared scenario:

- argv form: `object verb [identity|query...]` with options `--config --input --input-type
  --namespace --as --format --query --scenario --workspace --targets --full-mechanics
  --codegen-pattern --observation-altitude --trace --json --timeout --help`
  (`entry.mjs:120-138`; `KernelEntry.cs:35-63`).
- identity/query operands: one identity matching the object's pattern (capability
  `^[a-z][a-z0-9.-]*$`, media `^[a-f0-9]{64}$`, provider `^[A-Za-z0-9][A-Za-z0-9._/-]*$`), or
  joined operands for a query scenario (`entry.mjs:171-186`; `KernelEntry.cs:308-364`; patterns
  `kernel/contracts/cli/cli-invocation-contract.v1.json:345-349`).
- envelope form: stdin `{deliveryType:"sfx-command-delivery.v1", operation, request}`
  (`entry.mjs:273-283`; `KernelEntry.cs:444-458`; members admitted in `command-carrier.mjs:160-166`
  and `CommandCarrier.cs:156-176`).
- `--input` forms: inline JSON, `@file`, or `-` for stdin (`entry.mjs:243-261`;
  `KernelEntry.cs:418-442`).

### 3.2 Shared event

The entry resolves the selected scenario row `(object, verb)` from the declared vocabulary, then the
row decides whether the scenario runs the selected capability or serves a declared reader
(`command-carrier.mjs:75-77`, `:435-443`; `KernelEntry.cs:314-331`, `CommandCarrier.cs:264-298`).
Providers bound on the shared path: argv/stdin, stdout, stderr, sql-data-access
(`provider-authority`, `capability-authority`, `capability-closure`, `mechanic-definitions`, and
`execution-delivery` for running scenarios), filesystem (config, mechanic registry),
vault/credential (connect), clock.

### 3.3 Shared output shape and outcome

- stdout: human mode prints the declared display document (`entry.mjs:468`;
  `KernelEntry.cs:726-728`); `--json` prints the declared scenario output (`entry.mjs:466-467`;
  `KernelEntry.cs:716-723`); `--stdin-envelope` prints the whole result (`entry.mjs:464`;
  `KernelEntry.cs:706-707`).
- stderr: observation lines `SFX_OBSERVATION <json>` when `SIDEFX_OBSERVE=1` (`entry.mjs:410-428`;
  `KernelEntry.cs:638-646`); timing lines only under capture (`command-timeline.mjs:60`;
  `CommandTimeline.cs:85`); diagnostics (`entry.mjs:484-485`; `KernelEntry.cs:744-760`).
- outcome: exit 0 delivered; exit 2 usage/input; exit 4 delivery/integrity. Exit 3 is advertised
  but no code path returns it in Node (`entry.mjs:77`; audit
  `docs/capability-cli-consistency-audit-2026-09-19.md:63-64`) or C# (`KernelEntry.cs:100-101`;
  every error is constructed with 2 or 4).

### 3.4 Per-scenario input/output deltas

| Scenario | Input shape deltas | Event providers beyond shared | Output shape deltas | Refusals |
| --- | --- | --- | --- | --- |
| `observe` | identity; input required; `inputType`, `display`, `observationAltitudes`, `formats` offered; `--trace`/`--observation-altitude` (`command-surface.test.mjs:22-25`; `conformance/corpus/kernel/command-pipeline.v1.json:85-94`) | sql-data-access `execution-delivery`; capability `read-observation-telemetry-authority` when observing (`entry.mjs:334-346`; `KernelEntry.cs:528-553`); capability `read-observation-projection` (`command-carrier.mjs:669-691`; `InvocationBoot.cs:280-341`) | result plus declared display; optional `overlay`/`story`, `circuitView` for a declared named presentation (`command-carrier.mjs:697-741`, `:744-756`) | `CAPABILITY_OBSERVATION_ALTITUDE_NOT_OFFERED` (`command-carrier.mjs:170-174`; `InvocationBoot.cs:135`), `CAPABILITY_INPUT_REQUIRED` (`command-carrier.mjs:188`), `CAPABILITY_FORMAT_NOT_OFFERED` (`command-surface.test.mjs:59-63`) |
| `invoke` | identity; input required; `inputType` (`command-surface.test.mjs:263-269`) | `execution-delivery` | declared scenario output | `CAPABILITY_INPUT_JSON_REJECTED` (`invocation-boot.mjs:95`) |
| `reveal` | identity; input optional; `scenario`, `views:[circuit,meaning]`, `formats:[text,markdown]`, declared readers per view (`command-surface.test.mjs:30-34`; `command-pipeline.v1.json:107-124`) | declared reader resolution by view (`command-carrier.mjs:81-88`, `:522-524`; `CommandCarrier.cs:373-387`) | result plus `view` when declared (`command-carrier.mjs:748`; `CommandCarrier.cs:542-571`) | `CAPABILITY_VIEW_NOT_OFFERED`, `CAPABILITY_FORMAT_NOT_OFFERED` (`command-surface.test.mjs:65-77`; `CommandCarrier.cs:217-237`), `CAPABILITY_READER_NOT_DECLARED` (`CommandCarrier.cs:384`) |
| `list` | no identity; input rejected; declared reader (`command-surface.test.mjs:35`; `command-pipeline.v1.json:130-135`) | reader `list-capabilities` | reader's declared output | `OPERATION_INPUT_NOT_OFFERED`, `OPTION_NOT_APPLICABLE` (`command-surface.test.mjs:74-87`; `cli-invocation-contract.v1.json:130-134`) |
| `catalogue` | same as `list` | reader resolves to `list-capabilities`; output byte-identical to `list` (`docs/capability-cli-consistency-audit-2026-09-19.md:96-114`) | same as `list` | same as `list` |
| `find` | operands joined by one space or `--query`; input optional (`entry.mjs:177-179`; `command-pipeline.v1.json:125-129`) | reader from the row; docs name `list-capabilities` `find` (`docs/llm-authoring-tools-2026-09-21/altitude-tool-catalog.md:73`) | reader's declared output | missing query `USAGE_ERROR` (`command-pipeline.v1.json:332-342`) |
| `circuit` | identity; input optional; reader `read-capability-circuit` (`command-surface.test.mjs:26-29`) | reader run | reader's declared output | shared reader refusals |
| `compile` | identity; `execution:"invocation"`, `stopWhen:{stateMember:"canonicalGraph"}`; input threaded verbatim (`command-surface.test.mjs:99-107`; `InvocationBoot.cs:98-106`) | none after the declared stop | `{capabilityId, scenarioId, result:{observationType:"execution-graph-captured.v1", graphId, canonicalGraphDigest, cells, edges}, evidence:{}}` (`command-carrier.mjs:630-632`) | `CAPABILITY_PLAN_NOT_COMPILED` (`command-carrier.mjs:628-629`; `InvocationBoot.cs:254-260`) |
| `media artifact` | media identity; subject true (`inspection-sql.md:843`) | declared reader NOT DETERMINABLE HERE | shared | bad identity `USAGE_ERROR` (`command-pipeline.v1.json:248-261`) |
| `provider list` | provider object; reader `list-providers` documented (`altitude-tool-catalog.md:57`) | reader NOT DETERMINABLE HERE | shared | shared |
| `provider reveal` | provider identity; reader `read-provider-configuration` documented | reader NOT DETERMINABLE HERE | shared | shared |
| `provider set` | provider identity plus input `provider-binding-change.v1` (`provider-add.mjs:110-123`) | reader `author-provider-configuration-change`; returns `{disposition, endpointAuthorityDigest, findings, change}` (`provider-add.mjs:200-216`) | author outcome; `PROVIDER_CHANGE_HELD` exits 0 | held authoring installs nothing (`provider-add.mjs:211-214`) |
| `kernel acceptance-suite` | `{object:"kernel", verb:"acceptance-suite"}` (`kernel/semantic-authority/consumer/command-envelope.sej.v1.json:198-209`) | installed kernel's declared suite read | `sfx-kernel-acceptance-suite.v1` document (`kernel-acceptance.mjs:118-123`; `KernelAcceptance.cs:186-208`) | `KERNEL_ACCEPTANCE_SUITE_NOT_RESOLVED` (`kernel-acceptance.mjs:118-121`) |

## 4. Entry-branch scenarios

| Scenario | Input shape | Event providers | Output shape | Outcome |
| --- | --- | --- | --- | --- |
| `install` | `install` with `--rid --estate --output-dir --source-root --kernel-language --allow-dirty --manifest --help` (`languages/typescript/src/kernel/install/kernel-install.mjs:210-249`; `languages/csharp/src/ScenarioKernel/Install/KernelInstallCommand.cs:162-209`) | filesystem; process (`git`, `tsc` Node; `git`, `dotnet publish` C#); stdout; stderr; clock | stdout `{status, kernelLanguage, rid, outputDir, installRoot, manifest, manifestDigest, artifactDigest, sdaRevision, publishCommand}` (`kernel-install.mjs:844-849`; `KernelInstallCommand.cs:81-93`) | 0 installed; 2 usage/rid/language; 4 source/vault/build/digest refusals (`kernel-install.mjs:74-75`, `:502-551`; `KernelInstaller.cs:226-281`) |
| `verify` | `verify --install-root [--manifest]` (`kernel-install.mjs:599-601`; `KernelInstallCommand.cs:96-100`) | filesystem | stdout `{status:"VERIFIED", installRoot, manifest, kernelLanguage, artifactDigest, manifestDigest}` (`kernel-install.mjs:852-859`; `KernelInstallCommand.cs:101-109`) | 0; 2 root required; 4 not found/rejected/digest mismatch |
| `switch` | `switch --estate (--manifest|--install-root) [--deliveries]` (`kernel-install.mjs:639-645`; `EstateSwitch.cs:14-39`) | filesystem (read and write `sfx.config.json`) | stdout `{estate, config, installRoot, manifest, kernelLanguage, rid, manifestDigest, artifactDigest, deliveries, command, args}` (`kernel-install.mjs:862`; `EstateSwitch.cs:64-77`) | 0; 2 estate required; 4 estate/install refusals |
| `provision` | options plus secret on stdin, non-TTY, no NUL, default max 8192 (`kernel-install.mjs:691-699`, `:718-726`; `KernelProvision.cs:23-45`) | stdin; filesystem (vault file); vault/credential (store); stdout; stderr; clock | stdout `{status:"PROVISIONED", referenceName, entryId, storedAt, realization, vaultLocator, replacement}` (`kernel-install.mjs:784-792`; `KernelProvision.cs:133-142`) | 0; 2 secret/usage; 4 vault/reference/store refusals |
| `accept` | `accept [--install-root] [--manifest] [--timeout]`; suite from a document, the install root's suite file, or the installed kernel's read (`kernel-install.mjs:865-872`; `KernelAcceptance.cs:186-208`) | filesystem; process (one child per invocation, stdin envelope, scrubbed environment); vault/credential (scrub list); stdout; stderr; clock | stdout `{status, kernelLanguage, rid, installRoot, manifest, manifestDigest, artifactDigest, receipt, invocations}`; receipt `sfx-kernel-acceptance.v1` (`kernel-acceptance.mjs:52-53`, `:177-201`; `KernelAcceptance.cs:142-172`) | 0 accepted; 4 rejected/timeout/suite/credentials |
| `provider add` / `provider update` (C#) | `provider add --input <spec|@file|-> [--estate --sda-root --workspace --config --dry-run --timeout --json]` (`languages/typescript/src/kernel/install/provider-add.mjs:66-94`; `ProviderAddCommand.cs:98-146`) | argv/stdin; filesystem (workspace, runner, boot file); process (lifecycle runner); sql-data-access (author through the kernel, install through the runner); vault/credential; stdout; stderr | stdout report `{command, providerId, capabilityId, disposition, installed, stages[], dryRun?}` (`provider-add.mjs:333`; `ProviderAddCommand.cs:80`, `:179-189`) | 0 unless `PROVIDER_ADD_FAILED`/`PROVIDER_UPDATE_FAILED`; held author exits 0 (`provider-add.mjs:211-214`, `:334`; `ProviderAddCommand.cs:67-81`) |
| `project` (Node only) | `capability project <identity>` with `--workspace` required, `--targets`, `--full-mechanics`, `--codegen-pattern` (`entry.mjs:187-192`; `languages/typescript/src/kernel/bootstrap/project.mjs:17-21`) | sql-data-access session opens; refused before any write | stderr diagnostic; no stdout in argv mode (`entry.mjs:484-485`) | 4 `PROJECTION_LIFECYCLE_NOT_OFFERED_BY_CARRIER:node` (`project.mjs:93-99`) |
| `help` / no arguments | `--help`/`-h` or no operands without `--stdin-envelope` (`entry.mjs:142-148`, `:403`; `KernelEntry.cs:293`) | stdout; sql-data-access and filesystem config when the vocabulary is reachable | declared scenario lines plus the option surface (`entry.mjs:84-103`; `KernelEntry.cs:110-134`) | 0 |
| `--stdin-envelope` | stdin envelope JSON, 8 MiB bound; no operands (`entry.mjs:143-147`; `KernelEntry.cs:283-291`) | all providers the carried scenario binds | result printed whole (`entry.mjs:464`; `KernelEntry.cs:706-707`); failure `{disposition:"failed", errorCode, error}` on stdout (`entry.mjs:481-482`) | 0; 2 protocol/input; 4 delivery/integrity |

## 5. Providers

Four indicators per provider: **Declared port**, **Declared mechanic**, **Declared provider
binding**, **Declared provider** (yes/no). A declared port today appears only as the
`platformCapabilityId` inside a per-language mechanic registry entry
(`kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json`); there is no
standalone port document, so the Port column records a standalone declared port.

| Provider | Port | Mechanic | Binding | Provider | Where declared | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| argv | no | no | no | no | — | entry physical boundary; every argv invocation (`entry.mjs:120-138`; `KernelEntry.cs:228-273`) |
| stdin | no | no | no | no | — | envelope, `--input -`, provision (`entry.mjs:230-241`, `:243-247`; `KernelEntry.cs:401-458`; `KernelProvision.cs:23-33`) |
| stdout | no | no | no | no | — | every delivered scenario; the declared display document is content, not a provider (`display-output.mjs:50-91`; `DisplayOutput.cs:331-353`) |
| stderr | no | no | no | no | — | observation, timing, diagnostics; the telemetry allowlist is data, not a provider (`entry.mjs:410-428`; `KernelEntry.cs:638-646`) |
| sql-data-access | no | yes | yes | yes | kernel registry + boot read rows | CLI boot reads run on the native read session; the declared provider serves capability reads (`data-access.mjs:94-122`; `DataAccess.cs:87-114`; `semantic-execution-graph-declared-read-provider.mjs:6-22`) |
| filesystem | no | yes | yes | yes | kernel registry | graph effects use the declared artifact store; install/switch/provision use entry code (`mechanic-registry.mjs:11-15`; `MechanicRegistry.cs:17-31`; `kernel-install.mjs:72-107`) |
| vault/credential | no | yes | yes | yes | kernel registry + estate profiles | connect and provision use the boot credential path; graph effects use the declared provider (`boot-credential.mjs:57-77`; `CredentialStore.cs:140-206`) |
| process | no | yes | yes | yes | kernel registry | graph effects use the declared bounded process; install/accept/provider add use entry code (`process-restriction.mjs:58-63`; `KernelInstaller.cs:314-343`) |
| clock | no | yes | yes | yes | kernel registry | graph effects use the declared `read-clock`; entry timing uses `CommandTimeline` (`platform-effect-mechanics.authority.v1.json:246-262`; `CommandTimeline.cs:22`) |

Reading the table: five providers already have declared mechanics, bindings, and providers, but
**none has a standalone declared port**, and the four CLI physical providers (`argv`, `stdin`,
`stdout`, `stderr`) have none of the four. Every "yes" above is a declaration in the kernel
registry, not an estate row.

## 6. Boundaries (provider bindings)

Format: scenario -> provider -> input shape -> output shape.

### 6.1 Shared bindings

- any declared scenario -> argv -> input `{argv: string[], options:{config?, input?, input-type?, display?, namespace?, as?, format?, query?, scenario?, workspace?, targets?, full-mechanics?, codegen-pattern?[], observation-altitude?[], trace?, json?, timeout?, help?}, positionals:[object, verb, ...operands]}` -> output `{values, positionals}` or `{values, envelope:true}` or `{values, verb, request, commandOperations}` (`entry.mjs:120-218`; `KernelEntry.cs:228-392`).
- any declared scenario -> stdin -> input `{bytes: utf8, bound: 8 MiB}` -> output `{envelope:{deliveryType, operation, request}}` or `{text}` for `--input -` (`entry.mjs:230-283`; `KernelEntry.cs:401-458`).
- any declared scenario -> sql-data-access session -> input `{connect, pinModel, sql, queryRowLimit}` -> output `{readQuery(statement, {input, rowLimit, retainObjects}) -> {snapshotId, projectionDigest, viewDefinitionDigest, queryDigest, resultDigest, rowLimit, truncated, rowCounts, disposition, recordsets}, sessionEvidence}` (`database-read-session.mjs:73-122`; `DatabaseReadSession.cs:209-301`).
- any declared scenario -> vault/credential -> input `{referenceName, vault:{storeLocator, maximumSecretBytes, realization}, sdaRoot}` -> output `{credential: string}` (`boot-credential.mjs:57-77`; `CredentialStore.cs:208-282`).
- any declared scenario -> filesystem config -> input `{path}` -> output `{configurationType:"sfx-database-memory-runtime.v1", sdaRoot, connectionCredentialReference, credentialVault:{locatorBindings, storeLocator, maximumSecretBytes, realization}, queryRowLimit, requestTimeoutMs}` (`runtime-configuration.mjs:58-73`; `RuntimeConfiguration.cs:58-90`).
- any declared scenario -> stdout -> input `{outcome, json, format?}` -> output bytes: canonical result or declared display document blocks `heading|field|lane|tree|list|display|line|blank` (`entry.mjs:461-470`; `display-output.mjs:50-91`; `KernelEntry.cs:706-733`; `DisplayOutput.cs:223-353`).
- any declared scenario -> stderr -> input `{event | timingRecord | error}` -> output `SFX_OBSERVATION <json>` or glyph line, or `SFX_TIMING <json>` under capture (`entry.mjs:410-428`; `display-output.mjs:137-155`; `KernelEntry.cs:638-646`; `CommandTimeline.cs:85`).

### 6.2 sql-data-access named reads

- every declared scenario and help -> `provider-authority` -> input `{authorityId:"sda-kernel-command-operations.v1"}` -> output `{content_bytes}` parsed to `{operations:{<key>:{object, verb?, subject?, subjectField?, query?, input?, inputType?, display?, observationAltitudes?, formats?, views?, reader?, readers?, readerInputProjection?, viewInputProjection?, execution?, stopWhen?, request?, scenario?}}, defaultView, defaultFormat}` (`command-carrier.mjs:22-41`; `CommandCarrier.cs:36-63`).
- every declared scenario -> `provider-authority` -> input `{authorityId:"sda-kernel-cli-invocation-contract.v1"}` -> output `{deliveryType, deliveryMembers, requestSchemaId, requestSchema, operationSchemaId, operationSchema, resolution, operationsAuthorityId, requestFields, inputTypes, observationAltitudes, defaultObservationAltitudes, traceObservationAltitudes, formatStyles, identityPatterns}` (`cli-invocation-contract.mjs:46-55`; document body `kernel/contracts/cli/cli-invocation-contract.v1.json`).
- running scenarios (`invoke`, `observe`, `compile`) -> `execution-delivery` -> input `{rowLimit:100, retainObjects:false}` -> output `{capabilityId, requestExpression, resultExpression, defaultTarget, providerId, snapshotId, projectionDigest, viewDefinitionDigest}` (`delivery-read.mjs:6-16`; `DeliveryRead.cs:16-43`).
- capability and reader resolution -> `capability-authority` -> input `{capabilityId, scenarioId?, namespaceId?, target?, includeDocuments?}` -> output `{scenario_id, namespace_id, graph_source, documents?, snapshotId, projectionDigest, viewDefinitionDigest}` (`authority-read.mjs:35-42`; `AuthorityRead.cs:50-64`).
- capability and reader resolution -> `capability-closure` -> input `{capabilityId, scenarioId, namespaceId?}` -> output rows `{downstream_scenario_id, owning_capability_id}` (`authority-read.mjs:43`; `AuthorityRead.cs:65`).
- capability and reader resolution -> `mechanic-definitions` -> input `{capabilityId, scenarioId, namespaceId?}` -> output declared mechanic rows (`authority-read.mjs:45`; `AuthorityRead.cs:69-70`).
- `resolution:"requirements"` callers only -> `scenario-resolver-map` -> input selection -> output resolution rows (`authority-read.mjs:44`; `AuthorityRead.cs:66-68`).
- observe under `SIDEFX_OBSERVE=1` -> capability `read-observation-telemetry-authority` -> input `{contractId:"observation-telemetry-request.v1"}` -> output the telemetry allowlist document (`entry.mjs:334-346`; `KernelEntry.cs:528-553`).
- observe with a materialized overlay -> capability `read-observation-projection` -> input `{contractId:"observation-projection-request.v1", payload:{capabilityId, scenarioId, graphId, canonicalGraphDigest, observedPathDigest, plan, scenarios, executionAuthorities, cellTestimony, edgeTestimony}}` -> output `{overlay, story}` (`command-carrier.mjs:669-691`; `InvocationBoot.cs:280-341`).
- reader scenarios (`circuit`, `list`, `find`, `reveal`) -> the row's declared reader capability (`read-capability-circuit`, `list-capabilities`, `read-capability-meaning`, `read-retained-publication`) -> input built from the row: `{subjectField: request.subject, query?, namespaceId?, scenarioId?, input?, viewId?, ...readerInputProjection, ...viewInputProjection[view]}` -> output the reader's declared result, surfaced as the scenario result (`command-carrier.mjs:99-115`, `:522-547`; `CommandCarrier.cs:373-387`).
- `provider set` -> reader `author-provider-configuration-change` -> input a `provider-binding-change.v1` document -> output `{disposition, endpointAuthorityDigest, findings, change}` (`provider-add.mjs:150-157`, `:200-216`).
- `kernel acceptance-suite` -> installed kernel's declared suite read -> input `{object:"kernel", verb:"acceptance-suite"}` -> output `sfx-kernel-acceptance-suite.v1` (`command-envelope.sej.v1.json:198-209`; `kernel-acceptance.mjs:102-124`; `KernelAcceptance.cs:186-208`).

### 6.3 Running the selected capability

- `invoke`, `observe`, `compile`, and reader scenarios -> capability `run-declared-graph` -> input `{capabilityId:"run-declared-graph", graphSource:{input, executionAuthorities, interfaceAuthority, semanticTransformations?, scenarios?, contractAuthorities?}, context:{sdaRoot, credentialVault, spawnDeclared?, readQuery, readAuthority, onObservation, onTestimony?, onState, effectContextOverrides, deliveryTarget?}, stopWhen?}` -> output running state or outcome `{canonicalGraph, canonicalGraphDigest, outcome?, cellTestimony?, edgeTestimony?, observedPathDigest?}`, `{disposition:"failed", code:"CELL_EXECUTION_FAILED"}` on failure (`command-carrier.mjs:536-547`, `:616-633`; `declared-operation-carrier.mjs:57-100`).
- inside a running capability -> sql-data-access declared reads -> input `{configuration:{statement, resultColumn?}, input}` -> output `{outcomeValue}`; empty or multi-row -> `DECLARED_READ_AUTHORITY_NOT_COHERENT` (`semantic-execution-graph-declared-read-provider.mjs:6-22`).
- inside a running capability -> process -> input `{file, args, options:{shell:false, cwd:sdaRoot}}` -> output child plus evidence `{executable, argumentsDigest, cwd}` (`process-restriction.mjs:58-63`; `platform-effect-mechanics.authority.v1.json:230-245`).
- inside a running capability -> vault/credential -> input `{configuration:{operation, allowedReferenceNames, referencePolicy}, payload:{credentialReference, invocationIdentity, requestingCapabilityId, endpointAuthorityDigest, effectScope}}` -> output evidence `{disposition, opaqueBindingId, referenceName, effectScope, expiresAt, nonDisclosureVerified, realization}` (`semantic-execution-graph-effect-provider.mjs:15`; `secret-vault-provider.mjs:175-251`; `CredentialStore.cs:208-282`).
- inside a running capability -> clock -> input the effect context -> output `{timestamp}`; and the bounded process, filesystem artifact, and other declared effects each bind their own provider (`platform-effect-mechanics.authority.v1.json:230-262`; `node-mechanic-registry.authority.v1.json:252-256`; `MechanicRegistry.cs:93-141`).

### 6.4 Direct-scenario bindings

- `install` -> filesystem + process -> input source tree/estate/output options -> output manifest `sfx-kernel-install-manifest.v1` and receipt `sfx-kernel-install-receipt.v1` (`kernel-install.mjs:499-575`; `KernelInstaller.cs:152-197`, `:446-465`).
- `verify` -> filesystem -> input `{installRoot, manifest?}` -> output `{status:"VERIFIED", installRoot, manifestPath, manifest, artifactDigest, manifestDigest}` (`kernel-install.mjs:852-859`; `KernelInstallCommand.cs:101-109`).
- `switch` -> filesystem read/write -> input `{estate, manifest?|installRoot?, deliveries?}` -> output rewritten `sfx.config.json` deliveries plus the summary (`kernel-install.mjs:639-666`; `EstateSwitch.cs:18-77`).
- `provision` -> stdin + filesystem + vault/credential store -> input `{options} + secret` -> output `{status:"PROVISIONED", referenceName, entryId, storedAt, realization, vaultLocator, replacement}` (`kernel-install.mjs:718-793`; `KernelProvision.cs:47-142`).
- `accept` -> filesystem + process + vault/credential -> input suite document or install root suite file -> output receipt `sfx-kernel-acceptance.v1` plus the invocation rows (`kernel-acceptance.mjs:102-201`; `KernelAcceptance.cs:142-172`).
- `provider add`/`provider update` -> process + filesystem + sql-data-access -> input `provider-binding-change.v1` -> output stage report and disposition (`provider-add.mjs:125-333`; `ProviderAddCommand.cs:98-189`).

## 7. Node and C# differences

- `provider update` exists only in C# (`ProviderUpdateCommand.cs:22-65`); Node's `provider add` is the only provider scenario (`provider-add.mjs:66-94`).
- `capability project` exists only in Node, and refuses with `PROJECTION_LIFECYCLE_NOT_OFFERED_BY_CARRIER:node` because the projector was removed (`project.mjs:93-99`).
- C# re-executes under a selected process-isolation profile (`off|low-integrity|appcontainer`) before the carrier (`KernelEntry.cs:188-199`; `ProcessIsolation.cs:137-160`); Node restricts the in-process memory profile instead (`entry.mjs:347-349`; `process-restriction.mjs:28-64`).
- C# `accept` also resolves the suite from the installed kernel via the `kernelAcceptanceSuite` envelope (`KernelAcceptance.cs:186-208`); Node accepts a document, the install-root suite file, or the installed kernel read (`kernel-acceptance.mjs:102-124`).
- Both advertise exit 3 ("not offered by the estate") but neither returns it; carrier refusals surface as exit 4 in both homes (`entry.mjs:77`; `KernelEntry.cs:100-101`).
- Node's `provider add` parses `--json` but always prints pretty JSON (`provider-add.mjs:72`, `:333`); C# prints its report the same way (`ProviderAddCommand.cs:80`).

---

## 8. Provider migration tracking and the argv pilot
Strategy: every provider moves through four lanes, in dependency order. One provider completes all
four lanes first; the pattern is recorded and reused, then becomes a declared capability of its own.

```text
lane 1 declared port → lane 2 declared mechanic → lane 3 declared provider binding → lane 4 declared provider
```

### 8.1 argv provider card

**Current state:** port no, mechanic no, binding no, provider no. argv is the entry's physical
boundary (`entry.mjs:120-138`, `:491-502`; `KernelEntry.cs:161`, `:228-273`).

**Input and output shapes to declare**

- input shape: `{}` (physical invocation; the read takes no declared input).
- output shape: `{arguments: [string]}` — the command arguments after the program name, exactly as
  each entry slices them today (`process.argv.slice(2)` Node; `args` C#).

**Lane 1 — declared port**

- Declare `sda-argv-reading-port.v1` with the contract pair `mechanic:read-argv:input.v1` /
  `mechanic:read-argv:outcome.v1`.
- Where: the per-language mechanic registry entries (`platformCapabilityId`), since no standalone
  port document convention exists today.
- Exit: node and csharp registries reference the port; the loader admits it.

**Lane 2 — declared mechanic**

- Declare `read-argv` in `kernel/semantic-authority/consumer/platform-effect-mechanics.authority.v1.json`:
  meaning, input/output contract ids, `determinism: deterministic`, effect classification (host
  observation), `nativeFloor: true`, source profiles.
- Conformance nuance: a physical read cannot have fixed value vectors (the host's arguments vary).
  Its proof is the declared shape pair plus a live invocation, not an outcome vector. The skill must
  say this once for every physical provider.
- Exit: the authority admits the entry; dependent registry digests are re-pinned in the same commit.

**Lane 3 — declared provider binding**

- Bind the port to each language's provider profile/registration in the per-language registry.
- Exit: both registries resolve the same port to their provider binding; a language that cannot load
  its provider refuses rather than reimplementing.

**Lane 4 — declared provider**

- The provider body is the native call only: Node `process.argv.slice(2)`; C# the entry `args`.
  No scenario-specific parsing beyond this boundary.
- Exit: an argv invocation in both homes produces the same declared output shape; the transfer to
  scenario selection is identical; live invocation proof retained.

**Reuse test:** the second pilot (`clock` or `execute-bounded-process`) must complete with **zero
changes to lanes 1–2** and only lane 3/4 deltas. That is the evidence the pattern reuses, not just
that one provider moved.

**What argv is not:** `--stdin-envelope` and `--input -` are the stdin provider and are not covered
by this card.

## 9. What this inventory reveals for fully declaring the CLI

The goal: the CLI becomes a declared capability in the estate, projected to every conforming
language without rewrite. The table is the starting gap map.

1. **Scenario identity is half-declared.** 13 scenarios already exist as rows; 8 exist only as
   entry branches. The gap is not "nothing is declared"; it is that the CLI's own scenario set is
   split between one declared row store and code branches that are declared nowhere.
2. **A declared row is not a declared behavior.** The row carries presence, identity, options,
   delivery path (`execution`, `reader`/`readers`, `views`, `formats`, `stopWhen`, declared
   request), and some input shaping (`readerInputProjection`, `viewInputProjection`). The behavior
   is the selected capability's own declared scenarios and providers. Declaring the CLI therefore
   means declaring the CLI's own interpretation steps as scenarios with provider bindings, not
   adding more fields to the scenario row.
3. **Every boundary is already provider-shaped.** argv/stdin, sql-data-access, filesystem,
   vault/credential, process, stdout, stderr, clock. A declared CLI capability binds the same
   providers; the bindings missing today are the CLI-level ones: argv to scenario input, scenario
   row to capability run, result to stdout/stderr.
4. **The 8 entry-branch scenarios are three different classes, each with a different move.**
   - resolver bootstrap (`install`, `verify`, `switch`, `provision`, `accept`, `provider
     add`/`update`): legitimately resolver(0); declare their input/output shapes as provider
     bindings and keep the branch, or re-admit them as installed-kernel scenarios over the
     filesystem, vault, and process providers where that is not circular.
   - removed projector (`project`): retire it or re-declare a projection lifecycle; do not declare
     the current refusal.
   - entry surface (`help`): derive from declared rows; not an estate scenario.
5. **Cross-language divergence is concealed by the Node/C# columns.** Node-only `project`,
   C#-only `provider update`, different install process providers (`tsc` vs `dotnet publish`),
   different isolation, different acceptance-suite resolution, and the dead exit 3. For projection
   without rewrite these must be reduced to provider differences (process, vault, isolation) or
   declared once as rows every language serves — not left as language branches.
6. **Internal recursion is hidden.** `accept` spawns the entry with an envelope; `provider add`
   spawns the lifecycle runner. Those are provider bindings from the CLI capability to itself;
   declaring the CLI must declare that loop.
7. **The shapes of the entry-branch scenarios are declared nowhere.** The `install`/`verify`/
   `switch`/`provision`/`accept` outputs and the `provider add` stage report exist only in code.
   Full declaration requires them as declared scenarios with input/output shapes.
8. **Interpretation debt hides inside "handled by carrier".** Option admission, scenario
   selection, input binding, reader dispatch, display, and testimony shaping are all code in the
   carrier. That is the material to declare next; the CLI invocation document and the
   command-pipeline/command-binding authorities are its first pieces.

**Decisions this forces:** classify the 8 (bootstrap vs projector vs surface); declare the CLI
interpretation scenarios and their provider bindings; unify the Node/C# scenario sets and move the
remainder into provider bindings; declare the self-recursive provider bindings; and retire or
re-declare `project` and `help` deliberately.




