@capability:verify-resolver-boundary-sterility
@root-scenario:verify-resolver-boundary-sterility
# K029: Hand-authored surface is language resolver bodies only (ADR-0013)
# K030: A resolver boundary may embody mechanics but may not name domain vocabulary
Feature: Verify resolver boundary sterility

  An SDA maintainer needs to trust that every executable file in the
  repository either lives inside a declared language-resolver boundary and
  may embody the twelve forbidden executable mechanics, or scores zero on
  all twelve forbidden executable mechanics and carries projection
  provenance. The capability evaluates repository-wide hand-authored
  surface against the resolver boundaries declared in each admitted
  language-binding manifest.

  A declared resolver body may embody mechanics, but it may not name
  consumer capability ids, domain outcome variants, domain field names,
  domain literals, or estate credential or schema names: domain meaning
  resolves through declared authority at runtime, never as resolver
  literals. Every executable file is either a declared resolver body or
  mechanically sterile, and every resolver body is domain-neutral. The
  capability does not move or repair anything — it only makes
  non-resolver hand-authored mechanics and resolver vocabulary leaks
  visible as precise findings.

  @scenario:verify-resolver-boundary-sterility
  @input:resolver-boundary-sterility-input
  @input-contract:resolver-boundary-sterility-input.v1
  @event:resolver-boundary-sterility-verification-requested
  @event-authority:resolver-boundary-sterility-verification.v1
  @outcome:resolver-boundary-sterility-known
  @outcome-contract:resolver-boundary-sterility-evidence.v1
  @outcome-terminal
  Scenario: Verify repository-wide hand-authored surface against declared resolver boundaries
    Given one workspace containing executable files and admitted language-binding manifests declaring resolver boundaries
    When repository-wide hand-authored surface is evaluated against the twelve forbidden executable mechanics and the governed denied vocabulary
    Then every executable file either resides inside a declared resolver boundary or scores zero on all twelve mechanics, any nonzero count outside a resolver boundary carries an explicit NON_RESOLVER_HAND_AUTHORED_MECHANIC finding, and no resolver body names consumer capability ids, domain outcome variants, domain field names, domain literals, or estate credential or schema names — any occurrence carries an explicit RESOLVER_BOUNDARY_DOMAIN_VOCABULARY finding