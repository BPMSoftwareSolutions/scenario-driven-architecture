#include "execution_graph_scheduler.hpp"

#include "graph_normalizer.hpp"

#include <algorithm>
#include <cmath>
#include <deque>
#include <map>
#include <set>
#include <stdexcept>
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

std::string text_or(const JsonValue& value, std::string_view key,
                    const std::string& fallback = std::string()) {
  const JsonValue* found = member(value, key);
  return (found != nullptr && found->is_string()) ? found->as_string() : fallback;
}

std::string text_of(const JsonValue* value, std::string_view key) {
  return value != nullptr ? text_or(*value, key) : std::string();
}

bool is_integer(const JsonValue* value) {
  if (value == nullptr || !value->is_number()) return false;
  const double number = value->as_number();
  return std::isfinite(number) && std::floor(number) == number;
}

int number_int(const JsonValue* value) {
  return (value != nullptr && value->is_number()) ? static_cast<int>(value->as_number()) : 0;
}

JsonValue string_array(const std::vector<std::string>& values) {
  JsonValue::Array array;
  array.reserve(values.size());
  for (const std::string& value : values) array.emplace_back(value);
  return JsonValue(std::move(array));
}

JsonValue canonicalize_value(const JsonValue& value) {
  switch (value.type()) {
    case JsonValue::Type::Array: {
      JsonValue::Array result;
      for (const JsonValue& item : value.as_array()) result.push_back(canonicalize_value(item));
      return JsonValue(std::move(result));
    }
    case JsonValue::Type::Object: {
      std::vector<std::string> keys;
      keys.reserve(value.as_object().size());
      for (const auto& [name, item] : value.as_object().entries()) keys.push_back(name);
      std::sort(keys.begin(), keys.end());
      JsonObject result;
      for (const std::string& key : keys) {
        result.set(key, canonicalize_value(*value.as_object().find(key)));
      }
      return JsonValue(std::move(result));
    }
    default: return value;
  }
}

std::string unescape_pointer_segment(const std::string& segment) {
  std::string result;
  result.reserve(segment.size());
  for (std::size_t index = 0; index < segment.size();) {
    if (segment[index] == '~' && index + 1 < segment.size()) {
      if (segment[index + 1] == '1') {
        result.push_back('/');
        index += 2;
        continue;
      }
      if (segment[index + 1] == '0') {
        result.push_back('~');
        index += 2;
        continue;
      }
    }
    result.push_back(segment[index]);
    index += 1;
  }
  return result;
}

const JsonValue* value_at_path(const JsonValue& value, const std::string& declared_path) {
  std::vector<std::string> segments;
  if (!declared_path.empty() && declared_path.front() == '/') {
    std::string current;
    for (std::size_t index = 1; index <= declared_path.size(); ++index) {
      if (index == declared_path.size() || declared_path[index] == '/') {
        segments.push_back(unescape_pointer_segment(current));
        current.clear();
      } else {
        current.push_back(declared_path[index]);
      }
    }
  } else {
    std::string current;
    for (std::size_t index = 0; index <= declared_path.size(); ++index) {
      if (index == declared_path.size() || declared_path[index] == '.') {
        segments.push_back(current);
        current.clear();
      } else {
        current.push_back(declared_path[index]);
      }
    }
  }
  const JsonValue* current = &value;
  for (const std::string& segment : segments) {
    if (segment.empty()) continue;
    if (current->is_object()) {
      current = current->as_object().find(segment);
      if (current == nullptr) return nullptr;
    } else if (current->is_array()) {
      bool numeric = true;
      for (const char character : segment) {
        if (character < '0' || character > '9') {
          numeric = false;
          break;
        }
      }
      if (!numeric) return nullptr;
      std::size_t index = 0;
      for (const char character : segment) {
        index = index * 10u + static_cast<std::size_t>(character - '0');
      }
      if (index >= current->as_array().size()) return nullptr;
      current = &current->as_array()[index];
    } else {
      return nullptr;
    }
  }
  return current;
}

std::string infer_variant(const JsonValue& value, const JsonValue& cell) {
  if (value.is_boolean()) return value.as_boolean() ? "TRUE" : "FALSE";
  std::vector<std::string> variants;
  const JsonValue* outcome = member(cell, "outcome");
  if (outcome != nullptr) {
    const JsonValue* declared = member(*outcome, "variants");
    if (declared != nullptr && declared->is_array()) {
      for (const JsonValue& item : declared->as_array()) {
        if (item.is_string()) variants.push_back(item.as_string());
      }
    }
  }
  if (value.is_string()) {
    for (const std::string& variant : variants) {
      if (variant == value.as_string()) return variant;
    }
  }
  if (value.is_object()) {
    for (const char* key : {"outcomeVariant", "variant", "route", "disposition", "status", "kind"}) {
      const JsonValue* candidate = member(value, key);
      if (candidate != nullptr && candidate->is_string()) return candidate->as_string();
    }
  }
  if (variants.size() == 1) return variants[0];
  return "SUCCESS";
}

ProviderOutcome normalize_outcome(ProviderOutcome outcome, const JsonValue& cell) {
  if (!outcome.disposition.has_value()) outcome.disposition = "completed";
  if (!outcome.outcomeVariant.has_value()) {
    outcome.outcomeVariant = infer_variant(outcome.outcomeValue, cell);
  }
  return outcome;
}

std::optional<std::string> declared_outcome_classification(const JsonValue& cell,
                                                           const std::string& variant) {
  const JsonValue* outcome = member(cell, "outcome");
  if (outcome == nullptr) return std::nullopt;
  const JsonValue* classifications = member(*outcome, "variantClassifications");
  if (classifications == nullptr || !classifications->is_object()) return std::nullopt;
  const JsonValue* declared = member(*classifications, variant);
  if (declared == nullptr || !declared->is_string()) return std::nullopt;
  const std::string classification = declared->as_string();
  if (classification != "success" && classification != "failure") return std::nullopt;
  return classification;
}

// The declared display entry status. A declared classification wins; only an
// undeclared variant falls back to the mechanical disposition. The kernel
// states the status token, never a glyph.
std::string entry_status(const std::string& classification, const std::string& disposition) {
  if (classification == "success") return "completed";
  if (classification == "failure") return "failed";
  if (disposition.empty()) return "unobserved";
  return disposition == "completed" ? "completed" : "failed";
}

std::string admission_display_status(const std::string& admission) {
  if (admission == "admitted") return "completed";
  if (admission == "rejected" || admission == "cancelled") return "failed";
  return "unobserved";
}

// The declared per-event address and display entry: the declared status token
// and the declared semantic address as its text. No prose is composed here.
void attach_semantic_address(JsonObject& testimony, const JsonValue& cell,
                             const std::string& admission) {
  const std::string semantic_address = text_or(cell, "semanticAddress");
  if (semantic_address.empty()) return;
  testimony.set("semanticAddress", semantic_address);
  const std::string classification = testimony.contains("outcomeClassification")
                                         ? testimony.find("outcomeClassification")->as_string()
                                         : std::string();
  const std::string disposition =
      testimony.contains("disposition") ? testimony.find("disposition")->as_string() : std::string();
  JsonObject entry;
  entry.set("status", admission.empty() ? entry_status(classification, disposition)
                                        : admission_display_status(admission));
  entry.set("text", semantic_address);
  if (!admission.empty()) entry.set("admission", admission);
  JsonObject display;
  display.set("entry", JsonValue(std::move(entry)));
  testimony.set("display", JsonValue(std::move(display)));
}

bool ascii_alphanumeric(char character) {
  return (character >= '0' && character <= '9') || (character >= 'A' && character <= 'Z') ||
         (character >= 'a' && character <= 'z');
}

bool provider_evidence_token(const std::string& value) {
  if (value.empty() || !ascii_alphanumeric(value.front())) return false;
  for (const char character : value) {
    if (ascii_alphanumeric(character) || character == '.' || character == '_' ||
        character == ':' || character == '-') {
      continue;
    }
    return false;
  }
  return true;
}

std::optional<JsonValue> provider_evidence(const JsonValue& cell, const JsonValue& value) {
  const std::string altitude = text_or(cell, "altitude");
  if (altitude != "provider" && altitude != "physical") return std::nullopt;
  if (!value.is_object()) return std::nullopt;
  JsonObject evidence;
  if (const JsonValue* reached = member(value, "reachedStage")) {
    if (reached->is_string() && provider_evidence_token(reached->as_string())) {
      evidence.set("reachedStage", *reached);
    }
  }
  if (const JsonValue* exchange = member(value, "exchangeCount")) {
    if (exchange->is_number() && std::isfinite(exchange->as_number()) &&
        std::floor(exchange->as_number()) == exchange->as_number() &&
        exchange->as_number() >= 0.0) {
      evidence.set("exchangeCount", *exchange);
    }
  }
  if (const JsonValue* transport = member(value, "transportDisposition")) {
    if (transport->is_string() && provider_evidence_token(transport->as_string())) {
      evidence.set("transportDisposition", *transport);
    }
  }
  if (const JsonValue* verified = member(value, "redactionVerified")) {
    if (verified->is_boolean()) evidence.set("redactionVerified", *verified);
  }
  if (const JsonValue* status = member(value, "httpStatus")) {
    if (status->is_number() && std::isfinite(status->as_number()) &&
        std::floor(status->as_number()) == status->as_number() &&
        status->as_number() >= 0.0) {
      evidence.set("httpStatus", *status);
    }
  }
  if (evidence.empty()) return std::nullopt;
  return JsonValue(std::move(evidence));
}

bool truthy(const JsonValue& value) {
  switch (value.type()) {
    case JsonValue::Type::Null: return false;
    case JsonValue::Type::Boolean: return value.as_boolean();
    case JsonValue::Type::Number: {
      const double number = value.as_number();
      return number != 0.0 && !std::isnan(number);
    }
    case JsonValue::Type::String: return !value.as_string().empty();
    case JsonValue::Type::Array: return true;
    case JsonValue::Type::Object: return true;
  }
  return false;
}

void sort_string_member(JsonValue& object, const std::string& key) {
  const JsonValue* array = member(object, key);
  if (array == nullptr || !array->is_array()) return;
  std::vector<std::string> values;
  for (const JsonValue& item : array->as_array()) {
    if (item.is_string()) values.push_back(item.as_string());
  }
  std::sort(values.begin(), values.end());
  object.as_object().set(key, string_array(values));
}

void sort_array_member_by(JsonValue& object, const std::string& array_key,
                          const std::string& field) {
  const JsonValue* array = member(object, array_key);
  if (array == nullptr || !array->is_array()) return;
  JsonValue::Array items = array->as_array();
  std::stable_sort(items.begin(), items.end(),
                   [&](const JsonValue& left, const JsonValue& right) {
                     return text_or(left, field) < text_or(right, field);
                   });
  object.as_object().set(array_key, JsonValue(std::move(items)));
}

[[maybe_unused]] JsonValue normalize_graph(const JsonValue& graph) {
  JsonValue normalized = graph;
  if (!normalized.is_object()) return normalized;

  const JsonValue* authority = member(normalized, "authority");
  if (authority != nullptr && authority->is_object()) {
    JsonValue next = *authority;
    sort_string_member(next, "sourceRefs");
    normalized.as_object().set("authority", std::move(next));
  }

  const JsonValue* cells = member(normalized, "cells");
  if (cells != nullptr && cells->is_array()) {
    JsonValue::Array out;
    for (const JsonValue& raw : cells->as_array()) {
      JsonValue cell = raw;
      sort_string_member(cell, "sourcePointers");
      sort_string_member(cell, "sourceAuthorityDigests");
      const JsonValue* outcome = member(cell, "outcome");
      if (outcome != nullptr && outcome->is_object()) {
        JsonValue next_outcome = *outcome;
        const JsonValue* variants = member(next_outcome, "variants");
        if (variants != nullptr && variants->is_array()) {
          sort_string_member(next_outcome, "variants");
          cell.as_object().set("outcome", std::move(next_outcome));
        }
      }
      out.push_back(std::move(cell));
    }
    std::stable_sort(out.begin(), out.end(), [](const JsonValue& left, const JsonValue& right) {
      return text_or(left, "cellId") < text_or(right, "cellId");
    });
    normalized.as_object().set("cells", JsonValue(std::move(out)));
  }

  const JsonValue* edges = member(normalized, "edges");
  if (edges != nullptr && edges->is_array()) {
    JsonValue::Array out;
    for (const JsonValue& raw : edges->as_array()) {
      JsonValue edge = raw;
      sort_string_member(edge, "sourcePointers");
      out.push_back(std::move(edge));
    }
    std::stable_sort(out.begin(), out.end(), [](const JsonValue& left, const JsonValue& right) {
      return text_or(left, "edgeId") < text_or(right, "edgeId");
    });
    normalized.as_object().set("edges", JsonValue(std::move(out)));
  }

  const JsonValue* decompositions = member(normalized, "decompositions");
  if (decompositions != nullptr && decompositions->is_array()) {
    JsonValue::Array out;
    for (const JsonValue& raw : decompositions->as_array()) {
      JsonValue item = raw;
      sort_string_member(item, "entryCellIds");
      sort_string_member(item, "exitCellIds");
      out.push_back(std::move(item));
    }
    std::stable_sort(out.begin(), out.end(), [](const JsonValue& left, const JsonValue& right) {
      return text_or(left, "parentCellId") < text_or(right, "parentCellId");
    });
    normalized.as_object().set("decompositions", JsonValue(std::move(out)));
  }

  const JsonValue* edge_groups = member(normalized, "edgeGroups");
  if (edge_groups != nullptr && edge_groups->is_array()) {
    JsonValue::Array out;
    for (const JsonValue& raw : edge_groups->as_array()) {
      JsonValue group = raw;
      sort_string_member(group, "edgeIds");
      if (member(group, "requiredSlotIds") != nullptr) {
        sort_string_member(group, "requiredSlotIds");
      }
      out.push_back(std::move(group));
    }
    std::stable_sort(out.begin(), out.end(), [](const JsonValue& left, const JsonValue& right) {
      return text_or(left, "groupId") < text_or(right, "groupId");
    });
    normalized.as_object().set("edgeGroups", JsonValue(std::move(out)));
  }

  const JsonValue* recurrence_authorities = member(normalized, "recurrenceAuthorities");
  if (recurrence_authorities != nullptr && recurrence_authorities->is_array()) {
    JsonValue::Array out = recurrence_authorities->as_array();
    std::stable_sort(out.begin(), out.end(), [](const JsonValue& left, const JsonValue& right) {
      return text_or(left, "recurrenceAuthorityId") < text_or(right, "recurrenceAuthorityId");
    });
    normalized.as_object().set("recurrenceAuthorities", JsonValue(std::move(out)));
  }

  const JsonValue* required_slots = member(normalized, "requiredProviderSlots");
  if (required_slots != nullptr && required_slots->is_array()) {
    JsonValue::Array out;
    for (const JsonValue& raw : required_slots->as_array()) {
      JsonValue slot = raw;
      sort_string_member(slot, "profileConstraints");
      out.push_back(std::move(slot));
    }
    std::stable_sort(out.begin(), out.end(), [](const JsonValue& left, const JsonValue& right) {
      return text_or(left, "slotId") < text_or(right, "slotId");
    });
    normalized.as_object().set("requiredProviderSlots", JsonValue(std::move(out)));
  }

  return normalized;
}

[[maybe_unused]] JsonValue normalize_overlay(const JsonValue& overlay) {
  JsonValue normalized = overlay;
  if (!normalized.is_object()) return normalized;
  sort_array_member_by(normalized, "providerBindings", "slotId");
  sort_array_member_by(normalized, "physicalCells", "cellId");
  sort_array_member_by(normalized, "physicalEdges", "edgeId");
  return normalized;
}

JsonValue observed_path_digest(const std::vector<JsonValue>& cells,
                               const std::vector<JsonValue>& edges) {
  std::vector<const JsonValue*> sorted_cells;
  sorted_cells.reserve(cells.size());
  for (const JsonValue& cell : cells) sorted_cells.push_back(&cell);
  std::stable_sort(sorted_cells.begin(), sorted_cells.end(),
                   [](const JsonValue* left, const JsonValue* right) {
                     return number_int(member(*left, "logicalOrder")) <
                            number_int(member(*right, "logicalOrder"));
                   });
  JsonValue::Array path_cells;
  for (const JsonValue* cell : sorted_cells) {
    JsonObject item;
    item.set("cellId", member(*cell, "cellId") != nullptr ? *member(*cell, "cellId") : JsonValue());
    item.set("occurrenceId", member(*cell, "occurrenceId") != nullptr ? *member(*cell, "occurrenceId")
                                                                    : JsonValue());
    const JsonValue* iteration = member(*cell, "iterationId");
    item.set("iterationId", iteration != nullptr ? *iteration : JsonValue());
    item.set("outcomeVariant", member(*cell, "outcomeVariant") != nullptr
                                   ? *member(*cell, "outcomeVariant")
                                   : JsonValue());
    item.set("disposition", member(*cell, "disposition") != nullptr ? *member(*cell, "disposition")
                                                                  : JsonValue());
    path_cells.push_back(JsonValue(std::move(item)));
  }

  std::vector<const JsonValue*> sorted_edges;
  sorted_edges.reserve(edges.size());
  for (const JsonValue& edge : edges) sorted_edges.push_back(&edge);
  std::stable_sort(sorted_edges.begin(), sorted_edges.end(),
                   [](const JsonValue* left, const JsonValue* right) {
                     return number_int(member(*left, "logicalOrder")) <
                            number_int(member(*right, "logicalOrder"));
                   });
  JsonValue::Array path_edges;
  for (const JsonValue* edge : sorted_edges) {
    JsonObject item;
    item.set("edgeId", member(*edge, "edgeId") != nullptr ? *member(*edge, "edgeId") : JsonValue());
    const JsonValue* iteration = member(*edge, "iterationId");
    item.set("iterationId", iteration != nullptr ? *iteration : JsonValue());
    item.set("admissionDisposition", member(*edge, "admissionDisposition") != nullptr
                                         ? *member(*edge, "admissionDisposition")
                                         : JsonValue());
    path_edges.push_back(JsonValue(std::move(item)));
  }

  JsonObject value;
  value.set("cells", JsonValue(std::move(path_cells)));
  value.set("edges", JsonValue(std::move(path_edges)));
  return sha256_digest(JsonValue(std::move(value)));
}

JsonValue make_result(const std::string& disposition, const JsonValue& outcome,
                      const std::string& variant, const std::vector<JsonValue>& cells,
                      const std::vector<JsonValue>& edges) {
  JsonObject result;
  result.set("disposition", disposition);
  result.set("outcome", outcome);
  result.set("outcomeVariant", variant);
  result.set("cellTestimony", JsonValue(cells));
  result.set("edgeTestimony", JsonValue(edges));
  result.set("observedPathDigest", observed_path_digest(cells, edges));
  return JsonValue(std::move(result));
}

}  // namespace

std::string canonical_json(const JsonValue& value) {
  return stringify_ordered_json(canonicalize_value(value));
}

std::string sha256_digest(const JsonValue& value) {
  return "sha256:" + sda::platform::sha256_hex(canonical_json(value));
}


SemanticExecutionGraphScheduler::SemanticExecutionGraphScheduler(const JsonValue& plan,
                                                                 SchedulerOptions options)
    : options_(std::move(options)) {
  if (!plan.is_object() ||
      text_or(plan, "executionEmbodimentPlanType") != "consumer-execution-embodiment-plan.v3") {
    throw std::runtime_error("GRAPH_SCHEDULER_REQUIRES_PLAN_V3");
  }
  const JsonValue* graph = member(plan, "canonicalGraph");
  if (graph == nullptr || !graph->is_object() ||
      text_or(*graph, "graphType") != "sda-semantic-execution-graph.v1") {
    throw std::runtime_error("GRAPH_SCHEDULER_REQUIRES_GRAPH_V1");
  }
  const JsonValue* overlay = member(plan, "realizationOverlay");
  if (overlay == nullptr || !overlay->is_object()) {
    throw std::runtime_error("GRAPH_SCHEDULER_REQUIRES_OVERLAY_V1");
  }
  const std::string digest = canonical_graph_digest(*graph);
  if (digest != text_or(plan, "canonicalGraphDigest") ||
      digest != text_or(*overlay, "canonicalGraphDigest")) {
    throw std::runtime_error("CANONICAL_TOPOLOGY_DIVERGENCE");
  }
  graph_ = *graph;
  overlay_ = *overlay;

  const JsonValue* cells = member(graph_, "cells");
  if (cells != nullptr && cells->is_array()) {
    for (const JsonValue& cell : cells->as_array()) {
      cells_[text_or(cell, "cellId")] = &cell;
    }
  }
  const JsonValue* edges = member(graph_, "edges");
  if (edges != nullptr && edges->is_array()) {
    for (const JsonValue& edge : edges->as_array()) {
      outgoing_[text_of(member(edge, "from"), "cellId")].push_back(&edge);
    }
  }
  for (auto& [cell_id, list] : outgoing_) {
    std::stable_sort(list.begin(), list.end(), [](const JsonValue* left, const JsonValue* right) {
      return text_or(*left, "edgeId") < text_or(*right, "edgeId");
    });
  }
  const JsonValue* bindings = member(overlay_, "providerBindings");
  if (bindings != nullptr && bindings->is_array()) {
    for (const JsonValue& binding : bindings->as_array()) {
      bindings_[text_or(binding, "slotId")] = &binding;
    }
  }
  const JsonValue* groups = member(graph_, "edgeGroups");
  if (groups != nullptr && groups->is_array()) {
    for (const JsonValue& group : groups->as_array()) {
      groups_[text_or(group, "groupId")] = &group;
    }
  }
  const JsonValue* recurrences = member(graph_, "recurrenceAuthorities");
  if (recurrences != nullptr && recurrences->is_array()) {
    for (const JsonValue& recurrence : recurrences->as_array()) {
      recurrences_[text_or(recurrence, "recurrenceAuthorityId")] = &recurrence;
    }
  }
  const JsonValue* decompositions = member(graph_, "decompositions");
  if (decompositions != nullptr && decompositions->is_array()) {
    for (const JsonValue& decomposition : decompositions->as_array()) {
      decompositions_[text_or(decomposition, "parentCellId")] = &decomposition;
    }
  }
  for (const auto& [cell_id, cell] : cells_) {
    const JsonValue* cursor = cell;
    while (cursor != nullptr && text_or(*cursor, "altitude") != "scenario") {
      const JsonValue* parent = member(*cursor, "parentCellId");
      if (parent == nullptr || !parent->is_string()) {
        cursor = nullptr;
      } else {
        const auto found = cells_.find(parent->as_string());
        cursor = found == cells_.end() ? nullptr : found->second;
      }
    }
    if (cursor != nullptr) scenarioAncestorByCellId_[cell_id] = text_or(*cursor, "cellId");
  }
}

const JsonValue* SemanticExecutionGraphScheduler::cell_lookup(const std::string& cell_id) const {
  const auto found = cells_.find(cell_id);
  return found == cells_.end() ? nullptr : found->second;
}

bool SemanticExecutionGraphScheduler::admit(const std::string& contract_id, const JsonValue& value,
                                            const std::string& direction,
                                            const std::string& cell_id) const {
  if (!options_.admitContract) return true;
  return options_.admitContract(contract_id, value, direction, cell_id);
}

JsonValue SemanticExecutionGraphScheduler::execute(const JsonValue& input) {
  const std::string canonical_digest = canonical_graph_digest(graph_);
  const std::string realized_digest = realized_graph_digest(graph_, overlay_);
  const std::string root_execution_id =
      options_.rootExecutionId.empty() ? "execution:" + text_or(graph_, "graphId")
                                       : options_.rootExecutionId;
  effectiveRootExecutionId_ = root_execution_id;
  rootInput_ = input;

  std::map<std::string, int> recurrence_count;
  recurrenceLimits_.clear();
  const JsonValue* authorities = member(graph_, "recurrenceAuthorities");
  if (authorities != nullptr && authorities->is_array()) {
    for (const JsonValue& authority : authorities->as_array()) {
      const std::string authority_id = text_or(authority, "recurrenceAuthorityId");
      int limit = number_int(member(authority, "maximumIterations"));
      const JsonValue* budget_contract = member(authority, "budgetContractId");
      const JsonValue* budget_value_path = member(authority, "budgetValuePath");
      if (budget_contract != nullptr && budget_value_path != nullptr) {
        if (!admit(text_or(authority, "budgetContractId"), input, "input",
                   text_or(graph_, "rootCellId"))) {
          throw std::runtime_error("RECURRENCE_BUDGET_CONTRACT_REJECTED: '" + authority_id + "'.");
        }
        const JsonValue* declared = value_at_path(input, text_or(authority, "budgetValuePath"));
        if (!is_integer(declared) || number_int(declared) < 1) {
          throw std::runtime_error("RECURRENCE_BUDGET_VALUE_REJECTED: '" + authority_id + "' at '" +
                                   text_or(authority, "budgetValuePath") + "'.");
        }
        limit = std::min(limit, number_int(declared));
      }
      recurrenceLimits_[authority_id] = limit;
    }
  }

  std::deque<Token> queue;
  {
    Token initial;
    initial.cellId = text_or(graph_, "rootCellId");
    initial.input = input;
    queue.push_back(std::move(initial));
  }

  std::map<std::string, int> occurrences;
  std::map<std::string, std::map<std::string, JsonValue>> join_buffers;
  std::set<std::string> completed_first_joins;
  std::vector<JsonValue> cell_testimony;
  std::vector<JsonValue> edge_testimony;
  int logical_order = 0;
  std::optional<ProviderOutcome> final_outcome;

  while (!queue.empty()) {
    Token token = std::move(queue.front());
    queue.pop_front();

    const JsonValue* cell = cell_lookup(token.cellId);
    if (cell == nullptr) throw std::runtime_error("UNEXPECTED_CELL_EXECUTED: '" + token.cellId + "'.");

    const JsonValue* recurrence_authority = nullptr;
    if (token.incomingEdge != nullptr &&
        text_or(*token.incomingEdge, "kind") == "recurrence") {
      const auto found = recurrences_.find(text_or(*token.incomingEdge, "recurrenceAuthorityId"));
      if (found != recurrences_.end()) recurrence_authority = found->second;
    }
    const bool cancellation_requested =
        !token.cancellationRouted && options_.cancelled && options_.cancelled();
    if (cancellation_requested &&
        (recurrence_authority == nullptr ||
         text_or(*recurrence_authority, "cancellationPolicy") == "immediate")) {
      const JsonValue outcome = final_outcome.has_value() ? final_outcome->outcomeValue : token.input;
      return make_result("cancelled", outcome, "CANCELLED", cell_testimony, edge_testimony);
    }
    const bool route_cancellation =
        cancellation_requested && recurrence_authority != nullptr &&
        text_or(*recurrence_authority, "cancellationPolicy") == "route-cancelled";
    const bool complete_then_cancel =
        cancellation_requested && recurrence_authority != nullptr &&
        text_or(*recurrence_authority, "cancellationPolicy") == "complete-current";

    const int occurrence = ++occurrences[token.cellId];
    const std::string cell_execution_id =
        token.resumeExecutionId.has_value()
            ? *token.resumeExecutionId
            : root_execution_id + ":" + token.cellId + ":" + std::to_string(occurrence);
    if (parentExecutionIdByExecutionId_.find(cell_execution_id) == parentExecutionIdByExecutionId_.end()) {
      parentExecutionIdByExecutionId_[cell_execution_id] =
          token.parentExecutionId.has_value() ? *token.parentExecutionId : std::string();
    }
    if (cellIdByExecutionId_.find(cell_execution_id) == cellIdByExecutionId_.end()) {
      cellIdByExecutionId_[cell_execution_id] = token.cellId;
    }
    if (!token.resumeExecutionId.has_value() && text_or(*cell, "altitude") == "scenario") {
      scenarioInputByExecutionId_[cell_execution_id] = token.input;
    }

    const auto decomposition_found = decompositions_.find(token.cellId);
    const JsonValue* decomposition =
        decomposition_found == decompositions_.end() ? nullptr : decomposition_found->second;
    if (decomposition != nullptr && !token.resumeExecutionId.has_value() && !route_cancellation) {
      if (!admit(text_of(member(*cell, "input"), "contractId"), token.input, "input", token.cellId)) {
        ProviderOutcome rejected{token.input, std::string("INPUT_REJECTED"),
                                 std::string("rejected")};
        final_outcome = rejected;
        complete(*cell, cell_execution_id, token, rejected, {}, canonical_digest, realized_digest,
                 cell_testimony, logical_order++);
        continue;
      }
      std::vector<std::string> entries;
      const JsonValue* entry_cells = member(*decomposition, "entryCellIds");
      if (entry_cells != nullptr && entry_cells->is_array()) {
        for (const JsonValue& entry : entry_cells->as_array()) {
          if (entry.is_string()) entries.push_back(entry.as_string());
        }
      }
      std::sort(entries.begin(), entries.end());
      for (const std::string& entry : entries) {
        Token next;
        next.cellId = entry;
        next.input = token.input;
        next.parentExecutionId = cell_execution_id;
        next.iterationId = token.iterationId;
        next.returnIterationIds = token.returnIterationIds;
        next.returnIterationIds.push_back(token.iterationId);
        next.decompositionInputs = token.decompositionInputs;
        next.decompositionInputs.push_back(token.input);
        queue.push_back(std::move(next));
      }
      continue;
    }

    ProviderOutcome completed;
    if (route_cancellation) {
      completed = ProviderOutcome{token.input, std::string("CANCELLED"), std::string("cancelled")};
    } else if (token.resumeExecutionId.has_value() &&
               text_of(member(*cell, "execution"), "authorityId") ==
                   "operation:sda-authority-transformation-port.v1") {
      const JsonValue entering_input =
          token.resumeInput.has_value() ? *token.resumeInput : token.input;
      Token resumed = token;
      resumed.input = entering_input;
      resumed.decompositionInputs.push_back(entering_input);
      completed = executeCell(*cell, cell_execution_id, root_execution_id, resumed);
    } else if (token.resumeExecutionId.has_value()) {
      const JsonValue* return_source = nullptr;
      if (token.incomingEdge != nullptr &&
          text_or(*token.incomingEdge, "kind") == "return") {
        return_source =
            cell_lookup(text_of(member(*token.incomingEdge, "from"), "cellId"));
      }
      const JsonValue* provider_parent = nullptr;
      if (return_source != nullptr && text_or(*return_source, "altitude") == "physical") {
        const std::string parent_cell_id = text_or(*return_source, "parentCellId");
        if (!parent_cell_id.empty()) provider_parent = cell_lookup(parent_cell_id);
      }
      const ProviderOutcome* descent_outcome = nullptr;
      if (provider_parent != nullptr && text_or(*provider_parent, "altitude") == "provider") {
        const auto found =
            providerOutcomeByParentExecution_.find(*token.resumeExecutionId);
        if (found != providerOutcomeByParentExecution_.end()) descent_outcome = &found->second;
      }
      completed = descent_outcome != nullptr
                      ? *descent_outcome
                      : ProviderOutcome{token.input, infer_variant(token.input, *cell),
                                        std::string("completed")};
    } else if (!admit(text_of(member(*cell, "input"), "contractId"), token.input, "input",
                      token.cellId)) {
      completed = ProviderOutcome{token.input, std::string("INPUT_REJECTED"),
                                  std::string("rejected")};
    } else {
      completed = executeCell(*cell, cell_execution_id, root_execution_id, token);
    }

    if (completed.disposition.value_or("completed") == "completed" &&
        !admit(text_of(member(*cell, "outcome"), "contractId"), completed.outcomeValue, "outcome",
               token.cellId)) {
      completed = ProviderOutcome{completed.outcomeValue, std::string("OUTCOME_REJECTED"),
                                  std::string("rejected")};
    }
    if (text_or(*cell, "altitude") == "provider" && token.parentExecutionId.has_value()) {
      providerOutcomeByParentExecution_[*token.parentExecutionId] = completed;
    }

    const std::vector<const JsonValue*> selected =
        selectEdges(*cell, completed, recurrence_count);
    complete(*cell, cell_execution_id, token, completed, selected, canonical_digest, realized_digest,
             cell_testimony, logical_order++);
    if (route_cancellation && selected.empty()) {
      throw std::runtime_error("RECURRENCE_CANCELLATION_ROUTE_MISSING: '" +
                               text_or(*recurrence_authority, "recurrenceAuthorityId") +
                               "' from '" + token.cellId + "'.");
    }
    if (complete_then_cancel) {
      return make_result("cancelled", completed.outcomeValue, "CANCELLED", cell_testimony,
                         edge_testimony);
    }
    if (selected.empty()) {
      final_outcome = completed;
      continue;
    }

    for (const JsonValue* edge : selected) {
      const std::string target_cell_id = text_of(member(*edge, "to"), "cellId");
      const JsonValue* target = cell_lookup(target_cell_id);
      const std::string edge_kind = text_or(*edge, "kind");
      JsonValue edge_input = completed.outcomeValue;
      const JsonValue* binding_authority = member(*edge, "bindingAuthorityId");
      const std::string binding_authority_id =
          (binding_authority != nullptr && binding_authority->is_string())
              ? binding_authority->as_string()
              : std::string();
      if (!binding_authority_id.empty()) {
        if (!options_.projectBinding) {
          throw std::runtime_error("UNDECLARED_EDGE_BINDING_MECHANIC: '" + binding_authority_id +
                                   "'.");
        }
        BindingContext context;
        context.edge = edge;
        context.sourceCell = cell;
        context.targetCell = target;
        context.rootExecutionId = root_execution_id;
        context.sourceCellExecutionId = cell_execution_id;
        edge_input =
            options_.projectBinding(binding_authority_id, completed.outcomeValue, context);
      }

      std::string admission_disposition = "admitted";
      if (edge_kind == "join") {
        const auto group_found = groups_.find(text_or(*edge, "groupId"));
        const JsonValue* group = group_found == groups_.end() ? nullptr : group_found->second;
        const std::string buffer_key =
            text_or(*edge, "groupId") + ":" + target_cell_id + ":" +
            (token.iterationId.has_value() ? *token.iterationId : root_execution_id);
        const std::string policy = group != nullptr ? text_or(*group, "policy") : std::string();
        if (policy == "first-admitted" && completed_first_joins.count(buffer_key) != 0) {
          admission_disposition = "cancelled";
        }
        if (admission_disposition != "cancelled") {
          std::map<std::string, JsonValue>& buffer = join_buffers[buffer_key];
          buffer[text_or(*edge, "joinSlotId")] = edge_input;
          bool ready = policy == "first-admitted";
          if (!ready) {
            ready = true;
            if (group != nullptr) {
              const JsonValue* required = member(*group, "requiredSlotIds");
              if (required != nullptr && required->is_array()) {
                for (const JsonValue& slot : required->as_array()) {
                  if (slot.is_string() && buffer.count(slot.as_string()) == 0) {
                    ready = false;
                    break;
                  }
                }
              }
            }
          }
          if (!ready) {
            admission_disposition = "buffered";
          } else {
            JsonObject joined;
            for (const auto& [slot, value] : buffer) joined.set(slot, value);
            edge_input = JsonValue(std::move(joined));
            join_buffers.erase(buffer_key);
            if (policy == "first-admitted") completed_first_joins.insert(buffer_key);
          }
        }
      }

      std::optional<std::string> iteration_id;
      if (edge_kind == "recurrence") {
        iteration_id = "iteration:" + text_or(*edge, "recurrenceAuthorityId") + ":" +
                       std::to_string(recurrence_count[text_or(*edge, "recurrenceAuthorityId")]);
      } else {
        iteration_id = token.iterationId;
      }

      const std::vector<std::optional<std::string>> return_iteration_ids =
          token.returnIterationIds;
      const std::vector<JsonValue> decomposition_inputs = token.decompositionInputs;
      std::optional<std::string> destination_iteration_id = iteration_id;
      std::vector<std::optional<std::string>> destination_return_iteration_ids =
          return_iteration_ids;
      std::vector<JsonValue> destination_decomposition_inputs = decomposition_inputs;
      if (edge_kind == "return") {
        destination_iteration_id = return_iteration_ids.empty()
                                       ? std::nullopt
                                       : return_iteration_ids.back();
        destination_return_iteration_ids.assign(return_iteration_ids.begin(),
                                                return_iteration_ids.end() - 1);
        destination_decomposition_inputs.assign(decomposition_inputs.begin(),
                                                decomposition_inputs.end() - 1);
      }

      JsonObject testimony;
      testimony.set("testimonyType", "edge-execution-testimony.v1");
      testimony.set("graphId", text_or(graph_, "graphId"));
      testimony.set("canonicalGraphDigest", canonical_digest);
      testimony.set("edgeId", member(*edge, "edgeId") != nullptr ? *member(*edge, "edgeId")
                                                                : JsonValue());
      testimony.set("edgeAuthorityDigest", member(*edge, "authorityDigest") != nullptr
                                               ? *member(*edge, "authorityDigest")
                                               : JsonValue());
      testimony.set("sourceCellExecutionId", cell_execution_id);
      testimony.set("sourceOutcomeDigest", sha256_digest(completed.outcomeValue));
      if (!binding_authority_id.empty()) {
        testimony.set("bindingAuthorityId", binding_authority_id);
        testimony.set("bindingResultDigest", sha256_digest(edge_input));
      }
      testimony.set("destinationCellId", target_cell_id);
      testimony.set("destinationPortId", text_of(member(*edge, "to"), "portId"));
      if (!text_or(*edge, "groupId").empty()) testimony.set("groupId", text_or(*edge, "groupId"));
      if (iteration_id.has_value() && !iteration_id->empty()) {
        testimony.set("iterationId", *iteration_id);
      }
      testimony.set("admissionDisposition", admission_disposition);
      if (target != nullptr) attach_semantic_address(testimony, *target, admission_disposition);
      const int edge_order = logical_order++;
      testimony.set("logicalOrder", edge_order);
      edge_testimony.push_back(JsonValue(std::move(testimony)));
      if (admission_disposition != "admitted") continue;

      Token next;
      next.cellId = target_cell_id;
      next.input = edge_input;
      next.parentExecutionId = token.parentExecutionId;
      next.incomingEdge = edge;
      if (edge_kind == "return") {
        next.resumeExecutionId = token.parentExecutionId.has_value()
                                     ? *token.parentExecutionId
                                     : root_execution_id + ":" + target_cell_id + ":1";
        if (!decomposition_inputs.empty()) next.resumeInput = decomposition_inputs.back();
      }
      if (destination_iteration_id.has_value() && !destination_iteration_id->empty()) {
        next.iterationId = destination_iteration_id;
      }
      if (!destination_return_iteration_ids.empty()) {
        next.returnIterationIds = destination_return_iteration_ids;
      }
      if (!destination_decomposition_inputs.empty()) {
        next.decompositionInputs = destination_decomposition_inputs;
      }
      if (edge_kind == "cancellation") next.cancellationRouted = true;
      queue.push_back(std::move(next));
    }
  }

  if (!final_outcome.has_value()) {
    JsonValue::Array pending;
    for (const auto& [key, buffer] : join_buffers) {
      JsonObject entry;
      entry.set("key", key);
      JsonValue::Array slots;
      for (const auto& [slot, value] : buffer) slots.emplace_back(slot);
      entry.set("receivedSlotIds", JsonValue(std::move(slots)));
      pending.push_back(JsonValue(std::move(entry)));
    }
    JsonObject payload;
    payload.set("pendingJoins", JsonValue(std::move(pending)));
    throw std::runtime_error("GRAPH_SCHEDULER_NO_TERMINAL_OUTCOME: " +
                             canonical_json(JsonValue(std::move(payload))));
  }
  return make_result(final_outcome->disposition.value_or("completed"), final_outcome->outcomeValue,
                     final_outcome->outcomeVariant.value_or(std::string()), cell_testimony,
                     edge_testimony);
}

const JsonValue* SemanticExecutionGraphScheduler::scenarioRootInput(
    const std::string& cell_id, const std::optional<std::string>& parent_execution_id) const {
  const auto expected = scenarioAncestorByCellId_.find(cell_id);
  std::string cursor = parent_execution_id.has_value() ? *parent_execution_id : std::string();
  while (!cursor.empty()) {
    const auto input = scenarioInputByExecutionId_.find(cursor);
    if (input != scenarioInputByExecutionId_.end()) {
      const auto owner = cellIdByExecutionId_.find(cursor);
      if (owner != cellIdByExecutionId_.end() &&
          (expected == scenarioAncestorByCellId_.end() || owner->second == expected->second)) {
        return &input->second;
      }
    }
    const auto parent = parentExecutionIdByExecutionId_.find(cursor);
    cursor = parent == parentExecutionIdByExecutionId_.end() ? std::string() : parent->second;
  }
  return &rootInput_;
}

ProviderOutcome SemanticExecutionGraphScheduler::executeCell(const JsonValue& cell,
                                                             const std::string& cell_execution_id,
                                                             const std::string& root_execution_id,
                                                             const Token& token) {
  const JsonValue* scenario_root =
      (!token.resumeExecutionId.has_value() && text_or(cell, "altitude") == "scenario")
          ? &token.input
          : scenarioRootInput(text_or(cell, "cellId"), token.parentExecutionId);
  const JsonValue* execution = member(cell, "execution");
  if (text_of(execution, "authorityId") == "operation:for-each") {
    return executeFold(cell, token.input, cell_execution_id, root_execution_id, scenario_root);
  }
  const std::string slot = text_of(execution, "providerSlotId");
  const JsonValue* binding = nullptr;
  if (!slot.empty()) {
    const auto found = bindings_.find(slot);
    if (found != bindings_.end()) binding = found->second;
  }
  std::string profile;
  const GraphProvider* provider = nullptr;
  if (binding != nullptr) {
    profile = text_or(*binding, "providerProfileId");
    const auto found = options_.providers.find(profile);
    if (found != options_.providers.end()) provider = &found->second;
  }
  const JsonValue* observational_marker =
      execution != nullptr ? member(*execution, "observational") : nullptr;
  if (text_or(cell, "altitude") == "physical" && observational_marker != nullptr &&
      observational_marker->is_boolean() && observational_marker->as_boolean()) {
    if (!slot.empty() && binding == nullptr) {
      throw std::runtime_error("PROVIDER_BINDING_DIVERGENCE: '" + slot + "'.");
    }
    return ProviderOutcome{token.input, infer_variant(token.input, cell),
                           std::string("completed")};
  }
  if (!slot.empty() && (binding == nullptr || provider == nullptr)) {
    throw std::runtime_error("PROVIDER_BINDING_DIVERGENCE: '" + slot + "'.");
  }
  const std::string kind = text_of(execution, "kind");
  if (provider == nullptr && kind != "junction") {
    throw std::runtime_error("UNDECLARED_EXECUTION_MECHANIC: '" + text_or(cell, "cellId") + "'.");
  }

  ExecutionContext context;
  context.graphId = text_or(graph_, "graphId");
  context.cellId = text_or(cell, "cellId");
  context.cellExecutionId = cell_execution_id;
  context.rootExecutionId = root_execution_id;
  context.providerProfileId = profile;
  context.configuration =
      execution != nullptr ? member(*execution, "configuration") : nullptr;
  context.authorityId = text_of(execution, "authorityId");
  context.rootInput = scenario_root;
  if (!token.decompositionInputs.empty()) {
    context.decompositionInput = &token.decompositionInputs.back();
  }
  if (token.iterationId.has_value()) context.iterationId = *token.iterationId;
  context.primitiveProfileId = text_of(execution, "primitiveProfileId");
  context.altitude = text_or(cell, "altitude");
  context.invokePhysicalEffect =
      [this, altitude = context.altitude, primitive = context.primitiveProfileId,
       cell_id = context.cellId, cell_execution_id,
       profile](const std::string& requested_profile, const JsonValue& effect_input,
                const std::function<JsonValue()>& effect) -> JsonValue {
    if (altitude != "physical" || primitive != requested_profile || profile.empty()) {
      throw std::runtime_error("UNDECLARED_PHYSICAL_EFFECT: '" + requested_profile +
                               "' from '" + cell_id + "'.");
    }
    JsonValue result = effect();
    if (options_.effectSink) {
      JsonObject emitted;
      emitted.set("effectId", cell_execution_id + ":" + requested_profile);
      emitted.set("primitiveProfileId", requested_profile);
      emitted.set("cellExecutionId", cell_execution_id);
      emitted.set("providerProfileId", profile);
      emitted.set("inputDigest", sha256_digest(effect_input));
      emitted.set("outcomeDigest", sha256_digest(result));
      options_.effectSink(JsonValue(std::move(emitted)));
    }
    return result;
  };

  if (context.altitude == "provider") {
    portInputByProviderCell_[context.cellId] = token.input;
  }
  if (provider == nullptr && kind == "junction" &&
      context.authorityId == "junction:boolean-selection.v1") {
    return ProviderOutcome{token.input, truthy(token.input) ? std::string("TRUE") : std::string("FALSE"),
                           std::string("completed")};
  }
  if (provider == nullptr) return normalize_outcome(ProviderOutcome{token.input, {}, {}}, cell);
  JsonValue invocation_input = token.input;
  if (context.altitude == "physical") {
    const std::string parent_cell_id = text_or(cell, "parentCellId");
    if (!parent_cell_id.empty()) {
      const auto found = portInputByProviderCell_.find(parent_cell_id);
      if (found != portInputByProviderCell_.end()) invocation_input = found->second;
    }
  }
  try {
    return normalize_outcome((*provider)(invocation_input, context), cell);
  } catch (const std::exception& error) {
    JsonObject value;
    value.set("code", JsonValue("CELL_EXECUTION_FAILED"));
    value.set("message", JsonValue(error.what()));
    return ProviderOutcome{JsonValue(std::move(value)), std::string("FAILURE"),
                           std::string("failed")};
  }
}

ProviderOutcome SemanticExecutionGraphScheduler::executeFold(const JsonValue& cell,
                                                             const JsonValue& input,
                                                             const std::string& cell_execution_id,
                                                             const std::string& root_execution_id,
                                                             const JsonValue* scenario_root) {
  const JsonValue* execution = member(cell, "execution");
  const JsonValue* configuration =
      execution != nullptr ? member(*execution, "configuration") : nullptr;
  const std::string cell_id = text_or(cell, "cellId");
  const std::string declared_path =
      configuration != nullptr ? text_or(*configuration, "collectionValuePath") : std::string();
  const JsonValue* collection = value_at_path(input, declared_path);
  if (collection == nullptr || !collection->is_array()) {
    JsonObject value;
    value.set("code", JsonValue("FOR_EACH_COLLECTION_REJECTED"));
    const JsonValue* path =
        configuration != nullptr ? member(*configuration, "collectionValuePath") : nullptr;
    value.set("path", path != nullptr ? *path : JsonValue());
    return ProviderOutcome{JsonValue(std::move(value)), std::string("FAILURE"),
                           std::string("failed")};
  }
  if (!admit(text_of(configuration, "collectionContractId"), *collection, "input", cell_id)) {
    return ProviderOutcome{input, std::string("INPUT_REJECTED"), std::string("rejected")};
  }
  const JsonValue* maximum = configuration != nullptr ? member(*configuration, "maximumIterations")
                                                      : nullptr;
  if (!is_integer(maximum) || number_int(maximum) < 1 ||
      static_cast<int>(collection->as_array().size()) > number_int(maximum)) {
    throw std::runtime_error("FOR_EACH_BOUND_EXCEEDED: '" + cell_id + "'.");
  }
  const std::string slot = text_of(execution, "providerSlotId");
  const JsonValue* binding = nullptr;
  if (!slot.empty()) {
    const auto found = bindings_.find(slot);
    if (found != bindings_.end()) binding = found->second;
  }
  const GraphProvider* provider = nullptr;
  if (binding != nullptr) {
    const auto found = options_.providers.find(text_or(*binding, "providerProfileId"));
    if (found != options_.providers.end()) provider = &found->second;
  }
  if (binding == nullptr || provider == nullptr) {
    throw std::runtime_error("PROVIDER_BINDING_DIVERGENCE: '" + slot + "'.");
  }
  const std::string profile = text_or(*binding, "providerProfileId");
  const JsonValue::Array& items = collection->as_array();
  JsonValue::Array results;
  for (std::size_t index = 0; index < items.size(); ++index) {
    if (!admit(text_of(configuration, "elementContractId"), items[index], "input", cell_id)) {
      return ProviderOutcome{input, std::string("INPUT_REJECTED"), std::string("rejected")};
    }
    ExecutionContext context;
    context.graphId = text_or(graph_, "graphId");
    context.cellId = cell_id;
    context.cellExecutionId = cell_execution_id;
    context.rootExecutionId = root_execution_id;
    context.providerProfileId = profile;
    context.configuration = configuration;
    context.authorityId = text_of(execution, "authorityId");
    context.rootInput = scenario_root;
    context.altitude = text_or(cell, "altitude");
    context.foldIndex = static_cast<int>(index);
    results.push_back(normalize_outcome((*provider)(items[index], context), cell).outcomeValue);
  }
  return ProviderOutcome{JsonValue(std::move(results)), std::string("SUCCESS"),
                         std::string("completed")};
}

std::vector<const JsonValue*> SemanticExecutionGraphScheduler::selectEdges(
    const JsonValue& cell, const ProviderOutcome& completed,
    std::map<std::string, int>& recurrence_count) {
  std::vector<const JsonValue*> all;
  const auto outgoing = outgoing_.find(text_or(cell, "cellId"));
  if (outgoing != outgoing_.end()) all = outgoing->second;

  const std::string disposition = completed.disposition.value_or("completed");
  const std::string variant = completed.outcomeVariant.value_or(std::string());
  std::vector<const JsonValue*> candidates;
  for (const JsonValue* edge : all) {
    const std::string kind = text_or(*edge, "kind");
    if (disposition == "failed" || disposition == "rejected") {
      if (kind == "failure" || (kind == "selection" && text_or(*edge, "selectsVariant") == variant)) {
        candidates.push_back(edge);
      }
    } else if (disposition == "cancelled") {
      if (kind == "cancellation") candidates.push_back(edge);
    } else if (kind != "failure" && kind != "cancellation") {
      candidates.push_back(edge);
    }
  }

  std::vector<const JsonValue*> selections;
  for (const JsonValue* edge : candidates) {
    if (text_or(*edge, "kind") == "selection") selections.push_back(edge);
  }
  if (!selections.empty()) {
    std::vector<const JsonValue*> matched;
    for (const JsonValue* edge : selections) {
      if (text_or(*edge, "selectsVariant") == variant) matched.push_back(edge);
    }
    const JsonValue* group = nullptr;
    const JsonValue* groups = member(graph_, "edgeGroups");
    if (groups != nullptr && groups->is_array()) {
      for (const JsonValue& candidate : groups->as_array()) {
        bool used = false;
        for (const JsonValue* selection : selections) {
          if (text_or(*selection, "groupId") == text_or(candidate, "groupId")) {
            used = true;
            break;
          }
        }
        if (used) {
          group = &candidate;
          break;
        }
      }
    }
    const JsonValue* fallback = nullptr;
    if (group != nullptr) {
      const std::string default_edge_id = text_or(*group, "defaultEdgeId");
      if (!default_edge_id.empty()) {
        for (const JsonValue* selection : selections) {
          if (text_or(*selection, "edgeId") == default_edge_id) {
            fallback = selection;
            break;
          }
        }
      }
    }
    if (!matched.empty()) {
      candidates = matched;
    } else if (fallback != nullptr) {
      candidates = {fallback};
    } else {
      std::vector<const JsonValue*> without;
      for (const JsonValue* edge : candidates) {
        if (text_or(*edge, "kind") != "selection") without.push_back(edge);
      }
      candidates = without;
    }
  }

  std::vector<const JsonValue*> recurrence;
  for (const JsonValue* edge : candidates) {
    if (text_or(*edge, "kind") == "recurrence" &&
        text_or(*edge, "selectsVariant") == variant) {
      recurrence.push_back(edge);
    }
  }
  for (const JsonValue* edge : recurrence) {
    const std::string authority_id = text_or(*edge, "recurrenceAuthorityId");
    const int count = ++recurrence_count[authority_id];
    int limit = 0;
    const auto found = recurrenceLimits_.find(authority_id);
    if (found != recurrenceLimits_.end()) {
      limit = found->second;
    } else {
      const auto authority = recurrences_.find(authority_id);
      limit = authority != recurrences_.end()
                  ? number_int(member(*authority->second, "maximumIterations"))
                  : 0;
    }
    if (count > limit) {
      throw std::runtime_error("RECURRENCE_BOUND_EXCEEDED: '" + authority_id + "'.");
    }
  }

  std::vector<const JsonValue*> result;
  if (!recurrence.empty()) {
    result = recurrence;
  } else {
    for (const JsonValue* edge : candidates) {
      if (text_or(*edge, "kind") != "recurrence" ||
          text_or(*edge, "selectsVariant") == variant) {
        result.push_back(edge);
      }
    }
  }
  std::stable_sort(result.begin(), result.end(),
                   [](const JsonValue* left, const JsonValue* right) {
                     return text_or(*left, "edgeId") < text_or(*right, "edgeId");
                   });
  return result;
}

void SemanticExecutionGraphScheduler::complete(const JsonValue& cell,
                                               const std::string& cell_execution_id,
                                               const Token& token,
                                               const ProviderOutcome& completed,
                                               const std::vector<const JsonValue*>& selected,
                                               const std::string& canonical_digest,
                                               const std::string& realized_digest,
                                               std::vector<JsonValue>& sink, int logical_order) {
  const JsonValue* execution = member(cell, "execution");
  const std::string slot = text_of(execution, "providerSlotId");
  const JsonValue* binding = nullptr;
  if (!slot.empty()) {
    const auto found = bindings_.find(slot);
    if (found != bindings_.end()) binding = found->second;
  }
  JsonObject testimony;
  testimony.set("testimonyType", "cell-execution-testimony.v1");
  testimony.set("graphId", text_or(graph_, "graphId"));
  testimony.set("canonicalGraphDigest", canonical_digest);
  testimony.set("realizedGraphDigest", realized_digest);
  testimony.set("cellId", member(cell, "cellId") != nullptr ? *member(cell, "cellId") : JsonValue());
  testimony.set("cellAltitude", text_or(cell, "altitude"));
  testimony.set("cellExecutionId", cell_execution_id);
  testimony.set("rootExecutionId", effectiveRootExecutionId_);
  testimony.set("parentCellExecutionId", token.parentExecutionId.has_value()
                                             ? JsonValue(*token.parentExecutionId)
                                             : JsonValue());
  if (token.iterationId.has_value()) testimony.set("iterationId", *token.iterationId);
  testimony.set("occurrenceId", cell_execution_id);
  testimony.set("inputContractId", text_of(member(cell, "input"), "contractId"));
  testimony.set("inputDigest", sha256_digest(token.input));
  testimony.set("executionAuthorityId", text_of(execution, "authorityId"));
  testimony.set("authorityDigest", execution != nullptr && member(*execution, "authorityDigest") != nullptr
                                       ? *member(*execution, "authorityDigest")
                                       : JsonValue());
  if (binding != nullptr) {
    testimony.set("providerProfileId", text_or(*binding, "providerProfileId"));
    testimony.set("providerProfileDigest", member(*binding, "providerProfileDigest") != nullptr
                                               ? *member(*binding, "providerProfileDigest")
                                               : JsonValue());
  }
  if (const std::optional<JsonValue> evidence =
          provider_evidence(cell, completed.outcomeValue)) {
    testimony.set("providerEvidence", *evidence);
  }
  testimony.set("outcomeContractId", text_of(member(cell, "outcome"), "contractId"));
  testimony.set("outcomeDigest", sha256_digest(completed.outcomeValue));
  const std::string completed_variant = completed.outcomeVariant.value_or(std::string());
  testimony.set("outcomeVariant", completed_variant);
  if (const std::optional<std::string> classification =
          declared_outcome_classification(cell, completed_variant)) {
    testimony.set("outcomeClassification", *classification);
  }
  testimony.set("disposition", completed.disposition.value_or("completed"));
  JsonValue::Array selected_ids;
  for (const JsonValue* edge : selected) {
    selected_ids.push_back(member(*edge, "edgeId") != nullptr ? *member(*edge, "edgeId")
                                                              : JsonValue());
  }
  testimony.set("selectedEdgeIds", JsonValue(std::move(selected_ids)));
  testimony.set("logicalOrder", logical_order);
  attach_semantic_address(testimony, cell, "");
  sink.push_back(JsonValue(std::move(testimony)));
}

}  // namespace sda::graph
