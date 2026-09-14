#pragma once

#include <string>
#include <vector>

#include "ordered_json.hpp"

namespace sda::graph {

// Cells/edges contributed by one inlined semantic transformation expression.
struct TransformationFragment {
  std::vector<std::string> entryCellIds;
  std::vector<std::string> exitCellIds;
  std::vector<JsonValue> cells;
  std::vector<JsonValue> edges;
  std::vector<JsonValue> edgeGroups;
  std::vector<JsonValue> recurrenceAuthorities;
  std::vector<JsonValue> requiredProviderSlots;
};

class TransformationGraphCompiler {
 public:
  TransformationFragment compile(const std::string& transformationId, const JsonValue& root,
                                 const std::string& parentCellId,
                                 const std::string& authorityDigest,
                                 long long maximumCollectionIterations,
                                 const std::string& scopeId) const;
};

}  // namespace sda::graph
