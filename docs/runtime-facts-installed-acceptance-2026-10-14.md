# Runtime-facts installed-kernel live acceptance (Lane K8)

Corpus date 2026-10-14; run 2026-10-15 (UTC). Lane K8 built and installed the
current working tree as the live C# kernel, switched the estate's staging
delivery through the documented installer mechanism, and drove the
runtime-facts behavior end-to-end against the installed executable. Acceptance
items are `sfx-embody/docs/request-sda-estate-observability-runtime-facts.md`
section 8; the implementation state proven here is
`docs/runtime-facts-parity-2026-10-14.md`.

Result summary:

| Item | Result |
| --- | --- |
| Install current tree as live kernel, receipt + manifest retained | PASS |
| Estate switch via the documented `switch` mechanism, minimal diff, rollback recorded | PASS |
| (a) One scenario end-to-end through the live lane; facts + flat ingress members | PASS |
| (b) Two independent captured surfaces | API surface PASS; direct CLI surface retains the envelope facts but authors **no** `execution-ingress.v1` block (finding, §4.2) - PARTIAL |
| (c) Two concurrent invocations are two distinct instances, each counted once | PASS |
| (d) Trusted-context fail-closed with a fabricated unsealed context | PASS |
| (e) `read-observation-telemetry-authority` re-read: 58 fields, eleven new members | PASS |
| (f) Nested request-named invocation: admission + distinct child root | PASS |

No runtime, language tree, service, kernel or estate file was edited to produce
this document except the estate delivery switch itself (§2). No git commits.

## 1. Build and install

Source tree: `C:\lab\repos\scenario-driven-architecture`, HEAD
`e2910eba0912fc7984af455164e51d4505c61432` with the runtime-facts working set
uncommitted (`languages/csharp` bootstrap + tests, `kernel/semantic-authority`
additions, `services/sda-api`, interfaces/schemas - per `git status`).

Command (documented C# install flow; `KernelInstallCommand` help,
`kernel/architecture-achieved` §8.2; `--estate` supplies the declared vault
references at `config/kernel-vault-references.json`, `--allow-dirty` admits the
working tree and records `sourceState: working-tree`):

```
dotnet run --project languages/csharp/src/ScenarioKernel/ScenarioKernel.csproj -- install `
  --rid win-x64 --output-dir "$env:LOCALAPPDATA\sfx\kernel" `
  --source-root C:\lab\repos\scenario-driven-architecture `
  --kernel-language csharp --estate C:\lab\repos\sfx-embody --allow-dirty
```

Observed (exit 0):

- `status: INSTALLED` (a new digest-named root; the installer fails closed on an
  existing digest, so nothing was overwritten)
- install root / install directory digest:
  `%LOCALAPPDATA%\sfx\kernel\f06243a52a7c76f006726df5a3185402a44969ca0840f6809ccc70c2defb9b50`
- `artifactDigest`: `sha256:f06243a52a7c76f006726df5a3185402a44969ca0840f6809ccc70c2defb9b50`
- `manifestDigest`: `sha256:8d762ffd21543059be964b83dff6a794a5f1869ba7c6088d6d939f1dc3f40820`
- `sdaRevision`: `e2910eba0912fc7984af455164e51d4505c61432`, `sourceState: working-tree`

Receipt identity (retained at
`<installRoot>\kernel-install-receipt.json`; manifest at
`<installRoot>\kernel-install-manifest.json`):

```json
{"receiptType":"sfx-kernel-install-receipt.v1","status":"INSTALLED","rid":"win-x64",
 "kernelLanguage":"csharp","entryPoint":"KernelEntry.exe",
 "manifestDigest":"sha256:8d762ffd21543059be964b83dff6a794a5f1869ba7c6088d6d939f1dc3f40820",
 "artifactDigest":"sha256:f06243a52a7c76f006726df5a3185402a44969ca0840f6809ccc70c2defb9b50",
 "sdaRevision":"e2910eba0912fc7984af455164e51d4505c61432","sourceState":"working-tree",
 "installRoot":"C:\\Users\\Sidney Jones\\AppData\\Local\\sfx\\kernel\\f06243a52a7c76f006726df5a3185402a44969ca0840f6809ccc70c2defb9b50",
 "verified":true,"observationChannelStatus":"OFFERED","vaultRealizationStatus":"OBSERVED",
 "publishedAt":"2026-10-15T07:30:06.6937125+00:00"}
```

Installed-entry verification (exit 0):

```
& "<installRoot>\KernelEntry.exe" verify --install-root "<installRoot>"
-> {"status":"VERIFIED", ... "artifactDigest":"sha256:f06243a5...b9b50",
    "manifestDigest":"sha256:8d762ffd...40820"}
```

**Previous install intact.** `%LOCALAPPDATA%\sfx\kernel\10b4c98f86b7ef4bfa4bb51f37f337e09ec553780ddcae8813b9de716dae9a95\KernelEntry.exe`
still present (entry mtime 2026-10-11), manifest digest
`sha256:d21b62fb7c96ce445a6be3b10169a714d182eb043d1651d04e7df501cc69bee8`,
revision `9bc6867f...`, `sourceState: clean`. It was not modified or removed.

## 2. Estate switch (documented mechanism only)

The switch was performed by the installed entry's declared `switch` verb
(`EstateSwitch`) - not by hand-editing. Only the staging delivery
(`database-memory`) was named:

```
& "<installRoot>\KernelEntry.exe" switch --estate C:\lab\repos\sfx-embody `
  --manifest "<installRoot>\kernel-install-manifest.json" --deliveries database-memory
```

Observed (exit 0): `deliveries:["database-memory"]`, `manifestDigest
sha256:8d762ffd...40820`, `command <installRoot>\KernelEntry.exe`,
`args ["--stdin-envelope","--config","kernel-host.json"]`. Exact config diff
(`git -C C:\lab\repos\sfx-embody diff -- sfx.config.json`):

```diff
   "deliveries": {
     "database-memory": {
       "type": "process",
-      "command": "C:\\Users\\Sidney Jones\\AppData\\Local\\sfx\\kernel\\10b4c98f86b7ef4bfa4bb51f37f337e09ec553780ddcae8813b9de716dae9a95\\KernelEntry.exe",
-      "cwd": "C:\\Users\\Sidney Jones\\AppData\\Local\\sfx\\kernel\\10b4c98f86b7ef4bfa4bb51f37f337e09ec553780ddcae8813b9de716dae9a95",
+      "command": "C:\\Users\\Sidney Jones\\AppData\\Local\\sfx\\kernel\\f06243a52a7c76f006726df5a3185402a44969ca0840f6809ccc70c2defb9b50\\KernelEntry.exe",
+      "cwd": "C:\\Users\\Sidney Jones\\AppData\\Local\\sfx\\kernel\\f06243a52a7c76f006726df5a3185402a44969ca0840f6809ccc70c2defb9b50",
       "args": [
```

No other member changed. `database-projection` still selects the previous
digest (deliberately untouched; only the staging delivery was in scope).
File hash before `07FB93D7B1F57E0B024633DD152099532BA114CF0B49E9BC02B953787D65E8FA`,
after `8A9513502F936F7FB47820A4E739BC1C2FF747981F9486066729AC33CF1764F5`.

**Rollback instruction.** Restore `deliveries.database-memory.command` and
`deliveries.database-memory.cwd` to
`C:\Users\Sidney Jones\AppData\Local\sfx\kernel\10b4c98f86b7ef4bfa4bb51f37f337e09ec553780ddcae8813b9de716dae9a95`
(the pre-switch digest path; manifest `sha256:d21b62fb...`), or re-run
`KernelEntry.exe switch --estate C:\lab\repos\sfx-embody --install-root
%LOCALAPPDATA%\sfx\kernel --deliveries database-memory` after making the
previous root the intended selection. `args` never changed.

## 3. Live lane

The installed kernel executes on this host only through the estate delivery, so
the live lane was the local `services\sda-api` host (working-tree build),
started against the switched estate:

```
# rebuild the host from the working tree
& "C:\Program Files\nodejs\npm.cmd" run build        # workdir services\sda-api, exit 0
# start
SDA_ESTATE_DIR=C:\lab\repos\sfx-embody
SDA_API_TOKEN=<ephemeral local token>  (client ref: client:bearer:d133184acbbd8df0af6e8bf70b49396e)
node dist/src/main.js                                # 127.0.0.1:8799
-> {"event":"sda-api-host-started","endpoint":"http://127.0.0.1:8799",
    "estateDir":"C:\\lab\\repos\\sfx-embody",
    "cli":"...\\f06243a52a7c76f006726df5a3185402a44969ca0840f6809ccc70c2defb9b50\\KernelEntry.exe --config kernel-host.json"}
```

Client calls used the installed `sfx-api` with `--endpoint http://127.0.0.1:8799
--auth machine`; the configured profile endpoint (the remote staging service)
cannot exercise a locally installed kernel, so the endpoint override names the
local lane. Environment note: the first live run observed a cold Azure SQL
resume (~3.9 min from `run.started` to testimony; subsequent runs were fast).
The lane host was stopped after the reads below; run retention is its
in-memory buffer plus the `--trace` NDJSON files under
`%LOCALAPPDATA%\sfx\api-client\traces\` (`--trace` is the client's documented
retention surface).

## 4. Acceptance items

### 4.1 (a) One scenario end-to-end, facts and flat ingress members

```
sfx-api capability observe say-hello-world --input "{}" --trace --json `
  --auth machine --endpoint http://127.0.0.1:8799
-> Run 45e380b1-ae48-45ac-b33e-5df844ab9574, exit 0
```

Read back:

```
sfx-api run 45e380b1-ae48-45ac-b33e-5df844ab9574 --json --auth machine --endpoint http://127.0.0.1:8799
-> {"contractId":"hello-world-greeting.v1","payload":{"message":"Hello, World!"}}

sfx-api run 45e380b1-ae48-45ac-b33e-5df844ab9574 --events --auth machine --endpoint http://127.0.0.1:8799
-> state=completed exitCode=0 events=26
```

`run.admitted` admission payload (cursor 1) - the six
`execution-ingress.v1` members ride flat, no nested `capture` member:

```json
{"kind":"admission","object":"capability","operation":"observe","subject":"say-hello-world",
 "surface":"sda-api.v1:admit-run",
 "receiptRef":"urn:sda-api:run-event:45e380b1-ae48-45ac-b33e-5df844ab9574:1",
 "authenticatedClientRef":"client:bearer:d133184acbbd8df0af6e8bf70b49396e",
 "classification":"AUTHORITATIVE_CAPTURE",
 "classificationBasis":"the ingress authenticated the client at the declared surface sda-api.v1:admit-run",
 "callerSuppliedLabel":null}
```

(Checked: the admission payload has no `capture` member.)

Observed facts carry `kind`, `occurredAt` and `rootExecutionId`:

- graph capture (cursor 8, top level): `kind=graph.captured`,
  `occurredAt=2026-10-15T07:43:46.859Z`,
  `rootExecutionId=execution:graph:say-hello-world`,
  payload `kind=activity`, `canonicalGraphDigest sha256:8b859397...4931`;
- cell testimony (cursor 9): event `kind=observation`,
  `occurredAt=2026-10-15T07:43:46.864Z`,
  `rootExecutionId=execution:graph:say-hello-world`; payload
  `kind=testimony`, `testimonyType=cell-execution-testimony.v1`;
- edge testimony carries `kind=testimony` and `occurredAt`; edge records are
  keyed by `sourceCellExecutionId` (no `rootExecutionId` member in the kernel's
  declared edge schema - parentage is the source cell execution).

### 4.2 (b) Two independent captured surfaces - PARTIAL

**API-submitted run (PASS).** 4.1: the admission at the authorized admit-run
ingress carries `AUTHORITATIVE_CAPTURE` from the captured bearer client;
classification and basis are authored from the capture, never inferred from the
endpoint or any caller claim.

**Direct CLI/observe run (finding).** Driven two ways from the switched
selection:

```
# estate operator surface (reads sfx.config.json from the estate cwd)
sfx capability observe say-hello-world --input "{}" --json
-> {"contractId":"hello-world-greeting.v1","payload":{"message":"Hello, World!"}}  exit 0
   (stderr receipt: SFX_OBSERVATION_DELIVERY_INCOMPLETE, delivered 0 / failed 203 /
    drain deadline - the declared 8787 sink is not running on this host)

# installed entry driven directly, observation channel captured
cmd /c ""<installRoot>\KernelEntry.exe" --config kernel-host.json capability observe `
  say-hello-world --input "{}" --input-type json --json 2> <stderr log>"
-> {"contractId":"hello-world-greeting.v1","payload":{"message":"Hello, World!"}}  exit 0
```

The direct CLI run retains the envelope members the producer holds - 14
`SFX_OBSERVATION` records; 3 carry `kind`/`occurredAt` (the
`execution-graph-captured.v1` fact `kind=activity`,
`rootExecutionId=execution:graph:say-hello-world`; `cell-execution-testimony.v1`
and `edge-execution-testimony.v1` facts `kind=testimony`), e.g. bounded:

```json
{"testimonyType":"cell-execution-testimony.v1","observedAt":"2026-10-15T07:45:44.266Z",
 "cellExecutionId":"execution:graph:say-hello-world:cell:mechanic:say-hello-world.operation.1:1",
 "rootExecutionId":"execution:graph:say-hello-world", ... "disposition":"completed"}
```

It authors **no** `execution-ingress.v1` block: of the 14 records, 0 carry any
of `surface`, `receiptRef`, `authenticatedClientRef`, `classification`,
`classificationBasis`, `callerSuppliedLabel`. This is consistent with the
parity record: R3 producer-side capture is UNREGISTERED in all three producers
(`runtime-facts-parity-2026-10-14.md` §1 R3, open item 6); the only live
capture seam is the host admit-run ingress. There is therefore no second
captured surface in this environment whose run retains an ingress block - the
operator-CLI surface does not capture, and the estate observation sink that
would receive those records is not running. Recorded as an acceptance finding,
not fabricated: the item's "each retains its execution-ingress.v1 block" holds
for the API surface only.

### 4.3 (c) Two concurrent invocations are two distinct instances

Two simultaneous submissions through the lane (parallel client jobs):

```
sfx-api capability observe say-hello-world --input '{}' --json --auth machine --endpoint http://127.0.0.1:8799   (x2, concurrent)
-> Run 2296e21c-3768-49dd-9a9c-1442d4a36f74
-> Run 34c64acc-2263-4a5a-94cc-ecc83fa69bba
```

Read back (each independently; each `sfx-api run <id> --json` returned
`{"contractId":"hello-world-greeting.v1","payload":{"message":"Hello, World!"}}`):

| runId | state | exitCode | admissionRef | rootExecutionId | admission events | exit events |
| --- | --- | --- | --- | --- | --- | --- |
| 2296e21c-3768-49dd-9a9c-1442d4a36f74 | completed | 0 | urn:sda-api:run-event:2296e21c-...:1 | execution:graph:say-hello-world | 1 | 1 |
| 34c64acc-2263-4a5a-94cc-ecc83fa69bba | completed | 0 | urn:sda-api:run-event:34c64acc-...:1 | execution:graph:say-hello-world | 1 | 1 |

Two distinct run identities, each with its own admission and its own retained
graph projection, each admitted once - never merged by capability identity.
(The root string is the capability's declared default root on both runs; the
instance identity is the `(runId, rootExecutionId)` pair, and the first runs
that saw `--trace`/`--events` retained each their own full fact stream.)

### 4.4 (d) Trusted-context fail-closed

A closed `sfx-command-delivery.v1` envelope was driven into the installed entry
directly, carrying a fabricated (unsealed) `trustedContext` whose seal is a
64-zero placeholder, with no channel material provisioned
(`SDA_TRUSTED_INVOCATION_CHANNEL_KEY` absent):

```
cmd /c ""<installRoot>\KernelEntry.exe" --stdin-envelope --config kernel-host.json `
  < forged-envelope.json 2> <stderr log>"
-> {"disposition":"failed","errorCode":"TRUSTED_CONTEXT_INVALID",
    "error":{"code":"TRUSTED_CONTEXT_INVALID","message":"TRUSTED_CONTEXT_INVALID"}}
   exit 4
```

The refusal is the declared code (`TRUSTED_CONTEXT_INVALID`;
`TRUSTED_CONTEXT_MISSING` is the no-context case). Before any effect: the
observation channel shows only
`readExecutionDelivery` and `readAuthority` completed, then `session-teardown` -
no `executeDeclaredGraph` phase, no testimony, no provider call. The context
was refused at the boot gate (`InvocationBoot` verifies before any operation).

### 4.5 (e) Telemetry authority re-read: 58 fields, eleven new members

```
sfx-api capability observe read-observation-telemetry-authority `
  --input '{"contractId":"observation-telemetry-request.v1"}' --json `
  --auth machine --endpoint http://127.0.0.1:8799
-> Run fd87a7f1-b787-45e9-b61c-504085c06fbf, exit 0
```

Returned `authorityType: observation-telemetry-authority.v1`,
`observationFields` count **58**; `entryFields` unchanged
(`status,text,note,admission,timing`). Eleven new members all present:
`kind`, `occurredAt`, `admissionRef`, `authorityRevision`, `correlationRef` and
`surface`, `receiptRef`, `authenticatedClientRef`, `classification`,
`classificationBasis`, `callerSuppliedLabel`.

Corroboration on the configured staging profile - the install-lane verification
run named by the task is retained and reads back the same document:

```
sfx-api run 995241ef-e189-49a2-bc2d-683c1b861dca --json --auth machine
-> {"authorityType":"observation-telemetry-authority.v1", ... same 58 observationFields,
    the eleven new members at the end ...}
```

### 4.6 (f) Nested request-named invocation

```
sfx-api capability observe request-capability-from-objective-v3 `
  --input "What's Microsoft's market price today?" --trace --json `
  --auth machine --endpoint http://127.0.0.1:8799
-> Run 28085bae-e16b-48e2-bbae-a56ebe29c541, exit 0
```

The objective was refused with `NEEDS_INPUT` (the model did not accept the
input as complete), but the request-named child was still admitted and
captured. `nested-capability-invocation.v1` admission on the run lane:

```json
{"observationType":"nested-capability-invocation.v1","kind":"admission",
 "occurredAt":"2026-10-15T07:47:45.865Z",
 "rootExecutionId":"nested:execution:graph:request-capability-from-objective-v3:cell:mechanic:request-capability-from-objective-v3.invoke:1",
 "parentRootExecutionId":"execution:graph:request-capability-from-objective-v3",
 "capabilityId":"refuse-objective-capability-request","namespaceId":"sidefx:capabilities",
 "invokingCellId":"cell:mechanic:request-capability-from-objective-v3.invoke",
 "invokingCellExecutionId":"execution:graph:request-capability-from-objective-v3:cell:mechanic:request-capability-from-objective-v3.invoke:1"}
```

eventId `urn:sda-api:run-event:28085bae-e16b-48e2-bbae-a56ebe29c541:1601`,
cursor 1601, admissionRef the same URN (the child's own admission). The run
resource retains one graph per root - the parent graph
`graph:request-capability-from-objective-v3` and the distinct child graph
`graph:refuse-objective-capability-request`
(`sha256:f4f51cd37d815b63f2326739583affd0cfb3b00cfa04b1ee8b55cf3ae0759684`)
under the child root above.

## 5. Findings and anything not demonstrated

1. **(b) CLI-surface ingress capture is missing, as the parity record says.**
   The direct CLI/observe surface retains producer envelope members but no
   `execution-ingress.v1` block; the single live captured surface is the host
   admit-run ingress. Producer-side R3 remains the open unit the parity report
   already names; a second captured surface requires that seam (or an estate
   capture at the operator surface).
2. **The estate observation sink was not running** (`http://localhost:8787/events`),
   so the operator surface reported `SFX_OBSERVATION_DELIVERY_INCOMPLETE`
   (delivered 0 / failed 203 / drain deadline). This is the recorded launcher
   shutdown-under-a-stalled-collector limit, not a kernel fact loss; nothing was
   changed in `sfx.config.json`'s `observability` section.
3. **Local-lane retention is in-memory.** The run ids above were read back from
   the running host before it was stopped; the API client `--trace` NDJSON
   files (`%LOCALAPPDATA%\sfx\api-client\traces\`) and this document retain the
   observed payloads. There is no platform-side store for local-lane runs in
   this environment (the estate store is the DAL owner's tracked work).
4. **One malformed attempt excluded:** an early `read-observation-telemetry-authority`
   submission was admitted as run
   `9b2107a8-6692-4709-a958-08af6286060a` and failed input parsing
   (`CAPABILITY_INPUT_JSON_REJECTED`) because of a shell quoting error in the
   input argument; it was re-driven correctly (4.5) and is not acceptance
   evidence.
5. **Environment notes:** PowerShell 5.1 truncates native stderr redirected with
   `2>` (kernel observation lines were cut at ~119 chars); the direct CLI
   captures used `cmd /c` redirection per the estate's documented workaround.
   The first live run waited ~3.9 minutes on a cold Azure SQL resume; later runs
   were seconds. The staging-profile `sfx-api` wrapper's own
   `$ErrorActionPreference='Stop'` surfaces native stderr as terminating script
   errors in some shells; the direct client invocation above is the same
   installed client with argv carried intact.
6. **Not attempted (out of scope per the request):** aggregation, the consumer
   estate store, platform rendering, and the R4 correlation capture (no
   evidence-backed carrier exists - parity §2 R4).

## 6. Ground truth commands (no databases were written)

Install/verify/switch commands in §1-§2; lane start in §3; acceptance commands
in §4. Dispositions:

- The installed kernel was built from the working tree
  (`sdaRevision e2910eb`, `sourceState working-tree`); its source state is
  recorded in the manifest and receipt, which remain in the install root.
- Acceptance invoked only declared capabilities (`say-hello-world`,
  `read-observation-telemetry-authority`,
  `request-capability-from-objective-v3`) through the live lane - read/invoke
  only; the objective run's own refusal was the capability's declared
  disposition.
- The estate edit is the two-line `database-memory` delivery switch (§2);
  rollback instruction recorded there. No other estate field was touched.
