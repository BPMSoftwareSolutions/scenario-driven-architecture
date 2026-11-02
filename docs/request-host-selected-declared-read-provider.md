# Request — the kernel's declared reads go to a host-selected provider

Cross-language request. The kernel's declared reads become one generic operation on the provider the
host binds. The kernel resolves that provider through the generic resolver, sends each read as
`declared-read-request.v1`, and maps the `declared-read-result.v1` it gets back. Which source answers
which read is the provider's business. A host that keeps its own authority pinned, and the
consumer's in the estate, does so in its own provider.

Date: 2026-11-02. Status: approved 2026-11-02 (direction: "everything must be declarable up to the
profile schema boundary"). Supersedes the kernel mechanics of
[request-host-authority-bundle.md](request-host-authority-bundle.md), which shipped in `cd4fcf5` and
was reverted in `2f0b9b4`. No database changes.

Owners:
- SDA language maintainers: the resolver step, in csharp, node and python.
- The host: its declared-read provider, its bundle, its pin and its recording (section 6).

## 1. Why the first design was wrong

`cd4fcf5` put a host authority provider inside the kernel. Three parts of it crossed the profile
schema boundary (ADR-0019 §§4, 6, 7):

- **The kernel determined its own configuration.** It read `hostAuthority` from the runtime
  configuration and interpreted it: serve or record, a manifest path, a pin.
- **The kernel chose the source of each read.** A served subject sent every read to the bundle. That
  rule broke every served request that invokes a consumer capability. A second rule to undo it would
  have been the same defect again.
- **The kernel implemented the provider.** The manifest format, digest admission, matching and
  recording were validation and serialization in three languages. ADR-0019 rejects "a host
  declaration is not real until SDA implements a reader for it."

## 2. Boundary

| Concern | Owner | Classification (ADR-0019 §6) |
| --- | --- | --- |
| Resolving the declared-read port's provider, building the request, invoking it, mapping the result and failure | Kernel | resolver (0) |
| The binding of the port to a provider | Host, in its provider authority | declared (1) |
| Which source answers which read: pinned documents, the estate, a recording | Host provider | consumer-selected implementation |
| A bundle's format, pin, startup check and recording | Host provider | consumer-selected implementation |
| The kernel's own estate session, graph statement reads and declared changes | Kernel, as KV-001 debt | unchanged by this request |

## 3. Contracts

### 3.1 The port

`sda-kernel-declared-read-port.v1` is a kernel boot contract identity, like the boot data-access
authority's `sda-kernel-boot-data-access.v1`. No built-in registry binds it.

### 3.2 The binding

The host binds it the way it binds any port: an `eventPorts` entry in its provider authority (today
the runtime configuration's `providerAuthorityPath`).

```json
{
  "eventPorts": [
    {
      "platformCapabilityId": "sda-kernel-declared-read-port.v1",
      "kind": "direct",
      "invocation": "configuration",
      "providerModule": "<host module or type>",
      "providerExport": "<export>"
    }
  ]
}
```

`providerAssembly`, `providerModuleRoot` and `credentialPointers` mean what they mean for any port.

### 3.3 The operation

One invocation per declared read, through the generic port signature
`(configuration, input, context)`:

- `configuration`: `{}`.
- `input`: `declared-read-request.v1`, `{ "readId", "input"?, "options"? }`. `input` is the read's
  own input object and is absent when the read takes none. `options` carries only `rowLimit` and
  `retainObjects`, when the kernel has them.
- `context`: none.

The provider returns `declared-read-result.v1`: `recordsets`, plus the identity fields `snapshotId`,
`projectionDigest` and `viewDefinitionDigest`, and `truncated` if it applies.

## 4. Rules

The rules are declared in
`kernel/semantic-authority/execution/declared-read-port.semantic-authority.json`.

| Rule | Statement |
| --- | --- |
| D1 binding | When the host's provider authority binds `sda-kernel-declared-read-port.v1`, the kernel resolves that provider through the generic resolver and it serves every declared read of every delivery the process carries. When nothing binds the port, the built-in reads serve them, as today (KV-001). |
| D2 operation | Each declared read is one invocation with the request of 3.3. The kernel adds nothing else: no statement, no source kind, no engine, no session. |
| D3 result | A result that is not an object with a `recordsets` array is refused with `DECLARED_READ_RESULT_INVALID:<readId>`. Where the boot data-access authority declares the read's result mapping, the mapping is still checked. |
| D4 failure | A provider failure fails that read, and the delivery, through the same failure mapping as any port. |
| D5 no kernel routing | The kernel passes every declared read to the bound provider and chooses no source. Pinned documents, the estate, a mix or a recording are the provider's choice. |
| D6 evidence | The result's identity fields become the identity of the capability authority the kernel assembles from them. A delivery that runs the capability reports that identity (`outcome.evidence.snapshotId`, `projectionDigest`, `viewDefinitionDigest`); a compile-only stop reports no evidence. A provider that answers from a pinned bundle names the pin there. |
| D7 scope | The kernel's own estate session, its graph statement reads and its declared changes are unchanged. They remain KV-001 debt and leave the kernel at the boot conversion. |
| D8 parity | D1–D7 hold in csharp, node and python. |

## 5. What the kernel already provides and keeps

- **The generic resolver** for any `platformCapabilityId`: `MechanicRegistry.ResolvePlatformMechanic`,
  `resolvePlatformMechanic`, `resolve_platform_mechanic`. These include the host merge of
  provider authority (a duplicate identity is a conflict) and credential pointers.
- **The contracts** `declared-read-request.v1` and `declared-read-result.v1`, authored as the
  declared-read provider's contract.
- **The evidence:** the reader and invocation paths already report the identity fields of the
  capability authority they ran.

## 6. Host binding

All of this is the host's, and none of it needs an SDA change:

1. **Write the declared-read provider.** It routes each `{readId, input}`: the host's own
   declarations come from its pinned bundle, and everything else from the estate through the
   host's SQL Server read provider. It answers each capability's reads from one source, so they share
   one set of identity fields (the kernel refuses an incoherent capability authority,
   `DATABASE_AUTHORITY_NOT_COHERENT`).
2. **Pin the bundle** in the provider's own configuration, and report the pin as `snapshotId` /
   `projectionDigest` for the reads it serves from the bundle.
3. **Check the bundle at startup**, before the host listens. That is the provider's own admission.
4. **Record** with a provider that forwards to the estate and keeps what it returns.
5. **Bind** the port in the host's provider authority (3.2).

## 7. Per-language implementation

| Mechanic | csharp | node | python |
| --- | --- | --- | --- |
| Resolve the port, build the request, map the result (D1–D4) | new `DeclaredReadPort.cs` | new `declared-read-port.mjs` | new `declared_read_port.py` |
| Serve the delivery's declared reads through the bound provider | `DataAccess.ReadAsync`, bound where the delivery's data access is created | `createDataAccess`, bound to the delivery's query runner | `create_data_access`, bound where the delivery's data access is created |

## 8. Conformance evidence

Per language, with a provider bound through a host provider authority:

- every declared read of a delivery reaches the provider as `declared-read-request.v1`, and the kernel
  reads nothing through its own source for them;
- the provider's results serve the delivery, whose outcome equals the same delivery served by the
  built-in reads from equal declarations;
- the capability authority assembled from the provider's results carries the provider's identity
  fields;
- a result without `recordsets` is refused with `DECLARED_READ_RESULT_INVALID`;
- a provider failure fails the delivery;
- with nothing bound, the built-in reads serve, unchanged.

## 9. Exit criteria

- [ ] Semantic authority admitted.
- [ ] The conformance in section 8 passes in csharp, node and python; CI green.
- [ ] The host binds its provider and serves a host operation from its pinned bundle (host work,
      section 6).
