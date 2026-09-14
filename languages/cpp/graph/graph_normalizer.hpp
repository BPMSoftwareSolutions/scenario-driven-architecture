#pragma once

#include <string>

#include "ordered_json.hpp"

namespace sda::graph {

// en-US style collation used by String.prototype.localeCompare. Top-level graph
// arrays are ordered by this comparator, matching the Node authority.
int locale_compare(const std::string& left, const std::string& right);

// Canonical JSON: object members sorted by code unit, arrays preserved.
std::string canonical_json_text(const JsonValue& value);

// `sha256:<hex>` of the canonical JSON of `value`.
std::string sha256_value(const JsonValue& value);

JsonValue normalize_graph(const JsonValue& graph);
std::string canonical_graph_digest(const JsonValue& graph);
JsonValue normalize_overlay(const JsonValue& overlay);
std::string realized_graph_digest(const JsonValue& graph, const JsonValue& overlay);

}  // namespace sda::graph
