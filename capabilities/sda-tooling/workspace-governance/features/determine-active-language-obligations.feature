@capability:determine-active-language-obligations
@root-scenario:determine-active-language-obligations
Feature: Determine active language obligations

  Classify admitted language bindings by declared lifecycle status to identify active conformance obligations.

  @scenario:determine-active-language-obligations
  @input:language-obligation-determination-input
  @input-contract:language-obligation-determination-input.v1
  @event:language-obligation-determination-requested
  @event-authority:language-obligation-determination.v1
  @outcome:active-language-obligations-known
  @outcome-contract:language-obligation-determination-evidence.v1
  @outcome-terminal
  Scenario: Determine active language obligations for admitted language bindings
    Given A list of admitted language bindings with various lifecycle statuses exists in the system configuration
    When The maintainer requests determination of active language obligations for the admitted language bindings
    Then The system reports the normalized status and active obligation classification for every language binding
