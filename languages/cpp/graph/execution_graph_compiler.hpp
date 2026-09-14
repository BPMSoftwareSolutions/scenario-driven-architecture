#pragma once

#include <string>

#include "ordered_json.hpp"

namespace sda::graph {

struct ExecutionGraphCompilation {
  JsonValue graph;
  JsonValue sourceMap;
};

class SemanticExecutionGraphCompiler {
 public:
  ExecutionGraphCompilation compile(const JsonValue& sources) const;
};

}  // namespace sda::graph
