#pragma once

#include <string>
#include <vector>

#include "ordered_json.hpp"

namespace sda::graph {

struct ValidationFinding {
  std::string code;
  std::string subjectId;
  std::string message;
};

struct ValidationResult {
  std::string disposition;
  std::vector<ValidationFinding> findings;
};

ValidationResult validate_graph(const JsonValue& graph);
ValidationResult validate_graph(const JsonValue& graph, const JsonValue& overlay);

}  // namespace sda::graph
