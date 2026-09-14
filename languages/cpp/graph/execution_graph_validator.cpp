#include "execution_graph_validator.hpp"

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <deque>
#include <map>
#include <set>
#include <string>
#include <unordered_set>
#include <utility>
#include <vector>

#include "graph_normalizer.hpp"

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

const JsonValue* nested(const JsonValue& value, std::string_view outer, std::string_view inner) {
  const JsonValue* parent = member(value, outer);
  if (parent == nullptr || !parent->is_object()) return nullptr;
  return parent->as_object().find(inner);
}

std::string nested_text(const JsonValue& value, std::string_view outer, std::string_view inner) {
  const JsonValue* found = nested(value, outer, inner);
  return (found != nullptr && found->is_string()) ? found->as_string() : std::string();
}

const std::vector<JsonValue>& empty_array() {
  static const std::vector<JsonValue> empty;
  return empty;
}

const std::vector<JsonValue>& array_of(const JsonValue& value, std::string_view key) {
  const JsonValue* found = member(value, key);
  return (found != nullptr && found->is_array()) ? found->as_array() : empty_array();
}

bool text_present(const JsonValue& value, std::string_view key) {
  const JsonValue* found = member(value, key);
  return found != nullptr && found->is_string() && !found->as_string().empty();
}

bool flag_true(const JsonValue& value, std::string_view key) {
  const JsonValue* found = member(value, key);
  return found != nullptr && found->is_boolean() && found->as_boolean();
}

std::vector<std::string> string_values(const JsonValue& value, std::string_view key) {
  std::vector<std::string> values;
  for (const JsonValue& item : array_of(value, key)) {
    if (item.is_string()) values.push_back(item.as_string());
  }
  return values;
}

bool includes_string(const JsonValue& array, const std::string& candidate) {
  if (!array.is_array()) return false;
  for (const JsonValue& item : array.as_array()) {
    if (item.is_string() && item.as_string() == candidate) return true;
  }
  return false;
}

std::vector<std::string> duplicates(std::vector<std::string> values) {
  std::set<std::string> seen;
  std::set<std::string> found;
  for (const std::string& value : values) {
    if (seen.count(value) != 0) {
      found.insert(value);
    } else {
      seen.insert(value);
    }
  }
  return std::vector<std::string>(found.begin(), found.end());
}

std::vector<const JsonValue*> undeclared_cycle_edges(const JsonValue& graph) {
  const auto& edges = array_of(graph, "edges");
  std::map<std::string, std::vector<const JsonValue*>> outgoing;
  for (const JsonValue& edge : edges) {
    const std::string kind = text_of(edge, "kind");
    if (kind == "return" || kind == "testimony" || kind == "recurrence") continue;
    outgoing[nested_text(edge, "from", "cellId")].push_back(&edge);
  }
  auto reaches = [&](const std::string& start, const std::string& target) {
    std::deque<std::string> pending{start};
    std::set<std::string> visited;
    while (!pending.empty()) {
      const std::string current = pending.front();
      pending.pop_front();
      if (current == target) return true;
      if (visited.count(current) != 0) continue;
      visited.insert(current);
      const auto found = outgoing.find(current);
      if (found == outgoing.end()) continue;
      for (const JsonValue* edge : found->second) pending.push_back(nested_text(*edge, "to", "cellId"));
    }
    return false;
  };
  std::vector<const JsonValue*> result;
  for (const JsonValue& edge : edges) {
    const std::string kind = text_of(edge, "kind");
    if (kind == "recurrence" || kind == "return" || kind == "testimony") continue;
    if (reaches(nested_text(edge, "to", "cellId"), nested_text(edge, "from", "cellId"))) {
      result.push_back(&edge);
    }
  }
  return result;
}

ValidationFinding finding(const std::string& code, const std::string& subject_id,
                          const std::string& message) {
  return ValidationFinding{code, subject_id, message};
}

}  // namespace

ValidationResult validate_graph(const JsonValue& graph) { return validate_graph(graph, JsonValue()); }

ValidationResult validate_graph(const JsonValue& graph, const JsonValue& overlay) {
  const bool has_overlay = overlay.is_object();
  std::vector<ValidationFinding> findings;

  auto push = [&](const std::string& code, const std::string& subject_id,
                  const std::string& message) {
    findings.push_back(finding(code, subject_id, message));
  };

  std::map<std::string, const JsonValue*> cell_by_id;
  std::map<std::string, const JsonValue*> edge_by_id;
  std::map<std::string, const JsonValue*> group_by_id;
  std::map<std::string, const JsonValue*> recurrence_by_id;
  for (const JsonValue& cell : array_of(graph, "cells")) cell_by_id[text_of(cell, "cellId")] = &cell;
  for (const JsonValue& edge : array_of(graph, "edges")) edge_by_id[text_of(edge, "edgeId")] = &edge;
  for (const JsonValue& group : array_of(graph, "edgeGroups")) {
    group_by_id[text_of(group, "groupId")] = &group;
  }
  for (const JsonValue& item : array_of(graph, "recurrenceAuthorities")) {
    recurrence_by_id[text_of(item, "recurrenceAuthorityId")] = &item;
  }

  const std::string root_cell_id = text_of(graph, "rootCellId");

  {
    std::vector<std::string> ids;
    for (const JsonValue& cell : array_of(graph, "cells")) ids.push_back(text_of(cell, "cellId"));
    for (const std::string& id : duplicates(ids)) {
      push("DUPLICATE_CELL_ID", id, "Cell identity is not unique.");
    }
  }
  {
    std::vector<std::string> ids;
    for (const JsonValue& edge : array_of(graph, "edges")) ids.push_back(text_of(edge, "edgeId"));
    for (const std::string& id : duplicates(ids)) {
      push("DUPLICATE_EDGE_ID", id, "Edge identity is not unique.");
    }
  }
  {
    std::vector<std::string> ids;
    for (const JsonValue& group : array_of(graph, "edgeGroups")) {
      ids.push_back(text_of(group, "groupId"));
    }
    for (const std::string& id : duplicates(ids)) {
      push("DUPLICATE_GROUP_ID", id, "Edge-group identity is not unique.");
    }
  }
  {
    std::vector<std::string> ids;
    for (const JsonValue& slot : array_of(graph, "requiredProviderSlots")) {
      ids.push_back(text_of(slot, "slotId"));
    }
    for (const std::string& id : duplicates(ids)) {
      push("DUPLICATE_PROVIDER_SLOT_ID", id, "Provider-slot identity is not unique.");
    }
  }
  {
    std::vector<std::string> ids;
    for (const JsonValue& item : array_of(graph, "recurrenceAuthorities")) {
      ids.push_back(text_of(item, "recurrenceAuthorityId"));
    }
    for (const std::string& id : duplicates(ids)) {
      push("DUPLICATE_RECURRENCE_AUTHORITY_ID", id,
           "Recurrence authority identity is not unique.");
    }
  }

  if (cell_by_id.count(root_cell_id) == 0) {
    push("MISSING_ROOT_CELL", root_cell_id, "The graph root does not resolve to a cell.");
  }

  for (const JsonValue& cell : array_of(graph, "cells")) {
    const std::string cell_id = text_of(cell, "cellId");
    if (nested_text(cell, "execution", "protocolRef") != "cell-execution-protocol.v1") {
      push("MISSING_CELL_PROTOCOL", cell_id,
           "Cell does not reference the universal protocol.");
    }
    if (array_of(cell, "sourcePointers").empty() ||
        array_of(cell, "sourceAuthorityDigests").empty()) {
      push("MISSING_SOURCE_LINEAGE", cell_id,
           "Cell source pointer and authority digest are required.");
    }
    const JsonValue* parent = member(cell, "parentCellId");
    if (parent == nullptr || !parent->is_null()) {
      const std::string parent_id = (parent != nullptr && parent->is_string())
                                        ? parent->as_string()
                                        : std::string();
      if (cell_by_id.count(parent_id) == 0) {
        push("MISSING_PARENT_CELL", cell_id, "Parent '" + parent_id + "' does not exist.");
      }
    }
    const JsonValue* primitive = nested(cell, "execution", "primitiveProfileId");
    const bool has_primitive =
        primitive != nullptr && primitive->is_string() && !primitive->as_string().empty();
    if (text_of(cell, "altitude") == "physical" && !has_primitive) {
      push("MISSING_PHYSICAL_PRIMITIVE_PROFILE", cell_id,
           "Physical cells require a primitive profile.");
    }
    std::size_t outgoing = 0;
    for (const JsonValue& edge : array_of(graph, "edges")) {
      if (nested_text(edge, "from", "cellId") != cell_id) continue;
      const std::string kind = text_of(edge, "kind");
      if (kind == "return" || kind == "testimony") continue;
      outgoing += 1;
    }
    if (flag_true(cell, "terminal") && outgoing > 0) {
      push("TERMINAL_CELL_HAS_OUTGOING_EDGE", cell_id,
           "Terminal cells cannot continue executable topology.");
    }
  }

  for (const JsonValue& edge : array_of(graph, "edges")) {
    const std::string edge_id = text_of(edge, "edgeId");
    const std::string from_id = nested_text(edge, "from", "cellId");
    const std::string to_id = nested_text(edge, "to", "cellId");
    const auto from_it = cell_by_id.find(from_id);
    const auto to_it = cell_by_id.find(to_id);
    if (from_it == cell_by_id.end() || to_it == cell_by_id.end()) {
      push("ORPHAN_EDGE", edge_id, "One or both edge endpoints do not exist.");
      continue;
    }
    const JsonValue& from = *from_it->second;
    const JsonValue& to = *to_it->second;
    if (nested_text(from, "outcome", "portId") != nested_text(edge, "from", "portId")) {
      push("EDGE_SOURCE_PORT_MISMATCH", edge_id, "Edge source is not the cell outcome port.");
    }
    const std::string kind = text_of(edge, "kind");
    if (kind != "return" && nested_text(to, "input", "portId") != nested_text(edge, "to", "portId")) {
      push("EDGE_DESTINATION_PORT_MISMATCH", edge_id,
           "Edge destination is not the cell input port.");
    }
    if (kind == "return" &&
        nested_text(to, "outcome", "portId") != nested_text(edge, "to", "portId")) {
      push("RETURN_PORT_MISMATCH", edge_id, "Return edge must target the parent outcome port.");
    }
    if (nested_text(from, "outcome", "contractId") != nested_text(to, "input", "contractId") &&
        kind != "return" && !text_present(edge, "bindingAuthorityId")) {
      push("EDGE_CONTRACT_MISMATCH", edge_id,
           "Different endpoint contracts require binding authority.");
    }
    if (text_present(edge, "groupId") && group_by_id.count(text_of(edge, "groupId")) == 0) {
      push("MISSING_EDGE_GROUP", edge_id,
           "Group '" + text_of(edge, "groupId") + "' does not exist.");
    }
    if (text_present(edge, "selectsVariant")) {
      const JsonValue* from_variants = nested(from, "outcome", "variants");
      const bool declared =
          from_variants != nullptr && includes_string(*from_variants, text_of(edge, "selectsVariant"));
      if (!declared) {
        push("UNDECLARED_BRANCH_VARIANT", edge_id,
             "Edge selects '" + text_of(edge, "selectsVariant") + "', which '" + from_id +
                 "' does not declare.");
      }
    }
    if (kind == "recurrence" && (!text_present(edge, "recurrenceAuthorityId") ||
                                 recurrence_by_id.count(text_of(edge, "recurrenceAuthorityId")) == 0)) {
      push("UNDECLARED_RECURRENCE", edge_id,
           "Recurrence edge has no admitted bounded authority.");
    }
    if (kind == "recurrence" && text_present(edge, "recurrenceAuthorityId") &&
        recurrence_by_id.count(text_of(edge, "recurrenceAuthorityId")) != 0) {
      const JsonValue& authority = *recurrence_by_id[text_of(edge, "recurrenceAuthorityId")];
      std::vector<std::string> admitted;
      const JsonValue* continuation_variants = member(authority, "continuationVariants");
      if (continuation_variants != nullptr && continuation_variants->is_array()) {
        for (const JsonValue& item : continuation_variants->as_array()) {
          if (item.is_string()) admitted.push_back(item.as_string());
        }
      } else {
        admitted.push_back(text_of(authority, "continuationVariant"));
      }
      const std::string selected = text_of(edge, "selectsVariant");
      bool ok = text_present(edge, "selectsVariant");
      if (ok) {
        ok = false;
        for (const std::string& variant : admitted) {
          if (variant == selected) ok = true;
        }
      }
      if (!ok) {
        push("RECURRENCE_CONTINUATION_VARIANT_MISMATCH", edge_id,
             "Recurrence edge variant '" +
                 (text_present(edge, "selectsVariant") ? selected : std::string("<missing>")) +
                 "' is not admitted by '" + text_of(authority, "recurrenceAuthorityId") + "'.");
      }
    }
  }

  for (const JsonValue& authority : array_of(graph, "recurrenceAuthorities")) {
    const std::string authority_id = text_of(authority, "recurrenceAuthorityId");
    const JsonValue* maximum = member(authority, "maximumIterations");
    const bool valid_bound = maximum != nullptr && maximum->is_number() &&
                             std::floor(maximum->as_number()) == maximum->as_number() &&
                             !std::isinf(maximum->as_number()) &&
                             maximum->as_number() >= 1.0;
    if (!valid_bound) {
      push("INVALID_RECURRENCE_BOUND", authority_id,
           "Recurrence maximumIterations must be a positive integer.");
    }
    if (text_present(authority, "budgetContractId") && !text_present(authority, "budgetValuePath")) {
      push("RECURRENCE_BUDGET_VALUE_PATH_REQUIRED", authority_id,
           "An input-bound recurrence budget requires budgetValuePath.");
    }
    if (text_present(authority, "budgetValuePath") && !text_present(authority, "budgetContractId")) {
      push("RECURRENCE_BUDGET_CONTRACT_REQUIRED", authority_id,
           "budgetValuePath requires budgetContractId.");
    }
    std::vector<const JsonValue*> recurrence_edges;
    for (const JsonValue& edge : array_of(graph, "edges")) {
      if (text_of(edge, "kind") == "recurrence" &&
          text_of(edge, "recurrenceAuthorityId") == authority_id) {
        recurrence_edges.push_back(&edge);
      }
    }
    std::set<std::string> source_variants;
    for (const JsonValue* edge : recurrence_edges) {
      const auto cell_it = cell_by_id.find(nested_text(*edge, "from", "cellId"));
      if (cell_it == cell_by_id.end()) continue;
      const JsonValue* variants = nested(*cell_it->second, "outcome", "variants");
      if (variants != nullptr && variants->is_array()) {
        for (const JsonValue& variant : variants->as_array()) {
          if (variant.is_string()) source_variants.insert(variant.as_string());
        }
      }
    }
    if (source_variants.count(text_of(authority, "stopVariant")) == 0) {
      push("RECURRENCE_STOP_VARIANT_UNDECLARED", authority_id,
           "No recurrence source declares stop variant '" + text_of(authority, "stopVariant") +
               "'.");
    }
    if (text_of(authority, "cancellationPolicy") == "route-cancelled") {
      std::set<std::string> destinations;
      for (const JsonValue* edge : recurrence_edges) destinations.insert(nested_text(*edge, "to", "cellId"));
      for (const std::string& destination : destinations) {
        bool routed = false;
        for (const JsonValue& edge : array_of(graph, "edges")) {
          if (nested_text(edge, "from", "cellId") == destination &&
              text_of(edge, "kind") == "cancellation") {
            routed = true;
          }
        }
        if (!routed) {
          push("RECURRENCE_CANCELLATION_ROUTE_MISSING", destination,
               "Recurrence '" + authority_id +
                   "' requires a cancellation edge at its iteration boundary.");
        }
      }
    }
  }

  for (const JsonValue& group : array_of(graph, "edgeGroups")) {
    const std::string group_id = text_of(group, "groupId");
    const std::vector<std::string> group_edge_ids = string_values(group, "edgeIds");
    for (const std::string& edge_id : group_edge_ids) {
      if (edge_by_id.count(edge_id) == 0) {
        push("MISSING_GROUP_EDGE", group_id, "Group edge '" + edge_id + "' does not exist.");
      }
    }
    std::vector<const JsonValue*> members;
    for (const std::string& edge_id : group_edge_ids) {
      const auto it = edge_by_id.find(edge_id);
      if (it != edge_by_id.end()) members.push_back(it->second);
    }
    const std::string group_kind = text_of(group, "kind");
    for (const JsonValue* edge : members) {
      if (text_of(*edge, "groupId") != group_id || text_of(*edge, "kind") != group_kind) {
        push("EDGE_GROUP_MEMBERSHIP_MISMATCH", group_id,
             "Group members must name the group and topology kind.");
        break;
      }
    }
    if (group_kind == "selection") {
      if (!flag_true(group, "exhaustive")) {
        push("NON_EXHAUSTIVE_BRANCH_AUTHORITY", group_id,
             "Selection groups must be explicitly exhaustive.");
      }
      if (!flag_true(group, "exclusive")) {
        push("NON_EXCLUSIVE_BRANCH_AUTHORITY", group_id,
             "Selection groups must be explicitly exclusive.");
      }
      std::vector<std::string> variants;
      for (const JsonValue* edge : members) {
        if (text_present(*edge, "selectsVariant")) variants.push_back(text_of(*edge, "selectsVariant"));
      }
      for (const std::string& variant : duplicates(variants)) {
        push("DUPLICATE_BRANCH_VARIANT", group_id,
             "Variant '" + variant + "' is selected more than once.");
      }
      if (text_present(group, "defaultEdgeId")) {
        const std::string default_id = text_of(group, "defaultEdgeId");
        bool is_member = false;
        for (const std::string& edge_id : group_edge_ids) {
          if (edge_id == default_id) is_member = true;
        }
        if (!is_member) {
          push("INVALID_DEFAULT_EDGE", group_id, "Default edge is not a group member.");
        }
      }
    }
    if (group_kind == "broadcast" && text_of(group, "policy") != "all") {
      push("INVALID_BROADCAST_POLICY", group_id, "Broadcast requires the all policy.");
    }
    if (group_kind == "join") {
      std::set<std::string> produced;
      for (const JsonValue* edge : members) {
        if (text_present(*edge, "joinSlotId")) produced.insert(text_of(*edge, "joinSlotId"));
      }
      for (const std::string& slot_id : string_values(group, "requiredSlotIds")) {
        if (produced.count(slot_id) == 0) {
          push("JOIN_INPUT_UNSATISFIED", group_id,
               "Required join slot '" + slot_id + "' has no producer.");
        }
      }
    }
  }

  for (const JsonValue* edge : undeclared_cycle_edges(graph)) {
    push("UNDECLARED_RECURRENCE", text_of(*edge, "edgeId"),
         "Cycle is reachable without traversing an admitted recurrence edge.");
  }

  if (cell_by_id.count(root_cell_id) != 0) {
    std::set<std::string> reached;
    std::deque<std::string> pending{root_cell_id};
    while (!pending.empty()) {
      const std::string current = pending.front();
      pending.pop_front();
      if (reached.count(current) != 0) continue;
      reached.insert(current);
      for (const JsonValue& edge : array_of(graph, "edges")) {
        if (nested_text(edge, "from", "cellId") == current) {
          pending.push_back(nested_text(edge, "to", "cellId"));
        }
      }
      for (const JsonValue& decomposition : array_of(graph, "decompositions")) {
        if (text_of(decomposition, "parentCellId") == current) {
          for (const std::string& entry : string_values(decomposition, "entryCellIds")) {
            pending.push_back(entry);
          }
        }
      }
    }
    for (const JsonValue& cell : array_of(graph, "cells")) {
      const std::string cell_id = text_of(cell, "cellId");
      if (reached.count(cell_id) == 0) {
        push("UNREACHABLE_CELL", cell_id, "Cell is not reachable from the graph root.");
      }
    }
  }

  for (const JsonValue& decomposition : array_of(graph, "decompositions")) {
    const std::string parent_id = text_of(decomposition, "parentCellId");
    if (cell_by_id.count(parent_id) == 0) {
      push("MISSING_DECOMPOSITION_PARENT", parent_id, "Decomposition parent does not exist.");
    }
    std::vector<std::string> members = string_values(decomposition, "entryCellIds");
    for (const std::string& exit : string_values(decomposition, "exitCellIds")) members.push_back(exit);
    for (const std::string& id : members) {
      if (cell_by_id.count(id) == 0) {
        push("MISSING_DECOMPOSITION_CELL", id, "Decomposition entry or exit does not exist.");
      }
    }
    for (const std::string& id : string_values(decomposition, "exitCellIds")) {
      bool has_return = false;
      for (const JsonValue& edge : array_of(graph, "edges")) {
        if (text_of(edge, "kind") == "return" && nested_text(edge, "from", "cellId") == id &&
            nested_text(edge, "to", "cellId") == parent_id) {
          has_return = true;
        }
      }
      if (!has_return) {
        push("MISSING_RETURN_PATH", id,
             "Every decomposition exit requires an explicit return edge.");
      }
    }
  }

  for (const JsonValue& slot : array_of(graph, "requiredProviderSlots")) {
    const std::string slot_id = text_of(slot, "slotId");
    const auto cell_it = cell_by_id.find(text_of(slot, "cellId"));
    if (cell_it == cell_by_id.end() ||
        nested_text(*cell_it->second, "execution", "providerSlotId") != slot_id) {
      push("PROVIDER_SLOT_CELL_MISMATCH", slot_id,
           "Provider slot must resolve to the declaring cell.");
    }
    if (has_overlay) {
      std::size_t matches = 0;
      for (const JsonValue& binding : array_of(overlay, "providerBindings")) {
        if (text_of(binding, "slotId") == slot_id &&
            text_of(binding, "cellId") == text_of(slot, "cellId") &&
            text_of(binding, "mechanicId") == text_of(slot, "mechanicId")) {
          matches += 1;
        }
      }
      if (matches != 1) {
        push("PROVIDER_BINDING_DIVERGENCE", slot_id,
             "Expected exactly one provider binding, observed " + std::to_string(matches) + ".");
      }
    }
  }

  if (has_overlay) {
    const std::string digest = canonical_graph_digest(graph);
    if (text_of(overlay, "graphId") != text_of(graph, "graphId") ||
        text_of(overlay, "canonicalGraphDigest") != digest) {
      push("CANONICAL_TOPOLOGY_DIVERGENCE", text_of(overlay, "overlayId"),
           "Overlay is not bound to these canonical graph bytes.");
    }
    std::set<std::string> canonical_ids;
    for (const JsonValue& cell : array_of(graph, "cells")) {
      canonical_ids.insert(text_of(cell, "cellId"));
    }
    for (const JsonValue& edge : array_of(graph, "edges")) {
      canonical_ids.insert(text_of(edge, "edgeId"));
    }
    std::vector<std::string> overlay_ids;
    for (const JsonValue& cell : array_of(overlay, "physicalCells")) {
      overlay_ids.push_back(text_of(cell, "cellId"));
    }
    for (const JsonValue& edge : array_of(overlay, "physicalEdges")) {
      overlay_ids.push_back(text_of(edge, "edgeId"));
    }
    for (const std::string& id : overlay_ids) {
      if (canonical_ids.count(id) != 0) {
        push("OVERLAY_SEMANTIC_MUTATION", id,
             "Overlay physical identities cannot replace canonical identities.");
      }
    }
  }

  const JsonValue normalized_once = normalize_graph(graph);
  const JsonValue normalized_twice = normalize_graph(normalized_once);
  if (stringify_ordered_json(normalized_once) != stringify_ordered_json(normalized_twice)) {
    push("NON_DETERMINISTIC_GRAPH_NORMALIZATION", text_of(graph, "graphId"),
         "Graph normalization is not idempotent.");
  }

  std::stable_sort(findings.begin(), findings.end(),
                   [](const ValidationFinding& left, const ValidationFinding& right) {
                     const int code_order = locale_compare(left.code, right.code);
                     if (code_order != 0) return code_order < 0;
                     return locale_compare(left.subjectId, right.subjectId) < 0;
                   });

  ValidationResult result;
  result.disposition = findings.empty() ? "ADMITTED" : "REJECTED";
  result.findings = std::move(findings);
  return result;
}

}  // namespace sda::graph
