Feature: Generic example capability

  Domain-neutral proof fixture for tools/src/consumer-projection/. Deliberately
  generic vocabulary (scenario-a/b, input-a/b, event-a/b, outcome-a/b) —
  see tools/tests/consumer-projection/no-domain-leakage.test.js, which
  fails this workspace's own build if any external consumer's domain
  vocabulary ever appears here.

  @scenario:scenario-a
  @input:input-a
  @input-contract:input-a-contract.v1
  @event:event-a
  @event-authority:event-a-authority.v1
  @outcome:outcome-a
  @outcome-contract:outcome-a-contract.v1
  Scenario: Example scenario A
    Given a value satisfying input-a-contract.v1
    When event-a-authority.v1 executes
    Then a value satisfying outcome-a-contract.v1 is produced

  @scenario:scenario-b
  @input:input-b
  @input-contract:input-b-contract.v1
  @event:event-b
  @event-authority:event-b-authority.v1
  @outcome:outcome-b
  @outcome-contract:outcome-b-contract.v1
  @outcome-terminal
  Scenario: Example scenario B
    Given a value satisfying input-b-contract.v1
    When event-b-authority.v1 executes
    Then a value satisfying outcome-b-contract.v1 is produced, and the capability terminates
