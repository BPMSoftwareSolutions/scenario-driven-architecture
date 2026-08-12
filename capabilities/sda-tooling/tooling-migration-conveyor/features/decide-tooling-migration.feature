@capability:decide-tooling-migration
@root-scenario:decide-tooling-migration
Feature: Decide tooling migration

  As an SDA maintainer I want migration policy evaluated from observed facts so that tooling providers are replaced only through deterministic, test-driven decisions.

  @scenario:decide-tooling-migration
  @input:tooling-migration-facts
  @input-contract:tooling-migration-decision-input.v1
  @event:tooling-migration-decision-requested
  @event-authority:tooling-migration-decision.v1
  @outcome:tooling-migration-decision-known
  @outcome-contract:tooling-migration-decision.v1
  @outcome-terminal
  Scenario: Decide the next tooling migration outcome from admitted facts
    Given tooling inventory, binding, gate, and run facts have been observed
    When a tooling migration decision is requested
    Then the deterministic inventory, replacement, promotion, evidence, or run decision is returned
