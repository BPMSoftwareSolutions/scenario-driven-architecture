# Request — no released credential on the observation channel

Cross-language request for [issue #2](https://github.com/BPMSoftwareSolutions/scenario-driven-architecture/issues/2):
cell execution testimony discloses vault credentials in `inputShape` and `outcomeShape` payloads.

Date: 2026-11-02. Status: approved 2026-11-02 (rules C1–C7); implemented in all three languages (section 10). No
database changes.

Owners:
- SDA language maintainers. csharp is the live kernel; node and python complete parity.
- The host classifies its own credential-releasing providers (section 5). That is host data, not SDA
  work.

Source citations are at SDA revision `aa32214`.

## 1. Boundary

| Concern | Owner | Classification (ADR-0019 §6) |
| --- | --- | --- |
| Which provider results carry a credential, and at which members | The provider's owner, in its registry entry | declared (1); the profile schema owns observation classification (ADR-0019 §2) |
| Recognizing a released credential when a classified provider returns it | Kernel resolver, at the dispatch it already performs | resolver (0) |
| Keeping every released credential, and every value containing one, off the observation channel | Kernel, at its observation boundary | resolver (0) |
| Storing, releasing and rotating credentials | Host | host/consumer |

No provider, capability, port or credential identity enters runtime code. The kernel learns which
values are credentials only from declared classification and from its own credential boundary.

## 2. Evidence

**How a credential reaches the channel.** The kernel attaches each cell's full input and outcome to
the observed copy of its testimony (`SemanticExecutionGraphScheduler.cs:1351-1370`, `ObserveTestimony`
and `AttachShapes`).
- Only provider and physical altitudes, or values carrying effect-evidence markers, are projected to
  redacted evidence (`SafeShapePayload`, `:1372-1389`).
- Mechanic and scenario cells keep the whole payload.
- The declared telemetry filter keeps declared shape members and strips declared denied member
  names (`KernelObservation.cs:65-111`). It has no notion of a secret value. A payload over the bound
  becomes `payloadRef {digest, byteLength}`, a digest computed over the unredacted payload.

So a released credential travels in every mechanic- or scenario-altitude cell that receives it, and in
every value built from it, such as `headerValue` and `dataSource.connection`.

**Where the plaintext comes from.** It doesn't come from the kernel's own credential boundary.
`CredentialStore.ApplyCredential` keeps the credential behind an opaque binding (`CREDENTIAL_BOUND`,
`CredentialStore.cs:236-313`).
- The estate's `read-vault-credential.open` operation binds port `read-vault-credential-open`
  (port version 19666) to `sfx-vault-reference-open-port.v1`, with
  `configuration {providerId: sfx-vault-secret-service-reference, dependency: sidefx:dependencies/sfx-vault-secret-service}`.
- No SDA registry names that platform capability, and no kernel code handles `dependency`. It
  resolves through a host provider-authority `eventPorts` entry (`MechanicRegistry.ResolvePlatformMechanic`,
  `MechanicRegistry.cs:148-186`).
- That host provider returns the plaintext in its result (issue #2, cursor 41: `outcomeShape.payload.value`).

**Where the shapes go.** Shapes are attached only to the observed copy (`ObserveTestimony`). The
delivery's result line carries `inputDigest` and `outcomeDigest`, not payloads, so the disclosure is
confined to the observation channel.

## 3. Contracts

### 3.1 Credential classification on a provider entry

A provider registry entry (`eventPorts`, `contractAdmissions`, `stateProjections`) and the provider
profile (`provider-profile.v2.schema.json`) gain one optional member:

```json
{
  "platformCapabilityId": "<host platform capability>",
  "kind": "direct",
  "providerModule": "<host module>",
  "providerExport": "<host export>",
  "invocation": "configuration",
  "credentialPointers": ["/value"]
}
```

- `credentialPointers` lists RFC 6901 JSON Pointers into the provider's result. Each pointer names
  a member that holds a released credential.
- Every non-empty string at a pointer, or nested anywhere under it, is a released credential.
- An absent member means the result carries none.

### 3.2 The redaction marker

```json
{ "redacted": "vault-credential" }
```

The marker replaces any string that contains a released credential. It carries no length, digest or
prefix of the value.

## 4. Rules

The rules are declared in `kernel/semantic-authority/execution/observation-credential-redaction.semantic-authority.json`.
The issue's rules T1–T5 map onto them.

| Rule | Statement |
| --- | --- |
| C1 release | A value is a released credential when a provider whose entry declares `credentialPointers` returns it at a declared pointer, or when the kernel's own credential boundary releases it (the boot credential, an applied binding). The kernel registers it when it is released, before the result reaches any cell. |
| C2 lifetime | A registered credential stays registered for the life of the kernel process, across every delivery a resident process serves. |
| C3 redaction (T1, T2) | Before any record reaches the observation channel, every string that contains a released credential is replaced by the marker. That includes the credential's JSON-escaped form and its base64 form. It applies to every record and at every altitude: cell and edge testimony, execution facts, outcome and failure records. It happens before the declared telemetry filter, so no payload digest is computed over a credential. |
| C4 marker (T3) | The marker is fixed. The record keeps its shape and every other member. |
| C5 execution unchanged (T4) | Redaction acts on the observed copy only. Execution state, the result line, the exchanges a delivery makes and its graph digests are the same whether it is sampled or not (S4). |
| C6 fail-safe | A record that cannot be redacted (for example, the walk fails) is dropped and counted as dropped (S6). It is never written unredacted. |
| C7 parity (T5) | C1–C6 hold in csharp, node and python. |

## 5. Host binding

1. **Classify each provider that returns a credential.** For the estate's vault reference providers
   (`sfx-vault-reference-open-port.v1`, and `sfx-vault-reference-read-port.v1` if its result carries
   the plaintext), add `"credentialPointers": ["/value"]`, or the members that actually hold it, to
   their provider-authority entries.
2. **Nothing else changes.** The redaction covers every value built from a registered credential,
   wherever it travels.

Until the entries are classified, C3 covers only values the kernel's own credential boundary releases.
The host's interim containment stays in place until the classified entries are deployed with a kernel
that implements this request.

## 6. Per-language implementation

| Mechanic | csharp | node | python |
| --- | --- | --- | --- |
| Registry of released credentials and the redaction walk | new `ReleasedCredentials.cs` | new `released-credentials.mjs` | new `released_credentials.py` |
| Register at a classified dispatch (C1) | `MechanicRegistry.ResolvePlatformMechanic` wraps the mechanic it returns | `mechanic-registry.mjs` `resolvePlatformMechanic` | `mechanic_registry.py` `resolve_platform_mechanic` |
| Register at the kernel's credential boundary (C1) | `CredentialStore.ApplyCredential`, which the boot release also uses | `secret-vault-provider.mjs` `invokeSecretVault`, which the boot release also uses | `credential_store.py` |
| Redact before the telemetry filter (C3) | `KernelEntry.ExecuteKernelCommandInSessionAsync` | `entry.mjs` `executeKernelCommand`, `executeResidentEnvelope` | `entry.py` `_execute_kernel_command_in_session` |
| Redact at the channel, which every record passes, and refuse what can't be redacted (C3, C6) | `ObservationChannel.Record` | the entry's channel writers in `runKernelEntry` | the entry's channel writers in `run_kernel_entry` |
| Schema member (3.1) | `kernel/schemas/provider-profile.v2.schema.json`; no schema governs registry entries, so the rules file declares the member there | — | — |

## 7. Conformance evidence

Shared vectors in `conformance/corpus/observation-credential-redaction/vectors.v1.json`, run in all
three languages:

- **Probe.** A classified provider returns a known probe value, which flows into a header-shaped
  value (`"Bearer " + value`) and a connection-shaped value (`"…;Password=" + value + ";"`). Across
  every record written, no string contains the probe, its JSON-escaped form or its base64 form. The
  cells that carried it show the marker, and the result line is byte-equal to an unsampled run.
- **Containment.** The marker replaces whole strings; non-secret siblings are unchanged.
- **Unclassified.** A provider without `credentialPointers` registers nothing.
- **Lifetime.** A credential released in one resident delivery is redacted in a later one.
- **Digest.** A payload over the byte bound carries a `payloadRef` digest computed after redaction.
- **Fail-safe.** A record whose walk fails is dropped and counted, never written.

## 8. Non-goals and recorded limits

- **The root cause stays.** ADR-0019 says "the profile and operation may carry credential references
  and policy data, never secrets". A provider that returns plaintext into graph state contradicts
  that. The architectural fix is reference passing, where the provider operation that needs the
  credential receives the reference and the host credential channel releases it there. That is an
  estate and host redesign of `read-vault-credential`, `http-exchange` and `apply-declared-change`.
  This request contains the disclosure; it does not move the value out of graph state.
- **Digests over secret-bearing values remain.** The result line's and the channel's `outcomeDigest`
  and `inputDigest` are SHA-256 digests over values that contain the credential. They don't disclose
  the value, but a low-entropy credential could be guessed against them offline. Reference passing
  removes them.
- **Credentials already exposed** must be rotated by the estate owner, as the issue records.

## 9. Exit criteria

- [x] Rules C1–C7 decided (2026-11-02).
- [ ] Schema member, semantic authority and vectors admitted.
- [ ] The vectors pass in all three languages; CI green.
- [ ] The host classifies its vault provider entries; a live probe run on the installed csharp kernel
      shows no probe value in any record.

## 10. Implementation record (2026-11-02)

| Artifact | Path |
| --- | --- |
| Rules C1–C7 | `kernel/semantic-authority/execution/observation-credential-redaction.semantic-authority.json` |
| Schema member | `credentialPointers` in `kernel/schemas/provider-profile.v2.schema.json` |
| Vectors | `conformance/corpus/observation-credential-redaction/vectors.v1.json`: 9 redaction vectors (exact value, header, connection string, JSON-escaped form, base64 form, array member, numbers, no match, empty value) and 6 pointer vectors |
| csharp | `ReleasedCredentials.cs`, a process instance plus fresh instances for tests; `MechanicRegistry`, `CredentialStore`, `KernelEntry`, `ObservationChannel` |
| node | `released-credentials.mjs`; `mechanic-registry.mjs`, `secret-vault-provider.mjs`, `entry.mjs` |
| python | `released_credentials.py`; `mechanic_registry.py`, `credential_store.py`, `entry.py` |

Every producer matches a credential as itself, in its minimal JSON-escaped form and as base64 of its
UTF-8 bytes. csharp also matches its default serializer's escaping, and python its ASCII escaping.

Local evidence:

| Suite | Result |
| --- | --- |
| csharp: `ObservationCredentialRedactionConformanceTests` (4) | Pass: the vectors on fresh registries, a host entry with `credentialPointers` registering a classified provider's result through the resolver, and the channel writing a marker instead of a connection string. |
| csharp: full suite | 627 passed, 14 failed, 19 skipped. The 14 failures are the existing `WindowsLauncher*` tests. |
| node: `observation-credential-redaction.conformance.test.mjs` (4) | Pass: the vectors, and the resolver hook with the host's own provider module. |
| node: CI lists | 144 of 144 pass, and 558 pass with 1 skipped. |
| python: `test_observation_credential_redaction.py` (18) | Pass: the vectors, the resolver hook, and a one-shot delivery whose channel carries the marker and neither the probe nor its base64 form. |
| python: full suite | 1071 passed, 19 failed, 1 skipped. All 19 failures are the existing `test_windows_launcher.py` cases. |

(2026-12-02: the native tests in this table are deleted. Their rules are
`conformance/suites/released-credentials-redaction.v1.json` and
`conformance/suites/released-credentials-classified-provider.v1.json`, on csharp, node,
python and java; the channel rule is held through the registry's redacting `sink`.)

The host's step is section 5: add `credentialPointers` to the provider-authority entries of the vault
reference providers. Until then, only credentials the kernel's own boundary releases are redacted.
