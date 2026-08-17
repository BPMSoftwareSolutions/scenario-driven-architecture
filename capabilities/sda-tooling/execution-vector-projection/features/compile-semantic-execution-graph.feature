@capability:compile-semantic-execution-graph
@root-scenario:compile-semantic-execution-graph
# Bootstrap oracle: scenario-driven-architecture/tools/src/execution-graph
Feature: Compile one semantic execution graph

  An SDA maintainer needs one executable geometry that composes capability and
  scenario meaning with transformations, branch predicates, joins, bounded
  recurrence, provider descent, and the universal kernel cell protocol.

  The compiler consumes admitted source authority and produces a normalized,
  source-bound graph plus its cell source map. Identical authority produces an
  identical canonical graph digest. Target realization may descend from the
  graph, but it cannot replace or reinterpret canonical topology.

  @scenario:compile-semantic-execution-graph
  @input:semantic-execution-authority-sources
  @input-contract:compile-semantic-execution-graph-input.v1
  @event:semantic-execution-graph-compilation-requested
  @event-authority:semantic-execution-graph-compilation.v1
  @outcome:semantic-execution-graph-compiled
  @outcome-contract:compile-semantic-execution-graph-evidence.v1
  @outcome-terminal
  Scenario: Compile admitted authority into one layered cell fabric
    Given admitted capability, scenario, transition, transformation, interface, and execution authority
    When that authority is compiled through the universal cell protocol
    Then one normalized source-bound graph preserves layered cells, topology, recurrence, and provider descent
