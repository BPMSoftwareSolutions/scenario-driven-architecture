#pragma once

#include <functional>

#include "execution_graph_scheduler.hpp"
#include "ordered_json.hpp"

namespace sda::graph {

// Host query runner: executes one declared read statement and returns the
// result recordset envelope ({ truncated, recordsets }).
using DeclaredReadQuery =
    std::function<JsonValue(const std::string& statement, const JsonValue& options)>;

GraphProvider create_declared_read_provider(DeclaredReadQuery read_query);

}  // namespace sda::graph
