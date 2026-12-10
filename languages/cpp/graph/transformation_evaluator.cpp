#include "transformation_evaluator.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <map>
#include <set>
#include <string>
#include <utility>
#include <vector>

#include "platform/sha256.hpp"

namespace sda::graph {
namespace {

using Scope = std::map<std::string, JsonValue>;

[[noreturn]] void refuse(const std::string& code) { throw Refusal{code}; }

const JsonValue* field(const JsonValue& object, const std::string& name) {
  if (!object.is_object()) return nullptr;
  return object.as_object().find(name);
}

std::string text_field(const JsonValue& object, const std::string& name) {
  const JsonValue* value = field(object, name);
  return (value != nullptr && value->is_string()) ? value->as_string() : std::string();
}

JsonValue evaluate(const JsonValue& expression, const Scope& scope);

bool truthy(const JsonValue& value) {
  switch (value.type()) {
    case JsonValue::Type::Null: return false;
    case JsonValue::Type::Boolean: return value.as_boolean();
    case JsonValue::Type::Number: {
      const double number = value.as_number();
      return number != 0.0 && number == number;
    }
    case JsonValue::Type::String: return !value.as_string().empty();
    case JsonValue::Type::Array: return !value.as_array().empty();
    case JsonValue::Type::Object: return !value.as_object().empty();
  }
  return false;
}

bool strict_equal(const JsonValue& left, const JsonValue& right) {
  if (left.is_null() || right.is_null()) return left.is_null() && right.is_null();
  if (left.is_boolean() || right.is_boolean()) {
    return left.is_boolean() && right.is_boolean() && left.as_boolean() == right.as_boolean();
  }
  if (left.is_number() && right.is_number()) return left.as_number() == right.as_number();
  if (left.is_string() && right.is_string()) return left.as_string() == right.as_string();
  return false;
}

constexpr double kSafeIntegerMax = 9007199254740991.0;
constexpr std::int64_t kSafeIntegerMaxInteger = 9007199254740991LL;

std::int64_t integer_operand(const JsonValue& value) {
  if (!value.is_number()) refuse("OPERAND_NOT_INTEGER");
  const double number = value.as_number();
  if (!std::isfinite(number) || std::trunc(number) != number) refuse("OPERAND_NOT_INTEGER");
  if (std::fabs(number) > kSafeIntegerMax) refuse("OPERAND_NOT_SAFE_INTEGER");
  return static_cast<std::int64_t>(number);
}

JsonValue integer_arithmetic(const JsonValue& left, const JsonValue& right,
                             const std::string& operation) {
  const std::int64_t a = integer_operand(left);
  const std::int64_t b = integer_operand(right);
  std::int64_t result = 0;
  if (operation == "add") {
    result = a + b;
  } else if (operation == "subtract") {
    result = a - b;
  } else if (operation == "multiply") {
    if (a != 0 && b != 0) {
      const std::int64_t abs_a = a < 0 ? -a : a;
      const std::int64_t abs_b = b < 0 ? -b : b;
      if (abs_a > kSafeIntegerMaxInteger / abs_b) refuse("INTEGER_OVERFLOW");
    }
    result = a * b;
  } else if (operation == "divide") {
    if (b == 0) refuse("DIVISION_BY_ZERO");
    result = a / b;
  } else if (operation == "modulo") {
    if (b == 0) refuse("MODULO_BY_ZERO");
    result = a % b;
  } else {
    refuse("MISSING_SDA_PLATFORM_CAPABILITY");
  }
  if (result < -kSafeIntegerMaxInteger || result > kSafeIntegerMaxInteger) {
    refuse("INTEGER_OVERFLOW");
  }
  return JsonValue(static_cast<double>(result));
}

std::string coerce_text(const JsonValue& value) {
  switch (value.type()) {
    case JsonValue::Type::Null: return "null";
    case JsonValue::Type::Boolean: return value.as_boolean() ? "true" : "false";
    case JsonValue::Type::Number: return number_text(value.as_number());
    case JsonValue::Type::String: return value.as_string();
    case JsonValue::Type::Array: {
      std::string result;
      const auto& items = value.as_array();
      for (std::size_t index = 0; index < items.size(); ++index) {
        if (index != 0) result.push_back(',');
        result += coerce_text(items[index]);
      }
      return result;
    }
    case JsonValue::Type::Object: return "[object Object]";
  }
  refuse("OPERAND_NOT_PRIMITIVE");
}

std::vector<std::string> split_path(const std::string& path) {
  std::vector<std::string> segments;
  std::string current;
  for (const char character : path) {
    if (character == '.') {
      if (!current.empty()) {
        segments.push_back(current);
        current.clear();
      }
    } else {
      current.push_back(character);
    }
  }
  if (!current.empty()) segments.push_back(current);
  return segments;
}

bool all_digits(const std::string& segment) {
  if (segment.empty()) return false;
  for (const char character : segment) {
    if (character < '0' || character > '9') return false;
  }
  return true;
}

std::size_t decimal_index(const std::string& segment) {
  std::size_t value = 0;
  for (const char character : segment) value = value * 10 + static_cast<std::size_t>(character - '0');
  return value;
}

std::size_t utf8_length(const std::string& text) {
  std::size_t count = 0;
  for (const unsigned char character : text) {
    if ((character & 0xc0u) != 0x80u) count += 1;
  }
  return count;
}

bool utf8_character_at(const std::string& text, std::size_t index, std::string& out) {
  std::size_t position = 0;
  std::size_t current = 0;
  while (position < text.size()) {
    const unsigned char lead = static_cast<unsigned char>(text[position]);
    std::size_t length = 1;
    if ((lead & 0x80u) == 0) length = 1;
    else if ((lead & 0xe0u) == 0xc0u) length = 2;
    else if ((lead & 0xf0u) == 0xe0u) length = 3;
    else if ((lead & 0xf8u) == 0xf0u) length = 4;
    if (current == index) {
      out = text.substr(position, length);
      return true;
    }
    position += length;
    current += 1;
  }
  return false;
}

JsonValue value_at(const JsonValue& source, const std::string& dotted_path) {
  if (dotted_path.empty()) return source;
  JsonValue current = source;
  for (const std::string& segment : split_path(dotted_path)) {
    if (current.is_object()) {
      const JsonValue* found = current.as_object().find(segment);
      if (found == nullptr) return JsonValue();
      JsonValue next = *found;
      current = std::move(next);
    } else if (current.is_array()) {
      if (!all_digits(segment)) return JsonValue();
      const std::size_t index = decimal_index(segment);
      if (index >= current.as_array().size()) return JsonValue();
      JsonValue next = current.as_array()[index];
      current = std::move(next);
    } else if (current.is_string()) {
      if (!all_digits(segment)) return JsonValue();
      std::string character;
      if (!utf8_character_at(current.as_string(), decimal_index(segment), character)) {
        return JsonValue();
      }
      current = JsonValue(std::move(character));
    } else {
      return JsonValue();
    }
  }
  return current;
}

void replace_all(std::string& text, const std::string& pattern, const std::string& replacement) {
  if (pattern.empty()) return;
  std::string result;
  result.reserve(text.size());
  std::size_t position = 0;
  while (true) {
    const std::size_t found = text.find(pattern, position);
    if (found == std::string::npos) {
      result.append(text, position, std::string::npos);
      break;
    }
    result.append(text, position, found - position);
    result += replacement;
    position = found + pattern.size();
  }
  text = std::move(result);
}

std::string escape_html(const std::string& value) {
  std::string result;
  result.reserve(value.size());
  for (const char character : value) {
    switch (character) {
      case '&': result += "&amp;"; break;
      case '<': result += "&lt;"; break;
      case '>': result += "&gt;"; break;
      case '"': result += "&quot;"; break;
      case '\'': result += "&#39;"; break;
      default: result.push_back(character);
    }
  }
  return result;
}

std::string lower_ascii(std::string value) {
  for (char& character : value) {
    if (character >= 'A' && character <= 'Z') character = static_cast<char>(character - 'A' + 'a');
  }
  return value;
}

std::string trim_ascii(const std::string& value) {
  const auto is_space = [](unsigned char character) {
    return character == ' ' || character == '\t' || character == '\n' || character == '\r' ||
           character == '\f' || character == '\v';
  };
  std::size_t begin = 0;
  std::size_t end = value.size();
  while (begin < end && is_space(static_cast<unsigned char>(value[begin]))) begin += 1;
  while (end > begin && is_space(static_cast<unsigned char>(value[end - 1]))) end -= 1;
  return value.substr(begin, end - begin);
}

std::string base64_decode(const std::string& encoded, bool& ok) {
  static const std::string alphabet =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::array<int, 256> lookup{};
  lookup.fill(-1);
  for (int index = 0; index < 64; ++index) {
    lookup[static_cast<unsigned char>(alphabet[static_cast<std::size_t>(index)])] = index;
  }
  std::string result;
  int accumulator = 0;
  int bits = 0;
  for (const char character : encoded) {
    const unsigned char byte = static_cast<unsigned char>(character);
    if (byte == '=') break;
    if (byte == '\n' || byte == '\r' || byte == ' ' || byte == '\t') continue;
    const int value = lookup[byte];
    if (value < 0) {
      ok = false;
      return {};
    }
    accumulator = (accumulator << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      result.push_back(static_cast<char>((accumulator >> bits) & 0xff));
    }
  }
  ok = true;
  return result;
}

JsonValue canonicalize(const JsonValue& value) {
  switch (value.type()) {
    case JsonValue::Type::Array: {
      JsonValue::Array result;
      for (const auto& member : value.as_array()) result.push_back(canonicalize(member));
      return JsonValue(std::move(result));
    }
    case JsonValue::Type::Object: {
      std::vector<std::string> keys;
      keys.reserve(value.as_object().size());
      for (const auto& [name, member] : value.as_object().entries()) keys.push_back(name);
      std::sort(keys.begin(), keys.end());
      JsonObject result;
      for (const std::string& key : keys) {
        const JsonValue* member = value.as_object().find(key);
        result.set(key, canonicalize(*member));
      }
      return JsonValue(std::move(result));
    }
    default: return value;
  }
}

JsonValue make_string_array(const std::vector<std::string>& values) {
  JsonValue::Array array;
  array.reserve(values.size());
  for (const std::string& value : values) array.emplace_back(value);
  return JsonValue(std::move(array));
}

JsonValue directed_graph_closure(const JsonValue& value) {
  const bool graph_valid = value.is_object();
  static const JsonObject kEmptyObject;
  static const JsonValue::Array kEmptyArray;
  const JsonObject& graph = graph_valid ? value.as_object() : kEmptyObject;

  const JsonValue* node_ids_value = graph.find("nodeIds");
  const JsonValue* edges_value = graph.find("edges");
  const JsonValue* root_ids_value = graph.find("rootNodeIds");
  const JsonValue* terminal_ids_value = graph.find("terminalNodeIds");

  const JsonValue::Array& declared_node_ids =
      (node_ids_value != nullptr && node_ids_value->is_array()) ? node_ids_value->as_array()
                                                                : kEmptyArray;
  const JsonValue::Array& declared_edges =
      (edges_value != nullptr && edges_value->is_array()) ? edges_value->as_array() : kEmptyArray;
  const JsonValue::Array& declared_root_ids =
      (root_ids_value != nullptr && root_ids_value->is_array()) ? root_ids_value->as_array()
                                                                : kEmptyArray;
  const JsonValue::Array& declared_terminal_ids =
      (terminal_ids_value != nullptr && terminal_ids_value->is_array())
          ? terminal_ids_value->as_array()
          : kEmptyArray;

  std::vector<std::pair<std::string, std::string>> findings;
  std::set<std::string> finding_keys;
  const auto add_finding = [&](const std::string& code, const std::string& subject) {
    std::string key = code;
    key.push_back('\0');
    key += subject;
    if (!finding_keys.insert(key).second) return;
    findings.emplace_back(code, subject);
  };
  const auto display = [](const JsonValue& item) -> std::string {
    if (item.is_null()) return "";
    if (item.is_string()) return item.as_string();
    return coerce_text(item);
  };

  if (!graph_valid) add_finding("GRAPH_INPUT_INVALID", "input");
  if (node_ids_value == nullptr || !node_ids_value->is_array()) {
    add_finding("GRAPH_NODE_IDS_REQUIRED", "nodeIds");
  }
  if (edges_value == nullptr || !edges_value->is_array()) {
    add_finding("GRAPH_EDGES_REQUIRED", "edges");
  }
  if (root_ids_value == nullptr || !root_ids_value->is_array()) {
    add_finding("GRAPH_ROOT_NODE_IDS_REQUIRED", "rootNodeIds");
  }
  if (terminal_ids_value == nullptr || !terminal_ids_value->is_array()) {
    add_finding("GRAPH_TERMINAL_NODE_IDS_REQUIRED", "terminalNodeIds");
  }

  std::map<std::string, int> node_counts;
  for (const auto& raw : declared_node_ids) {
    if (!raw.is_string() || raw.as_string().empty()) {
      add_finding("GRAPH_NODE_ID_INVALID", display(raw));
      continue;
    }
    node_counts[raw.as_string()] += 1;
  }
  for (const auto& [node_id, count] : node_counts) {
    if (count > 1) add_finding("GRAPH_NODE_ID_DUPLICATE", node_id);
  }
  std::vector<std::string> node_ids;
  node_ids.reserve(node_counts.size());
  for (const auto& [node_id, count] : node_counts) node_ids.push_back(node_id);
  std::sort(node_ids.begin(), node_ids.end());
  const std::set<std::string> node_set(node_ids.begin(), node_ids.end());

  struct Edge {
    std::string edge_id;
    std::string from;
    std::string to;
  };

  std::map<std::string, int> edge_counts;
  std::vector<Edge> edges;
  for (const auto& raw : declared_edges) {
    if (!raw.is_object()) {
      add_finding("GRAPH_EDGE_INVALID", "");
      continue;
    }
    const JsonValue* edge_id = raw.as_object().find("edgeId");
    const JsonValue* from = raw.as_object().find("from");
    const JsonValue* to = raw.as_object().find("to");
    const bool valid = edge_id != nullptr && edge_id->is_string() && !edge_id->as_string().empty() &&
                       from != nullptr && from->is_string() && !from->as_string().empty() &&
                       to != nullptr && to->is_string() && !to->as_string().empty();
    if (!valid) {
      add_finding("GRAPH_EDGE_INVALID",
                  (edge_id != nullptr && edge_id->is_string()) ? edge_id->as_string() : "");
      continue;
    }
    edge_counts[edge_id->as_string()] += 1;
    edges.push_back({edge_id->as_string(), from->as_string(), to->as_string()});
  }
  for (const auto& [edge_id, count] : edge_counts) {
    if (count > 1) add_finding("GRAPH_EDGE_ID_DUPLICATE", edge_id);
  }
  std::sort(edges.begin(), edges.end(), [](const Edge& left, const Edge& right) {
    if (left.edge_id != right.edge_id) return left.edge_id < right.edge_id;
    if (left.from != right.from) return left.from < right.from;
    return left.to < right.to;
  });
  for (const Edge& edge : edges) {
    if (node_set.find(edge.from) == node_set.end()) {
      add_finding("GRAPH_EDGE_SOURCE_UNRESOLVED", edge.edge_id);
    }
    if (node_set.find(edge.to) == node_set.end()) {
      add_finding("GRAPH_EDGE_TARGET_UNRESOLVED", edge.edge_id);
    }
  }

  const auto normalize_declared_nodes =
      [&](const JsonValue::Array& values, const std::string& invalid_code,
          const std::string& invalid_identity_code) {
        for (const auto& raw : values) {
          if (!raw.is_string() || raw.as_string().empty()) {
            add_finding(invalid_identity_code, display(raw));
          }
        }
        std::vector<std::string> normalized;
        std::set<std::string> seen;
        for (const auto& raw : values) {
          if (raw.is_string() && !raw.as_string().empty() && seen.insert(raw.as_string()).second) {
            normalized.push_back(raw.as_string());
          }
        }
        std::sort(normalized.begin(), normalized.end());
        for (const std::string& node_id : normalized) {
          if (node_set.find(node_id) == node_set.end()) add_finding(invalid_code, node_id);
        }
        std::vector<std::string> resolved;
        for (const std::string& node_id : normalized) {
          if (node_set.find(node_id) != node_set.end()) resolved.push_back(node_id);
        }
        return resolved;
      };

  const std::vector<std::string> root_node_ids = normalize_declared_nodes(
      declared_root_ids, "GRAPH_ROOT_NODE_UNRESOLVED", "GRAPH_ROOT_NODE_ID_INVALID");
  const std::vector<std::string> terminal_node_ids = normalize_declared_nodes(
      declared_terminal_ids, "GRAPH_TERMINAL_NODE_UNRESOLVED", "GRAPH_TERMINAL_NODE_ID_INVALID");
  const std::set<std::string> terminal_set(terminal_node_ids.begin(), terminal_node_ids.end());

  std::sort(findings.begin(), findings.end(), [](const auto& left, const auto& right) {
    if (left.first != right.first) return left.first < right.first;
    return left.second < right.second;
  });

  std::set<std::string> distinct_edge_ids;
  for (const Edge& edge : edges) distinct_edge_ids.insert(edge.edge_id);
  const std::vector<std::string> sorted_edge_ids(distinct_edge_ids.begin(), distinct_edge_ids.end());

  if (!findings.empty()) {
    JsonObject rejected;
    rejected.set("disposition", JsonValue("REJECTED"));
    rejected.set("nodeIds", make_string_array(node_ids));
    rejected.set("edgeIds", make_string_array(sorted_edge_ids));
    rejected.set("rootNodeIds", make_string_array(root_node_ids));
    rejected.set("terminalNodeIds", make_string_array(terminal_node_ids));
    rejected.set("reachableNodeIds", JsonValue(JsonValue::Array{}));
    rejected.set("unreachableNodeIds", make_string_array(node_ids));
    rejected.set("traversalNodeIds", JsonValue(JsonValue::Array{}));
    rejected.set("traversalEdgeIds", JsonValue(JsonValue::Array{}));
    rejected.set("reachablePairs", JsonValue(JsonValue::Array{}));
    rejected.set("terminalReachability", JsonValue(JsonValue::Array{}));
    rejected.set("cycleComponents", JsonValue(JsonValue::Array{}));
    rejected.set("cycleEdgeIds", JsonValue(JsonValue::Array{}));
    rejected.set("fixedPointPasses", JsonValue(0.0));
    JsonValue::Array finding_values;
    for (const auto& [code, subject] : findings) {
      JsonObject finding;
      finding.set("code", JsonValue(code));
      finding.set("subjectId", JsonValue(subject));
      finding_values.emplace_back(std::move(finding));
    }
    rejected.set("findings", JsonValue(std::move(finding_values)));
    return JsonValue(std::move(rejected));
  }

  std::map<std::string, std::vector<Edge>> adjacency;
  for (const std::string& node_id : node_ids) adjacency[node_id] = {};
  for (const Edge& edge : edges) adjacency[edge.from].push_back(edge);
  for (auto& [node_id, outgoing] : adjacency) {
    std::sort(outgoing.begin(), outgoing.end(), [](const Edge& left, const Edge& right) {
      if (left.to != right.to) return left.to < right.to;
      return left.edge_id < right.edge_id;
    });
  }

  std::map<std::string, std::pair<std::vector<std::string>, int>> closures;
  for (const std::string& node_id : node_ids) {
    std::set<std::string> reached;
    reached.insert(node_id);
    std::vector<std::string> frontier{node_id};
    int passes = 0;
    while (!frontier.empty()) {
      std::set<std::string> next;
      std::sort(frontier.begin(), frontier.end());
      for (const std::string& current : frontier) {
        for (const Edge& edge : adjacency[current]) {
          if (reached.insert(edge.to).second) next.insert(edge.to);
        }
      }
      frontier.assign(next.begin(), next.end());
      passes += 1;
    }
    closures[node_id] = {std::vector<std::string>(reached.begin(), reached.end()), passes};
  }

  JsonValue::Array reachable_pairs;
  for (const std::string& from : node_ids) {
    for (const std::string& to : closures[from].first) {
      JsonObject pair;
      pair.set("from", JsonValue(from));
      pair.set("to", JsonValue(to));
      reachable_pairs.emplace_back(std::move(pair));
    }
  }

  std::set<std::string> reachable_node_set;
  for (const std::string& root : root_node_ids) {
    for (const std::string& reached : closures[root].first) reachable_node_set.insert(reached);
  }
  const std::vector<std::string> reachable_node_ids(reachable_node_set.begin(),
                                                    reachable_node_set.end());
  std::vector<std::string> unreachable_node_ids;
  for (const std::string& node_id : node_ids) {
    if (reachable_node_set.find(node_id) == reachable_node_set.end()) {
      unreachable_node_ids.push_back(node_id);
    }
  }

  std::vector<std::string> traversal_node_ids;
  std::vector<std::string> traversal_edge_ids;
  std::set<std::string> traversed_nodes;
  std::set<std::string> traversed_edges;
  std::vector<std::string> frontier = root_node_ids;
  while (!frontier.empty()) {
    const std::string node_id = frontier.front();
    frontier.erase(frontier.begin());
    if (!traversed_nodes.insert(node_id).second) continue;
    traversal_node_ids.push_back(node_id);
    for (const Edge& edge : adjacency[node_id]) {
      if (traversed_edges.insert(edge.edge_id).second) traversal_edge_ids.push_back(edge.edge_id);
      if (traversed_nodes.find(edge.to) == traversed_nodes.end()) frontier.push_back(edge.to);
    }
    std::sort(frontier.begin(), frontier.end());
  }

  JsonValue::Array terminal_reachability;
  for (const std::string& node_id : node_ids) {
    std::vector<std::string> terminals;
    for (const std::string& reached : closures[node_id].first) {
      if (terminal_set.find(reached) != terminal_set.end()) terminals.push_back(reached);
    }
    JsonObject entry;
    entry.set("nodeId", JsonValue(node_id));
    entry.set("terminalNodeIds", make_string_array(terminals));
    terminal_reachability.emplace_back(std::move(entry));
  }

  std::set<std::string> assigned_cycle_nodes;
  std::vector<std::vector<std::string>> cycle_components;
  for (const std::string& node_id : node_ids) {
    if (assigned_cycle_nodes.find(node_id) != assigned_cycle_nodes.end()) continue;
    std::vector<std::string> mutually_reachable;
    for (const std::string& candidate : node_ids) {
      const auto& from_reached = closures[node_id].first;
      const auto& candidate_reached = closures[candidate].first;
      if (std::find(from_reached.begin(), from_reached.end(), candidate) != from_reached.end() &&
          std::find(candidate_reached.begin(), candidate_reached.end(), node_id) !=
              candidate_reached.end()) {
        mutually_reachable.push_back(candidate);
      }
    }
    bool has_self_loop = false;
    for (const Edge& edge : edges) {
      if (edge.from == node_id && edge.to == node_id) {
        has_self_loop = true;
        break;
      }
    }
    if (mutually_reachable.size() > 1 || has_self_loop) {
      for (const std::string& member : mutually_reachable) assigned_cycle_nodes.insert(member);
      cycle_components.push_back(mutually_reachable);
    }
  }
  std::sort(cycle_components.begin(), cycle_components.end(),
            [](const std::vector<std::string>& left, const std::vector<std::string>& right) {
              std::string left_key;
              for (const auto& value : left) {
                left_key += value;
                left_key.push_back('\0');
              }
              std::string right_key;
              for (const auto& value : right) {
                right_key += value;
                right_key.push_back('\0');
              }
              return left_key < right_key;
            });
  std::map<std::string, int> cycle_component_by_node;
  for (std::size_t index = 0; index < cycle_components.size(); ++index) {
    for (const std::string& node_id : cycle_components[index]) {
      cycle_component_by_node[node_id] = static_cast<int>(index);
    }
  }
  std::vector<std::string> cycle_edge_ids;
  for (const Edge& edge : edges) {
    const auto from = cycle_component_by_node.find(edge.from);
    const auto to = cycle_component_by_node.find(edge.to);
    if (from != cycle_component_by_node.end() && to != cycle_component_by_node.end() &&
        from->second == to->second) {
      cycle_edge_ids.push_back(edge.edge_id);
    }
  }
  std::sort(cycle_edge_ids.begin(), cycle_edge_ids.end());

  int fixed_point_passes = 0;
  for (const auto& [node_id, closure] : closures) {
    fixed_point_passes = std::max(fixed_point_passes, closure.second);
  }

  JsonValue::Array components;
  for (const auto& component : cycle_components) components.push_back(make_string_array(component));

  std::vector<std::string> edge_ids;
  for (const Edge& edge : edges) edge_ids.push_back(edge.edge_id);

  JsonObject closed;
  closed.set("disposition", JsonValue("CLOSED"));
  closed.set("nodeIds", make_string_array(node_ids));
  closed.set("edgeIds", make_string_array(edge_ids));
  closed.set("rootNodeIds", make_string_array(root_node_ids));
  closed.set("terminalNodeIds", make_string_array(terminal_node_ids));
  closed.set("reachableNodeIds", make_string_array(reachable_node_ids));
  closed.set("unreachableNodeIds", make_string_array(unreachable_node_ids));
  closed.set("traversalNodeIds", make_string_array(traversal_node_ids));
  closed.set("traversalEdgeIds", make_string_array(traversal_edge_ids));
  closed.set("reachablePairs", JsonValue(std::move(reachable_pairs)));
  closed.set("terminalReachability", JsonValue(std::move(terminal_reachability)));
  closed.set("cycleComponents", JsonValue(std::move(components)));
  closed.set("cycleEdgeIds", make_string_array(cycle_edge_ids));
  closed.set("fixedPointPasses", JsonValue(static_cast<double>(fixed_point_passes)));
  closed.set("findings", JsonValue(JsonValue::Array{}));
  return JsonValue(std::move(closed));
}

JsonValue evaluate_collection(const std::string& operation, const JsonValue& object,
                              const Scope& scope) {
  const JsonValue* from_expression = field(object, "from");
  JsonValue source = from_expression != nullptr ? evaluate(*from_expression, scope) : JsonValue();
  if (!source.is_array()) refuse("OPERAND_NOT_ARRAY");
  const std::string alias = text_field(object, "as");
  const JsonValue::Array& items = source.as_array();
  JsonValue::Array result;
  for (std::size_t index = 0; index < items.size(); ++index) {
    Scope next = scope;
    next[alias] = items[index];
    next[alias + "Index"] = JsonValue(static_cast<double>(index));
    if (operation == "map" || operation == "flat-map") {
      const JsonValue* value_expression = field(object, "value");
      JsonValue mapped = value_expression != nullptr ? evaluate(*value_expression, next) : JsonValue();
      if (operation == "flat-map" && mapped.is_array()) {
        for (const auto& member : mapped.as_array()) result.push_back(member);
      } else {
        result.push_back(std::move(mapped));
      }
      continue;
    }
    const JsonValue* where_expression = field(object, "where");
    const bool matched = truthy(where_expression != nullptr ? evaluate(*where_expression, next)
                                                             : JsonValue());
    if (operation == "filter") {
      if (matched) result.push_back(items[index]);
    } else if (operation == "find") {
      if (matched) return items[index];
    } else if (operation == "some") {
      if (matched) return JsonValue(true);
    } else if (operation == "every") {
      if (!matched) return JsonValue(false);
    }
  }
  if (operation == "some") return JsonValue(false);
  if (operation == "every") return JsonValue(true);
  if (operation == "find") return JsonValue();
  return JsonValue(std::move(result));
}

JsonValue evaluate(const JsonValue& expression, const Scope& scope) {
  if (!expression.is_object()) return expression;
  const JsonValue& object = expression;
  const JsonValue* op_value = field(object, "op");
  const std::string operation = (op_value != nullptr && op_value->is_string())
                                    ? op_value->as_string()
                                    : std::string();

  if (operation == "literal") {
    const JsonValue* value = field(object, "value");
    return value != nullptr ? *value : JsonValue();
  }
  if (operation == "path") {
    std::string from = text_field(object, "from");
    if (from.empty()) from = "input";
    static const JsonValue kNull;
    const auto found = scope.find(from);
    const JsonValue& source = found != scope.end() ? found->second : kNull;
    return value_at(source, text_field(object, "path"));
  }
  if (operation == "bind-path") {
    // Clone the carrier binding and bind the evaluated value at a dotted path,
    // replacing any non-object intermediate with an object
    // (conformance/execution-graph/mechanics/bind-path.v1).
    const JsonValue* value_expression = field(object, "value");
    const JsonValue value = value_expression != nullptr ? evaluate(*value_expression, scope) : JsonValue();
    std::string from = text_field(object, "from");
    if (from.empty()) from = "input";
    const auto carrier = scope.find(from);
    if (carrier == scope.end() || !carrier->second.is_object()) refuse("OPERAND_NOT_OBJECT");
    const JsonValue* path_value = field(object, "path");
    if (path_value == nullptr || !path_value->is_string()) refuse("OPERAND_NOT_TEXT");
    std::vector<std::string> segments;
    std::string segment;
    for (const char character : path_value->as_string() + ".") {
      if (character != '.') { segment.push_back(character); continue; }
      if (segment.empty()) refuse("PATH_NOT_DECLARED");
      segments.push_back(segment);
      segment.clear();
    }
    for (const auto& name : segments) {
      if (name == "__proto__" || name == "prototype" || name == "constructor") refuse("PROTOTYPE_SEGMENT_REJECTED");
    }
    const auto member_of = [](JsonValue& object, const std::string& name) -> JsonValue& {
      for (auto& [key, member] : object.as_object().entries()) {
        if (key == name) return member;
      }
      throw Refusal{"PATH_NOT_DECLARED"};
    };
    JsonValue result = carrier->second;
    JsonValue* current = &result;
    for (std::size_t index = 0; index + 1 < segments.size(); ++index) {
      const JsonValue* next = current->as_object().find(segments[index]);
      if (next == nullptr || !next->is_object()) current->as_object().set(segments[index], JsonValue(JsonObject{}));
      current = &member_of(*current, segments[index]);
    }
    current->as_object().set(segments.back(), value);
    return result;
  }
  if (operation == "object") {
    JsonObject result;
    const JsonValue* fields = field(object, "fields");
    if (fields != nullptr && fields->is_object()) {
      for (const auto& [name, value] : fields->as_object().entries()) {
        result.set(name, evaluate(value, scope));
      }
    }
    return JsonValue(std::move(result));
  }
  if (operation == "array") {
    JsonValue::Array result;
    const JsonValue* items = field(object, "items");
    if (items != nullptr && items->is_array()) {
      for (const auto& item : items->as_array()) result.push_back(evaluate(item, scope));
    }
    return JsonValue(std::move(result));
  }
  if (operation == "merge") {
    std::vector<JsonValue> values;
    const JsonValue* list = field(object, "values");
    if (list != nullptr && list->is_array()) {
      for (const auto& item : list->as_array()) values.push_back(evaluate(item, scope));
    }
    for (const JsonValue& value : values) {
      if (!value.is_null() && !value.is_object()) refuse("OPERAND_NOT_OBJECT");
    }
    JsonObject result;
    for (const JsonValue& value : values) {
      if (!value.is_object()) continue;
      for (const auto& [name, member] : value.as_object().entries()) result.set(name, member);
    }
    return JsonValue(std::move(result));
  }
  if (operation == "map" || operation == "flat-map" || operation == "filter" ||
      operation == "find" || operation == "some" || operation == "every") {
    return evaluate_collection(operation, object, scope);
  }
  if (operation == "includes") {
    const JsonValue* container_expression = field(object, "in");
    const JsonValue* target_expression = field(object, "value");
    JsonValue container =
        container_expression != nullptr ? evaluate(*container_expression, scope) : JsonValue();
    JsonValue target =
        target_expression != nullptr ? evaluate(*target_expression, scope) : JsonValue();
    if (container.is_string()) {
      if (!target.is_string()) refuse("OPERAND_NOT_ADMITTED");
      return JsonValue(container.as_string().find(target.as_string()) != std::string::npos);
    }
    if (container.is_array()) {
      for (const auto& member : container.as_array()) {
        if (strict_equal(member, target)) return JsonValue(true);
      }
      return JsonValue(false);
    }
    refuse("OPERAND_NOT_ADMITTED");
  }
  if (operation == "intersects") {
    const JsonValue* left_expression = field(object, "left");
    const JsonValue* right_expression = field(object, "right");
    JsonValue left = left_expression != nullptr ? evaluate(*left_expression, scope) : JsonValue();
    JsonValue right = right_expression != nullptr ? evaluate(*right_expression, scope) : JsonValue();
    if (!left.is_array() || !right.is_array()) refuse("OPERAND_NOT_ARRAY");
    for (const auto& left_member : left.as_array()) {
      for (const auto& right_member : right.as_array()) {
        if (strict_equal(left_member, right_member)) return JsonValue(true);
      }
    }
    return JsonValue(false);
  }
  if (operation == "equals") {
    const JsonValue* left_expression = field(object, "left");
    const JsonValue* right_expression = field(object, "right");
    JsonValue left = left_expression != nullptr ? evaluate(*left_expression, scope) : JsonValue();
    JsonValue right = right_expression != nullptr ? evaluate(*right_expression, scope) : JsonValue();
    if (!left.is_primitive() || !right.is_primitive()) refuse("OPERAND_NOT_PRIMITIVE");
    return JsonValue(strict_equal(left, right));
  }
  if (operation == "length") {
    const JsonValue* value_expression = field(object, "value");
    JsonValue value = value_expression != nullptr ? evaluate(*value_expression, scope) : JsonValue();
    if (value.is_string()) return JsonValue(static_cast<double>(utf8_length(value.as_string())));
    if (value.is_array()) return JsonValue(static_cast<double>(value.as_array().size()));
    refuse("OPERAND_NOT_MEASURABLE");
  }
  if (operation == "greater-than") {
    const JsonValue* left_expression = field(object, "left");
    const JsonValue* right_expression = field(object, "right");
    JsonValue left = left_expression != nullptr ? evaluate(*left_expression, scope) : JsonValue();
    JsonValue right = right_expression != nullptr ? evaluate(*right_expression, scope) : JsonValue();
    if (left.is_number() && right.is_number()) {
      return JsonValue(left.as_number() > right.as_number());
    }
    if (left.is_string() && right.is_string()) {
      return JsonValue(left.as_string() > right.as_string());
    }
    refuse("OPERAND_NOT_ORDERED");
  }
  if (operation == "add" || operation == "subtract" || operation == "multiply" ||
      operation == "divide" || operation == "modulo") {
    const JsonValue* left_expression = field(object, "left");
    const JsonValue* right_expression = field(object, "right");
    JsonValue left = left_expression != nullptr ? evaluate(*left_expression, scope) : JsonValue();
    JsonValue right = right_expression != nullptr ? evaluate(*right_expression, scope) : JsonValue();
    return integer_arithmetic(left, right, operation);
  }
  if (operation == "if") {
    const JsonValue* when_expression = field(object, "when");
    const bool condition =
        truthy(when_expression != nullptr ? evaluate(*when_expression, scope) : JsonValue());
    const JsonValue* branch = field(object, condition ? "then" : "else");
    return branch != nullptr ? evaluate(*branch, scope) : JsonValue();
  }
  if (operation == "refuse") {
    // The expression's own refuse, marked declared (value-graph-cell-outcome.v1).
    const JsonValue* code = field(object, "code");
    throw Refusal{code != nullptr && code->is_string() ? code->as_string() : std::string(), true};
  }
  if (operation == "type") {
    // The declared type name of a value, as the other kernels name it.
    const JsonValue* value_expression = field(object, "value");
    const JsonValue value = value_expression != nullptr ? evaluate(*value_expression, scope) : JsonValue();
    return JsonValue(std::string(value.is_null()      ? "null"
                                 : value.is_boolean() ? "boolean"
                                 : value.is_number()  ? "number"
                                 : value.is_string()  ? "string"
                                 : value.is_array()   ? "array"
                                                      : "object"));
  }
  if (operation == "unique") {
    const JsonValue* value_expression = field(object, "value");
    JsonValue value = value_expression != nullptr ? evaluate(*value_expression, scope) : JsonValue();
    if (!value.is_array()) refuse("OPERAND_NOT_PRIMITIVE");
    JsonValue::Array result;
    for (const auto& member : value.as_array()) {
      if (!member.is_primitive()) refuse("OPERAND_NOT_PRIMITIVE");
      bool duplicate = false;
      for (const auto& prior : result) {
        if (strict_equal(prior, member)) {
          duplicate = true;
          break;
        }
      }
      if (!duplicate) result.push_back(member);
    }
    return JsonValue(std::move(result));
  }
  if (operation == "object-values") {
    const JsonValue* value_expression = field(object, "value");
    JsonValue value = value_expression != nullptr ? evaluate(*value_expression, scope) : JsonValue();
    if (!value.is_object()) refuse("OPERAND_NOT_OBJECT");
    std::vector<std::string> keys;
    keys.reserve(value.as_object().size());
    for (const auto& [name, member] : value.as_object().entries()) keys.push_back(name);
    std::sort(keys.begin(), keys.end());
    JsonValue::Array result;
    for (const std::string& key : keys) result.push_back(*value.as_object().find(key));
    return JsonValue(std::move(result));
  }
  if (operation == "join") {
    const JsonValue* value_expression = field(object, "value");
    JsonValue value = value_expression != nullptr ? evaluate(*value_expression, scope) : JsonValue();
    if (!value.is_array()) refuse("OPERAND_NOT_PRIMITIVE");
    const std::string separator = text_field(object, "separator");
    std::string text;
    bool first = true;
    for (const auto& member : value.as_array()) {
      if (!first) text += separator;
      first = false;
      if (member.is_null()) continue;
      if (member.is_boolean()) {
        text += member.as_boolean() ? "true" : "false";
      } else if (member.is_number()) {
        text += number_text(member.as_number());
      } else if (member.is_string()) {
        text += member.as_string();
      } else {
        refuse("OPERAND_NOT_PRIMITIVE");
      }
    }
    return JsonValue(std::move(text));
  }
  if (operation == "format") {
    std::string text = text_field(object, "template");
    const JsonValue* values = field(object, "values");
    if (values != nullptr && values->is_object()) {
      for (const auto& [key, expression_value] : values->as_object().entries()) {
        JsonValue evaluated = evaluate(expression_value, scope);
        std::string replacement;
        if (evaluated.is_null()) replacement = "null";
        else if (evaluated.is_boolean()) replacement = evaluated.as_boolean() ? "true" : "false";
        else if (evaluated.is_number()) replacement = number_text(evaluated.as_number());
        else if (evaluated.is_string()) replacement = evaluated.as_string();
        else refuse("OPERAND_NOT_PRIMITIVE");
        replace_all(text, "{" + key + "}", replacement);
      }
    }
    return JsonValue(std::move(text));
  }
  if (operation == "trim" || operation == "lower-case" || operation == "escape-html" ||
      operation == "sha256" || operation == "base64-decode-utf8") {
    const JsonValue* value_expression = field(object, "value");
    JsonValue value = value_expression != nullptr ? evaluate(*value_expression, scope) : JsonValue();
    const std::string text = coerce_text(value);
    if (operation == "trim") return JsonValue(trim_ascii(text));
    if (operation == "lower-case") return JsonValue(lower_ascii(text));
    if (operation == "escape-html") return JsonValue(escape_html(text));
    if (operation == "sha256") return JsonValue(sda::platform::sha256_hex(text));
    bool ok = false;
    const std::string decoded = base64_decode(text, ok);
    if (!ok) refuse("OPERAND_NOT_ADMITTED");
    return JsonValue(decoded);
  }
  if (operation == "json-stringify") {
    const JsonValue* value_expression = field(object, "value");
    JsonValue value = value_expression != nullptr ? evaluate(*value_expression, scope) : JsonValue();
    return JsonValue(stringify_ordered_json(value));
  }
  if (operation == "canonicalize") {
    const JsonValue* value_expression = field(object, "value");
    JsonValue value = value_expression != nullptr ? evaluate(*value_expression, scope) : JsonValue();
    return canonicalize(value);
  }
  if (operation == "directed-graph-closure") {
    const JsonValue* value_expression = field(object, "value");
    JsonValue value = value_expression != nullptr ? evaluate(*value_expression, scope) : JsonValue();
    return directed_graph_closure(value);
  }
  if (operation == "parse-json") {
    const JsonValue* value_expression = field(object, "value");
    JsonValue value = value_expression != nullptr ? evaluate(*value_expression, scope) : JsonValue();
    if (!value.is_string()) refuse("OPERAND_NOT_PRIMITIVE");
    try {
      return parse_ordered_json(value.as_string());
    } catch (const JsonParseError&) {
      refuse("VALUE_NOT_PARSABLE");
    }
  }
  if (operation == "try-parse-json") {
    const JsonValue* value_expression = field(object, "value");
    JsonValue value = value_expression != nullptr ? evaluate(*value_expression, scope) : JsonValue();
    JsonObject result;
    result.set("disposition", JsonValue("NOT_PARSED"));
    result.set("value", JsonValue());
    if (value.is_string()) {
      try {
        JsonValue parsed = parse_ordered_json(value.as_string());
        result.set("disposition", JsonValue("PARSED"));
        result.set("value", std::move(parsed));
      } catch (const JsonParseError&) {
      }
    }
    return JsonValue(std::move(result));
  }
  if (operation == "let") {
    Scope next = scope;
    const JsonValue* bindings = field(object, "bindings");
    if (bindings != nullptr && bindings->is_object()) {
      for (const auto& [name, binding] : bindings->as_object().entries()) {
        next[name] = evaluate(binding, next);
      }
    }
    const JsonValue* value_expression = field(object, "value");
    return value_expression != nullptr ? evaluate(*value_expression, next) : JsonValue();
  }

  refuse("MISSING_SDA_PLATFORM_CAPABILITY");
}

}  // namespace

JsonValue evaluate_expression(const JsonValue& expression, const JsonValue& input,
                              const JsonValue& root) {
  Scope scope;
  scope["input"] = input;
  scope["root"] = root;
  return evaluate(expression, scope);
}

JsonValue evaluate_in_scope(const JsonValue& expression, const JsonValue& scope) {
  Scope bindings;
  if (scope.is_object()) {
    for (const auto& [name, value] : scope.as_object().entries()) bindings[name] = value;
  }
  return evaluate(expression, bindings);
}

}  // namespace sda::graph
