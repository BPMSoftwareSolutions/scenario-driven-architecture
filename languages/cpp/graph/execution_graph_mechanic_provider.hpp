#pragma once

#include "execution_graph_scheduler.hpp"

namespace sda::graph {

// Scheduler-shaped provider for the pure semantic-value mechanics. A factory so
// collection-recurrence occurrence state cannot leak between runs.
GraphProvider create_mechanic_provider();

}  // namespace sda::graph
