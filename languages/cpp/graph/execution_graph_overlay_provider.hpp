#pragma once

#include "ordered_json.hpp"

namespace sda::graph {

// Materializes a realization overlay from a compiled graph and a declared
// binding rule: one provider binding per requiredProviderSlots entry, matched by
// mechanicId. The rule is data; this builder is the kernel interpretation.
JsonValue build_semantic_execution_graph_overlay(const JsonValue& configuration,
                                                 const JsonValue& input);

}  // namespace sda::graph
