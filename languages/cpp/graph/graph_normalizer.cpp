#include "graph_normalizer.hpp"

#include <algorithm>
#include <array>
#include <cstddef>
#include <string>
#include <utility>
#include <vector>

#include "platform/sha256.hpp"

namespace sda::graph {
namespace {

const JsonValue* member(const JsonValue& value, std::string_view key) {
  if (!value.is_object()) return nullptr;
  return value.as_object().find(key);
}

std::string text_of(const JsonValue& value, std::string_view key) {
  const JsonValue* found = member(value, key);
  return (found != nullptr && found->is_string()) ? found->as_string() : std::string();
}

std::string js_to_string(const JsonValue& value) {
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
        result += js_to_string(items[index]);
      }
      return result;
    }
    case JsonValue::Type::Object: return "[object Object]";
  }
  return std::string();
}

const std::array<int, 256>& primary_weights() {
  static const std::array<int, 256> weights = [] {
    std::array<int, 256> table{};
    table.fill(1 << 20);
    const std::string order =
        " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$0123456789abcdefghijklmnopqrstuvwxyz";
    for (std::size_t position = 0; position < order.size(); ++position) {
      table[static_cast<unsigned char>(order[position])] = static_cast<int>(position);
    }
    for (char character = 'A'; character <= 'Z'; ++character) {
      table[static_cast<unsigned char>(character)] =
          table[static_cast<unsigned char>(character - 'A' + 'a')];
    }
    return table;
  }();
  return weights;
}

const std::array<int, 256>& secondary_weights() {
  static const std::array<int, 256> weights = [] {
    std::array<int, 256> table{};
    table.fill(1 << 20);
    const std::string order = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$0123456789";
    for (std::size_t position = 0; position < order.size(); ++position) {
      table[static_cast<unsigned char>(order[position])] = static_cast<int>(position);
    }
    int position = static_cast<int>(order.size());
    for (char character = 'a'; character <= 'z'; ++character) {
      table[static_cast<unsigned char>(character)] = position;
      table[static_cast<unsigned char>(character - 32)] = position + 1;
      position += 2;
    }
    return table;
  }();
  return weights;
}

void sort_string_array(JsonValue& object, const std::string& key, bool collated) {
  const JsonValue* array = member(object, key);
  if (array == nullptr || !array->is_array()) return;
  JsonValue::Array items = array->as_array();
  if (collated) {
    std::stable_sort(items.begin(), items.end(),
                     [](const JsonValue& left, const JsonValue& right) {
                       return locale_compare(js_to_string(left), js_to_string(right)) < 0;
                     });
  } else {
    std::stable_sort(items.begin(), items.end(),
                     [](const JsonValue& left, const JsonValue& right) {
                       return js_to_string(left) < js_to_string(right);
                     });
  }
  object.as_object().set(key, JsonValue(std::move(items)));
}

void sort_array_by(JsonValue& object, const std::string& array_key, const std::string& field) {
  const JsonValue* array = member(object, array_key);
  if (array == nullptr || !array->is_array()) return;
  JsonValue::Array items = array->as_array();
  std::stable_sort(items.begin(), items.end(),
                   [&](const JsonValue& left, const JsonValue& right) {
                     return locale_compare(text_of(left, field), text_of(right, field)) < 0;
                   });
  object.as_object().set(array_key, JsonValue(std::move(items)));
}

}  // namespace

int locale_compare(const std::string& left, const std::string& right) {
  const auto& primary = primary_weights();
  const auto& secondary = secondary_weights();
  const std::size_t limit = std::min(left.size(), right.size());
  for (std::size_t index = 0; index < limit; ++index) {
    const int left_weight = primary[static_cast<unsigned char>(left[index])];
    const int right_weight = primary[static_cast<unsigned char>(right[index])];
    if (left_weight != right_weight) return left_weight < right_weight ? -1 : 1;
  }
  if (left.size() != right.size()) return left.size() < right.size() ? -1 : 1;
  for (std::size_t index = 0; index < limit; ++index) {
    const int left_weight = secondary[static_cast<unsigned char>(left[index])];
    const int right_weight = secondary[static_cast<unsigned char>(right[index])];
    if (left_weight != right_weight) return left_weight < right_weight ? -1 : 1;
  }
  return 0;
}

namespace {

JsonValue canonicalize(const JsonValue& value) {
  if (value.is_array()) {
    JsonValue::Array output;
    output.reserve(value.as_array().size());
    for (const JsonValue& item : value.as_array()) output.push_back(canonicalize(item));
    return JsonValue(std::move(output));
  }
  if (value.is_object()) {
    std::vector<const JsonObject::Entry*> entries;
    entries.reserve(value.as_object().size());
    for (const auto& entry : value.as_object().entries()) entries.push_back(&entry);
    std::sort(entries.begin(), entries.end(),
              [](const JsonObject::Entry* left, const JsonObject::Entry* right) {
                return left->first < right->first;
              });
    JsonObject output;
    for (const JsonObject::Entry* entry : entries) {
      output.set(entry->first, canonicalize(entry->second));
    }
    return JsonValue(std::move(output));
  }
  return value;
}

}  // namespace

std::string canonical_json_text(const JsonValue& value) {
  return stringify_ordered_json(canonicalize(value));
}

std::string sha256_value(const JsonValue& value) {
  return "sha256:" + sda::platform::sha256_hex(canonical_json_text(value));
}

JsonValue normalize_graph(const JsonValue& graph) {
  JsonValue normalized = graph;
  if (!normalized.is_object()) return normalized;

  const JsonValue* authority = member(normalized, "authority");
  if (authority != nullptr && authority->is_object()) {
    JsonValue next = *authority;
    sort_string_array(next, "sourceRefs", false);
    normalized.as_object().set("authority", std::move(next));
  }

  const JsonValue* cells = member(normalized, "cells");
  if (cells != nullptr && cells->is_array()) {
    JsonValue::Array output;
    output.reserve(cells->as_array().size());
    for (const JsonValue& raw : cells->as_array()) {
      JsonValue cell = raw;
      sort_string_array(cell, "sourcePointers", false);
      sort_string_array(cell, "sourceAuthorityDigests", false);
      const JsonValue* outcome = member(cell, "outcome");
      if (outcome != nullptr && outcome->is_object()) {
        const JsonValue* variants = member(*outcome, "variants");
        if (variants != nullptr && variants->is_array()) {
          JsonValue normalized_outcome = *outcome;
          sort_string_array(normalized_outcome, "variants", false);
          cell.as_object().set("outcome", std::move(normalized_outcome));
        }
      }
      output.push_back(std::move(cell));
    }
    std::stable_sort(output.begin(), output.end(),
                     [](const JsonValue& left, const JsonValue& right) {
                       return locale_compare(text_of(left, "cellId"), text_of(right, "cellId")) < 0;
                     });
    normalized.as_object().set("cells", JsonValue(std::move(output)));
  }

  const JsonValue* edges = member(normalized, "edges");
  if (edges != nullptr && edges->is_array()) {
    JsonValue::Array output;
    output.reserve(edges->as_array().size());
    for (const JsonValue& raw : edges->as_array()) {
      JsonValue edge = raw;
      sort_string_array(edge, "sourcePointers", false);
      output.push_back(std::move(edge));
    }
    std::stable_sort(output.begin(), output.end(),
                     [](const JsonValue& left, const JsonValue& right) {
                       return locale_compare(text_of(left, "edgeId"), text_of(right, "edgeId")) < 0;
                     });
    normalized.as_object().set("edges", JsonValue(std::move(output)));
  }

  const JsonValue* decompositions = member(normalized, "decompositions");
  if (decompositions != nullptr && decompositions->is_array()) {
    JsonValue::Array output;
    output.reserve(decompositions->as_array().size());
    for (const JsonValue& raw : decompositions->as_array()) {
      JsonValue item = raw;
      sort_string_array(item, "entryCellIds", false);
      sort_string_array(item, "exitCellIds", false);
      output.push_back(std::move(item));
    }
    std::stable_sort(output.begin(), output.end(),
                     [](const JsonValue& left, const JsonValue& right) {
                       return locale_compare(text_of(left, "parentCellId"),
                                             text_of(right, "parentCellId")) < 0;
                     });
    normalized.as_object().set("decompositions", JsonValue(std::move(output)));
  }

  const JsonValue* edge_groups = member(normalized, "edgeGroups");
  if (edge_groups != nullptr && edge_groups->is_array()) {
    JsonValue::Array output;
    output.reserve(edge_groups->as_array().size());
    for (const JsonValue& raw : edge_groups->as_array()) {
      JsonValue group = raw;
      sort_string_array(group, "edgeIds", false);
      if (member(group, "requiredSlotIds") != nullptr) {
        sort_string_array(group, "requiredSlotIds", false);
      }
      output.push_back(std::move(group));
    }
    std::stable_sort(output.begin(), output.end(),
                     [](const JsonValue& left, const JsonValue& right) {
                       return locale_compare(text_of(left, "groupId"), text_of(right, "groupId")) < 0;
                     });
    normalized.as_object().set("edgeGroups", JsonValue(std::move(output)));
  }

  const JsonValue* recurrence_authorities = member(normalized, "recurrenceAuthorities");
  if (recurrence_authorities != nullptr && recurrence_authorities->is_array()) {
    JsonValue::Array output = recurrence_authorities->as_array();
    std::stable_sort(output.begin(), output.end(),
                     [](const JsonValue& left, const JsonValue& right) {
                       return locale_compare(text_of(left, "recurrenceAuthorityId"),
                                             text_of(right, "recurrenceAuthorityId")) < 0;
                     });
    normalized.as_object().set("recurrenceAuthorities", JsonValue(std::move(output)));
  }

  const JsonValue* required_slots = member(normalized, "requiredProviderSlots");
  if (required_slots != nullptr && required_slots->is_array()) {
    JsonValue::Array output;
    output.reserve(required_slots->as_array().size());
    for (const JsonValue& raw : required_slots->as_array()) {
      JsonValue slot = raw;
      sort_string_array(slot, "profileConstraints", false);
      output.push_back(std::move(slot));
    }
    std::stable_sort(output.begin(), output.end(),
                     [](const JsonValue& left, const JsonValue& right) {
                       return locale_compare(text_of(left, "slotId"), text_of(right, "slotId")) < 0;
                     });
    normalized.as_object().set("requiredProviderSlots", JsonValue(std::move(output)));
  }

  return normalized;
}

std::string canonical_graph_digest(const JsonValue& graph) {
  return sha256_value(normalize_graph(graph));
}

JsonValue normalize_overlay(const JsonValue& overlay) {
  JsonValue normalized = overlay;
  if (!normalized.is_object()) return normalized;
  sort_array_by(normalized, "providerBindings", "slotId");
  sort_array_by(normalized, "physicalCells", "cellId");
  sort_array_by(normalized, "physicalEdges", "edgeId");
  return normalized;
}

std::string realized_graph_digest(const JsonValue& graph, const JsonValue& overlay) {
  JsonObject value;
  value.set("canonicalGraphDigest", JsonValue(canonical_graph_digest(graph)));
  value.set("overlay", normalize_overlay(overlay));
  return sha256_value(JsonValue(std::move(value)));
}

}  // namespace sda::graph
