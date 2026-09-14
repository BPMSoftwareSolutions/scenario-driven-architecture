#pragma once

#include "ordered_json.hpp"

namespace sda::graph {

JsonValue compilation_sources(const JsonValue& input);

// Compiles a semantic-execution-graph sources document. The canonical digest is
// returned so the data side can bind it into the realization overlay.
JsonValue compile_semantic_execution_graph(const JsonValue& configuration, const JsonValue& input);

}  // namespace sda::graph
