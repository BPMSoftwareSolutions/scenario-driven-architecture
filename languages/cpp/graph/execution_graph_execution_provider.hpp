#pragma once

#include <functional>
#include <map>
#include <string>

#include "execution_graph_scheduler.hpp"
#include "ordered_json.hpp"

namespace sda::graph {

struct ExecutionProviderContext {
  std::map<std::string, GraphProvider> providers;
  std::function<GraphProvider(const JsonValue& binding, const JsonValue& configuration)>
      resolve_provider;
  JsonValue root_input;
  bool has_root_input = false;
  std::string root_execution_id;
  std::function<bool()> cancelled;
  std::function<bool(const std::string&, const JsonValue&, const std::string&, const std::string&)>
      admit_contract;
  std::function<JsonValue(const std::string&, const JsonValue&, const BindingContext&)>
      project_binding;
};

// Carrier-callable entry for DB-driven kernel invocation. Resolves the plan and
// overlay, resolves declared providers, threads the case input, and runs the
// target-native graph scheduler.
JsonValue execute_semantic_execution_graph(const JsonValue& configuration, const JsonValue& input,
                                           const ExecutionProviderContext& context);

}  // namespace sda::graph
