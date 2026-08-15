@capability:semantic-corpus-derivation
@root-scenario:derive-semantic-corpus-records
Feature: Derive semantic corpus records

  Versioned derivation rules consume one pinned corpus snapshot, admitted
  compiler IR, and schema-admitted JSON representations. They produce ordered
  canonical object and relationship candidates with exact source pointers,
  rule identities, and open-reference findings. The derivation capability does
  not choose corpus membership, ground query results, or publish artifacts.

  @scenario:derive-semantic-corpus-records
  @input:admitted-semantic-corpus-derivation-request
  @input-contract:semantic-corpus-derivation-request.v1
  @event:semantic-corpus-derivation-requested
  @event-authority:semantic-corpus-derivation.v1
  @outcome:semantic-corpus-derivation-evidence
  @outcome-contract:semantic-corpus-derivation-evidence.v1
  @outcome-terminal
  Scenario: Apply admitted rules without inventing semantic authority
    Given one snapshot, admitted ingestion receipts, ontology, and deterministic object and relationship derivation rules
    When rules select exact compiler or JSON pointers and derive owner-scoped identities and edges
    Then ordered records and attributable findings are returned with zero path, prose, similarity, or model-derived authority inventions

  @scenario:retain-open-semantic-references
  @input:admitted-semantic-corpus-derivation-request
  @input-contract:semantic-corpus-derivation-request.v1
  @event:open-semantic-reference-derivation-requested
  @event-authority:retain-open-semantic-references.v1
  @outcome:semantic-corpus-derivation-evidence
  @outcome-contract:semantic-corpus-derivation-evidence.v1
  @outcome-terminal
  Scenario: Retain dangling references as attributable open findings
    Given admitted source facts contain a declared relationship whose target is absent from the pinned snapshot
    When deterministic relationship derivation evaluates the declared reference
    Then no endpoint is invented and the exact source pointer, rule, and unresolved identity are returned as an open finding

  @scenario:reject-unadmitted-semantic-basis
  @input:admitted-semantic-corpus-derivation-request
  @input-contract:semantic-corpus-derivation-request.v1
  @event:unadmitted-semantic-basis-received
  @event-authority:reject-unadmitted-semantic-basis.v1
  @outcome:rejected-semantic-corpus-derivation-evidence
  @outcome-contract:semantic-corpus-derivation-evidence.v1
  @outcome-terminal
  Scenario: Reject proximity, prose, similarity, and model testimony as authority
    Given a candidate object or relationship depends on a path convention, matching prose, lexical or vector similarity, or model testimony
    When its derivation basis is checked against admitted rules
    Then the candidate is rejected with its prohibited basis and no canonical object, edge, or proof disposition is emitted

  @scenario:reject-mixed-semantic-corpus-generation
  @input:admitted-semantic-corpus-derivation-request
  @input-contract:semantic-corpus-derivation-request.v1
  @event:mixed-semantic-corpus-generation-received
  @event-authority:reject-mixed-semantic-corpus-generation.v1
  @outcome:rejected-semantic-corpus-derivation-evidence
  @outcome-contract:semantic-corpus-derivation-evidence.v1
  @outcome-terminal
  Scenario: Reject stale or mixed snapshot and ingestion generations
    Given an ontology, rule set, compiler receipt, JSON receipt, or proof receipt names a different source snapshot or authority digest
    When derivation lineage is evaluated
    Then derivation is rejected with every mismatched subject and no records from different generations are combined

  @scenario:reproduce-semantic-corpus-derivation
  @input:admitted-semantic-corpus-derivation-request
  @input-contract:semantic-corpus-derivation-request.v1
  @event:semantic-corpus-derivation-reproduction-requested
  @event-authority:reproduce-semantic-corpus-derivation.v1
  @outcome:reproduced-semantic-corpus-derivation-evidence
  @outcome-contract:semantic-corpus-derivation-evidence.v1
  @outcome-terminal
  Scenario: Reproduce byte-identical ordered records and findings
    Given identical admitted inputs and rule identities arrive in different discovery orders
    When semantic objects, relationships, source pointers, and findings are derived repeatedly
    Then canonical object, relationship, finding, and full evidence digests are byte-identical without time, locale, randomness, or ambient filesystem order
