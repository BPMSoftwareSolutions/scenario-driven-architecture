# Installed Linux deployment closure

2026-10-01. User-authorized repair and verification, followed by deployment of
the estate demo, SDA API and vault to the existing `sidefx/staging` slot.

The installed Node artifact originally passed integrity verification but failed
Hello World with `ERR_MODULE_NOT_FOUND`: a flattened local npm package resolved
its sibling imports from `node_modules`, outside their staged runtime location.
Restore the declared file dependency as a relative internal link before sealing
the installation. All three manifest verifiers hash the link identity and reject
dangling, escaping, absolute and ancestor-cycle links. Regular-file digest bytes
remain unchanged. Relocation must preserve imports and integrity.

The next Linux invocation exposed a second installation defect: post-boot child
restriction refused the existing Secret Service lookup, and the permission list
granted no ciphertext write path. Permit only the selected vault's exact lookup
and its ciphertext write root. Key creation remains an installer operation.
There is no credential environment fallback and no general child permission.

The objective execution then exposed missing Node boot wiring for the existing
`resolveDeclaredApplication` host seam. C# and Python already use the declared
`projected-application-document` read. Node now supplies that same bounded read
through both command and preflight invocation paths. No new database meaning,
provider identity, registry entry or query is introduced. The consumer's digest
and cycle gates remain authoritative.

## Evidence and acceptance

- Node closure and installation suite: 18 passing; Linux relocation: 2 passing.
- Python link/digest cases: 2 passing; C# shared link cases: 1 passing.
- Linux vault/provider restriction checks: 7 passing.
- Application-reference and boot seam checks: 23 passing.
- Linux installed Hello World and three declared provider-credential stores pass.
- SDA API host suite: 29 passing. Packaged Linux host returns authentication 401,
  admission 202, real Hello World completion, 21 events, graph 200 and output 200.
- Packaged circuit reader returns 348 capabilities from the database.

These checks do **not** establish objective-provider acceptance. The current
installed Node objective invocation correctly refuses
`PROJECTED_CAPABILITY_APPLICATION_DIGEST_MISMATCH`. The live estate was migrated
to C# serialization digests; the open cross-language Unicode canonicalization
finding is already recorded in `request-application-reference-by-digest.md` §7.
Do not bypass this gate or call the transport's exit code a successful domain
outcome.

The first Linux C# installation traversed the objective but returned
`PROVIDER_AUTHENTICATION_FAILED` before HTTP dispatch: the declared provider
vault carried a Windows locator. C# now carries the same non-secret
`credentialVaultLocatorBindings` host data Node already supports. The installer
stamps target-host paths, boot propagates the bindings through nested invocation,
and realization resolves a cloned configuration without changing graph authority.
Two focused locator tests pass; 16 relevant C# installation, credential and
projected-invocation tests pass. Python Linux locator acceptance is not claimed.

Installed C# artifact `sha256:f50865d3feb452a148ae02c3845296a1bf7f096551345108915005951e09127e`
verifies after relocation to Linux. The objective now returns `ADMITTED` with
`EQUITY_MARKET_PRICE_EVIDENCE_RESOLVED`, real AVGO provider testimony and all
credential environment names removed. The packaged API independently completed
run `2d67d69d-8423-4b8d-8679-d859ce3c2ec6`, retaining 1,023 events with no eviction,
its graph and its domain output.

Detailed local outputs are retained under the platform's ignored
`artifacts/deployment/sda-linux-proof/` directory. No plaintext credentials are
captured there. Azure staging release `sda-f50865d3feb4-r3` now passes the hosted
objective (1,023 SSE events, graph/output 200), catalog (348 capabilities), live
provider-dot, 1x/0.1x replay and provider drill-down checks. A second objective
run after an explicit container restart returned real market evidence with the
same persistent ciphertext digest. The platform's durable summary is
`deploy/sda-kernel/acceptance-2026-10-01.json`. No database authority was changed
by these repairs. Functional acceptance does not establish full generation
equality: the current graph record omits selected definition digests, and the
viewer correctly keeps its `NOT_FORMALLY_OBSERVABLE` finding.
