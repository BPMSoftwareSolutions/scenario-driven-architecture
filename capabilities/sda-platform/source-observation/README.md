# Source observation platform capability

This package owns the interface contracts between UI source acquisition and
consumer semantic interpretation. It is outside the Scenario Kernel.

The current reference profile formalizes the existing cross-language file
selection envelope and the result of observing admitted UTF-8 text media. It
does not define consumer headings, classifications, vocabulary, aggregation,
or presentation structure.

The reference provider is
`sda-node-text-source-observation.v1`. It admits `text/*` and
`application/json`, enforces canonical Base64 and a bounded source size,
decodes UTF-8, and publishes digest-only evidence alongside the observation.
Binary document formats require a separately packaged and admitted provider.

## Contracts

- `ui-file-source-envelope.v1`: the exact value emitted by file-selection
  controls in React, WPF, and JavaFX;
- `consumer-source-observation.v1`: normalized source content supplied to a
  consumer-owned semantic read-model transformation; and
- `consumer-source-observation-evidence.v1`: provider and content-digest
  testimony that intentionally excludes source text.
