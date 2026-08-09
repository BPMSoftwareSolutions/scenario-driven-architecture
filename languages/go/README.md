# Go Scenario Kernel Implementation

Go implementation of the language-neutral Scenario Kernel.

## Status

**FULLY SUPPORTED** — the Go binding is active (`IMPLEMENTING` intent), the
kernel earns computed `ADMITTED` status through the shared conformance harness,
and the mandatory downstream-consumer mechanic profile resolves `COMPLETE`.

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

Go 1.26 or newer is required. From the repository root:

```text
go test ./languages/go/...
npm test
npm run test:projection
npm run test:execution-projection
npm run test:consumer-projection
```

