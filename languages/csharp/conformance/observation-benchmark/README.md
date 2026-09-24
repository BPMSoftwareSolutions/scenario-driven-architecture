# Observation projection replay

This explicit, SQL-backed benchmark isolates the estate's declared observation
projection read from provider exchanges. It uses the normal boot credential
reference, pinned model, transaction and reader identity. It does not install
SQL, invoke providers during replay, or relax read-session controls.

From the SDA root, with the usual vault entry available:

```powershell
dotnet build languages/csharp/conformance/observation-benchmark/observation-benchmark.csproj -c Release
& ./languages/csharp/conformance/observation-benchmark/bin/Release/net10.0/observation-benchmark.exe replay conformance/corpus/performance/equity-observation.v1.json.gz 5
```

Each replay checks the complete returned overlay and story against the fixture.
A mismatch fails with `FIXTURE_OUTPUT_CHANGED`. Samples include wall time,
process-wide allocated-byte deltas, and native SQL input/execute/read/evidence
spans. Timer/allocation measurement includes cloning the input and parsing the
SQL result; output comparison follows it. The connection and pin setup happen
once, outside the samples. These are warm-session read measurements, not CLI
startup measurements, allocation attribution, or pure SEJ benchmarks.

Use `stats` instead of `replay` to include SQL Server `STATISTICS TIME` messages
on stderr. Statistics instrumentation perturbs timings; do not mix those
samples with an uninstrumented baseline. The count is bounded to 1–100.

The compressed fixture retains a captured declared statement, bound request and
expected result. Replay deliberately uses that retained statement rather than
silently substituting today's authority. Reader permissions still apply. Its
metadata records the decompressed-byte SHA-256 and compact request/result sizes.
It contains public price evidence and declared credential references, not vault
secrets. It is a conformance workload, not a new runtime authority source.

To refresh deliberately, first retain an installed `--json` equity delivery.
The CLI document has no top-level `capabilityId`, which `capture` requires
(`Program.cs:30`), so compose the identity with the retained document (the
equity fixture names `resolve-equity-market-price-evidence`):

```powershell
$delivery = Get-Content delivery.json -Raw | ConvertFrom-Json
$delivery | Add-Member -NotePropertyName capabilityId -NotePropertyValue resolve-equity-market-price-evidence -Force
$delivery | ConvertTo-Json -Depth 32 | Out-File -Encoding utf8 delivery.capture.json
& ./languages/csharp/conformance/observation-benchmark/bin/Release/net10.0/observation-benchmark.exe capture delivery.capture.json fixture.json SPY
```

Capture reads only the composed document's top-level `capabilityId`; it invokes
that capability again under a fresh single pin with the final argument as input
and verifies the captured graph and authority identity against the fresh
outcome. **Capture performs real provider exchanges.** Review the new fixture
before replacing the retained workload, and update its digest metadata. Capture
writes plain JSON; replay accepts plain JSON or gzip.
