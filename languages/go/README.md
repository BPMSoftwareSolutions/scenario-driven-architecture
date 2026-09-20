# Go Scenario Kernel Implementation

Go implementation of the language-neutral Scenario Kernel.

## Status

The Go kernel binding, graph/provider implementations, and bounded pure SEJ
resolver are present. The [acceptance pilot](../../docs/sej-acceptance-pilot-2026-09-20.md)
retains proof of all 120 shared SEJ cases through Go's native resolver.

The corresponding installer/acceptance host is still missing. Pure SEJ proof
does not establish installed kernel lifecycle parity with C#. Closing that gap
is required by the [five-language parity plan](../../docs/semantic-executable-json-migration-plan-2026-09-19.md).

## Layout

```text
generated/           Projected canonical contract structs and vocabularies
execution/           Runtime ports, options, errors, and observations
kernel/              Five-step Scenario Kernel execution vector
generatedexecution/  Mechanically projected execution vector
platform/            Admitted, domain-neutral consumer mechanics
conformance/         Shared-corpus behavioral tests
```

## Verify

Go 1.26 or newer is required. Run the native SEJ/platform verification from its
module directory:

```text
cd languages/go
go test ./platform -count=1
```

This route is included in native CI. The old repository-root npm projection
harness has been retired; its former status labels do not certify current host
or effect coverage.

