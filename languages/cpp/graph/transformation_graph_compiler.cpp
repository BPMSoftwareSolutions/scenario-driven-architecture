#include "transformation_graph_compiler.hpp"

#include <algorithm>
#include <cstddef>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include "graph_normalizer.hpp"

namespace sda::graph {
namespace {

const std::set<std::string>& control_keys() {
  static const std::set<std::string> keys = {"op", "as", "path", "separator", "template"};
  return keys;
}

const std::set<std::string>& collection_operators() {
  static const std::set<std::string> keys = {"map", "flat-map", "filter",
                                             "find", "some", "every"};
  return keys;
}

const JsonValue* as_expression(const JsonValue& value) {
  if (!value.is_object()) return nullptr;
  const JsonValue* op = value.as_object().find("op");
  if (op == nullptr || !op->is_string()) return nullptr;
  return &value;
}

const JsonValue* member(const JsonValue& value, std::string_view key) {
  if (!value.is_object()) return nullptr;
  return value.as_object().find(key);
}

bool allowed_pointer_character(char character) {
  return (character >= 'a' && character <= 'z') ||
         (character >= 'A' && character <= 'Z') ||
         (character >= '0' && character <= '9') || character == '.' || character == '_' ||
         character == '-';
}

std::string replace_pointer_runs(const std::string& pointer) {
  std::string result;
  bool in_run = false;
  for (const char character : pointer) {
    if (allowed_pointer_character(character)) {
      result.push_back(character);
      in_run = false;
    } else if (!in_run) {
      result.push_back('.');
      in_run = true;
    }
  }
  return result;
}

std::string strip_dots(const std::string& value) {
  std::size_t start = 0;
  std::size_t end = value.size();
  while (start < end && value[start] == '.') start += 1;
  while (end > start && value[end - 1] == '.') end -= 1;
  return value.substr(start, end - start);
}

std::string safe_pointer(const std::string& pointer) {
  return strip_dots(replace_pointer_runs(pointer));
}

struct Child {
  std::string key;
  const JsonValue* expression;
};

std::vector<Child> child_expressions(const JsonValue& node) {
  std::vector<const JsonObject::Entry*> entries;
  entries.reserve(node.as_object().size());
  for (const auto& entry : node.as_object().entries()) entries.push_back(&entry);
  std::sort(entries.begin(), entries.end(),
            [](const JsonObject::Entry* left, const JsonObject::Entry* right) {
              return left->first < right->first;
            });
  std::vector<Child> children;
  for (const JsonObject::Entry* entry : entries) {
    if (control_keys().count(entry->first) != 0) continue;
    const JsonValue& value = entry->second;
    const JsonValue* direct = as_expression(value);
    if (direct != nullptr) {
      children.push_back(Child{entry->first, direct});
    } else if (value.is_array()) {
      const auto& items = value.as_array();
      for (std::size_t index = 0; index < items.size(); ++index) {
        const JsonValue* nested = as_expression(items[index]);
        if (nested != nullptr) {
          children.push_back(Child{entry->first + "/" + std::to_string(index), nested});
        }
      }
    } else if (value.is_object()) {
      for (const auto& nested_entry : value.as_object().entries()) {
        const JsonValue* nested = as_expression(nested_entry.second);
        if (nested != nullptr) {
          children.push_back(Child{entry->first + "/" + nested_entry.first, nested});
        }
      }
    }
  }
  return children;
}

JsonValue string_array(const std::vector<std::string>& values) {
  JsonValue::Array array;
  array.reserve(values.size());
  for (const std::string& value : values) array.emplace_back(value);
  return JsonValue(std::move(array));
}

JsonValue make_edge(const std::string& edgeId, const std::string& kind,
                    const std::string& fromCellId, const std::string& toCellId,
                    const std::string& authorityDigest, const std::string& pointer,
                    const std::string& selectsVariant, const std::string& groupId,
                    const std::string& recurrenceAuthorityId) {
  JsonObject edge;
  edge.set("edgeId", JsonValue(edgeId));
  edge.set("kind", JsonValue(kind));
  JsonObject from;
  from.set("cellId", JsonValue(fromCellId));
  from.set("portId", JsonValue(fromCellId + ":outcome"));
  edge.set("from", JsonValue(std::move(from)));
  JsonObject to;
  to.set("cellId", JsonValue(toCellId));
  to.set("portId", JsonValue(toCellId + ":input"));
  edge.set("to", JsonValue(std::move(to)));
  edge.set("edgeContractId", JsonValue("semantic-value.v1"));
  edge.set("authorityDigest", JsonValue(authorityDigest));
  edge.set("sourcePointers",
           string_array({"semantic-transformation.authority.json#/" + pointer}));
  if (!selectsVariant.empty()) edge.set("selectsVariant", JsonValue(selectsVariant));
  if (!groupId.empty()) edge.set("groupId", JsonValue(groupId));
  if (!recurrenceAuthorityId.empty()) {
    edge.set("recurrenceAuthorityId", JsonValue(recurrenceAuthorityId));
  }
  return JsonValue(std::move(edge));
}

class Compiler {
 public:
  TransformationFragment run(const std::string& transformationId, const JsonValue& root,
                             const std::string& parentCellId, const std::string& authorityDigest,
                             long long maximumCollectionIterations,
                             const std::string& scopeId) {
    return compile_node(transformationId, root, parentCellId, "expression", authorityDigest,
                        maximumCollectionIterations, scopeId);
  }

 private:
  static void merge(TransformationFragment& target, const TransformationFragment& source) {
    target.cells.insert(target.cells.end(), source.cells.begin(), source.cells.end());
    target.edges.insert(target.edges.end(), source.edges.begin(), source.edges.end());
    target.edgeGroups.insert(target.edgeGroups.end(), source.edgeGroups.begin(),
                             source.edgeGroups.end());
    target.recurrenceAuthorities.insert(target.recurrenceAuthorities.end(),
                                        source.recurrenceAuthorities.begin(),
                                        source.recurrenceAuthorities.end());
    target.requiredProviderSlots.insert(target.requiredProviderSlots.end(),
                                        source.requiredProviderSlots.begin(),
                                        source.requiredProviderSlots.end());
  }

  TransformationFragment compile_node(const std::string& transformationId, const JsonValue& node,
                                      const std::string& parentCellId, const std::string& pointer,
                                      const std::string& authorityDigest,
                                      long long maximumCollectionIterations,
                                      const std::string& scopeId) {
    const std::string op =
        (member(node, "op") != nullptr && member(node, "op")->is_string())
            ? member(node, "op")->as_string()
            : "undefined";
    const std::string safe = safe_pointer(pointer);
    const std::string cellId = "cell:mechanic:" + scopeId + ":" + safe;
    if (op == "if") {
      return compile_if(transformationId, node, parentCellId, pointer, cellId, authorityDigest,
                        maximumCollectionIterations, scopeId);
    }

    TransformationFragment result;
    result.exitCellIds.push_back(cellId);

    std::vector<TransformationFragment> children;
    for (const Child& child : child_expressions(node)) {
      children.push_back(compile_node(transformationId, *child.expression, parentCellId,
                                      pointer + "/" + child.key, authorityDigest,
                                      maximumCollectionIterations, scopeId));
    }
    for (const TransformationFragment& child : children) merge(result, child);

    const std::string providerSlotId = "slot:mechanic:" + scopeId + ":" + safe;
    const bool collection = collection_operators().count(op) != 0;
    const std::vector<std::string> variants =
        collection ? std::vector<std::string>{"CONTINUE", "STOP"}
                   : std::vector<std::string>{"VALUE"};

    JsonObject cell;
    cell.set("cellId", JsonValue(cellId));
    cell.set("semanticAddress", JsonValue(transformationId + "#/" + pointer));
    cell.set("altitude", JsonValue("mechanic"));
    cell.set("parentCellId", JsonValue(parentCellId));
    JsonObject input;
    input.set("portId", JsonValue(cellId + ":input"));
    input.set("contractId", JsonValue("semantic-value.v1"));
    input.set("cardinality", JsonValue(children.size() > 1 ? "named-product" : "one"));
    cell.set("input", JsonValue(std::move(input)));
    JsonObject execution;
    execution.set("kind", JsonValue("mechanic"));
    execution.set("authorityId", JsonValue("mechanic:" + op + ".v1"));
    execution.set("authorityDigest", JsonValue(sha256_value(node)));
    execution.set("protocolRef", JsonValue("cell-execution-protocol.v1"));
    execution.set("providerSlotId", JsonValue(providerSlotId));
    execution.set("configuration", node);
    cell.set("execution", JsonValue(std::move(execution)));
    JsonObject outcome;
    outcome.set("portId", JsonValue(cellId + ":outcome"));
    outcome.set("contractId", JsonValue("semantic-value.v1"));
    outcome.set("variants", string_array(variants));
    cell.set("outcome", JsonValue(std::move(outcome)));
    cell.set("sourcePointers",
             string_array({"semantic-transformation.authority.json#/" + pointer}));
    cell.set("sourceAuthorityDigests", string_array({authorityDigest}));
    result.cells.push_back(JsonValue(std::move(cell)));

    std::vector<std::string> profile_constraints{"target-neutral"};
    if (!collection) profile_constraints.push_back("deterministic");
    JsonObject slot;
    slot.set("slotId", JsonValue(providerSlotId));
    slot.set("cellId", JsonValue(cellId));
    slot.set("mechanicId", JsonValue(op));
    slot.set("profileConstraints", string_array(profile_constraints));
    result.requiredProviderSlots.push_back(JsonValue(std::move(slot)));

    if (children.empty()) {
      result.entryCellIds.push_back(cellId);
    } else {
      result.entryCellIds = children.front().entryCellIds;
      for (std::size_t index = 0; index + 1 < children.size(); ++index) {
        result.edges.push_back(make_edge(cellId + ":dependency:" + std::to_string(index + 1),
                                         "sequence", children[index].exitCellIds.front(),
                                         children[index + 1].entryCellIds.front(), authorityDigest,
                                         pointer, "", "", ""));
      }
      result.edges.push_back(make_edge(cellId + ":dependency:result", "sequence",
                                       children.back().exitCellIds.front(), cellId, authorityDigest,
                                       pointer, "", "", ""));
    }

    if (collection) {
      const std::string recurrenceAuthorityId = "recurrence:" + scopeId + ":" + safe;
      const std::string groupId = "group:" + recurrenceAuthorityId;
      JsonValue recur = make_edge(cellId + ":recur", "recurrence", cellId, cellId, authorityDigest,
                                  pointer, "CONTINUE", groupId, recurrenceAuthorityId);
      const std::string recurEdgeId = cellId + ":recur";
      result.edges.push_back(recur);
      JsonObject group;
      group.set("groupId", JsonValue(groupId));
      group.set("kind", JsonValue("recurrence"));
      group.set("edgeIds", string_array({recurEdgeId}));
      group.set("policy", JsonValue("bounded"));
      result.edgeGroups.push_back(JsonValue(std::move(group)));

      JsonObject bound;
      bound.set("transformationId", JsonValue(transformationId));
      bound.set("scopeId", JsonValue(scopeId));
      bound.set("pointer", JsonValue(pointer));
      bound.set("maximumCollectionIterations", JsonValue(maximumCollectionIterations));
      JsonObject authority;
      authority.set("recurrenceAuthorityId", JsonValue(recurrenceAuthorityId));
      authority.set("continuationVariant", JsonValue("CONTINUE"));
      authority.set("stopVariant", JsonValue("STOP"));
      authority.set("maximumIterations", JsonValue(maximumCollectionIterations));
      authority.set("cancellationPolicy", JsonValue("immediate"));
      authority.set("authorityDigest", JsonValue(sha256_value(JsonValue(std::move(bound)))));
      result.recurrenceAuthorities.push_back(JsonValue(std::move(authority)));
    }

    return result;
  }

  TransformationFragment compile_if(const std::string& transformationId, const JsonValue& node,
                                    const std::string& parentCellId, const std::string& pointer,
                                    const std::string& cellId, const std::string& authorityDigest,
                                    long long maximumCollectionIterations,
                                    const std::string& scopeId) {
    const JsonValue* when_node = member(node, "when");
    const JsonValue* then_node = member(node, "then");
    const JsonValue* else_node = member(node, "else");
    const JsonValue* when = when_node != nullptr ? as_expression(*when_node) : nullptr;
    const JsonValue* then_value = then_node != nullptr ? as_expression(*then_node) : nullptr;
    const JsonValue* else_value = else_node != nullptr ? as_expression(*else_node) : nullptr;
    if (when == nullptr || then_value == nullptr || else_value == nullptr) {
      throw std::runtime_error("TRANSFORMATION_IF_INCOMPLETE: '" + pointer + "'.");
    }

    TransformationFragment predicate =
        compile_node(transformationId, *when, parentCellId, pointer + "/when", authorityDigest,
                     maximumCollectionIterations, scopeId);
    TransformationFragment selected =
        compile_node(transformationId, *then_value, parentCellId, pointer + "/then",
                     authorityDigest, maximumCollectionIterations, scopeId);
    TransformationFragment alternate =
        compile_node(transformationId, *else_value, parentCellId, pointer + "/else",
                     authorityDigest, maximumCollectionIterations, scopeId);

    TransformationFragment result;
    result.entryCellIds = predicate.entryCellIds;
    result.exitCellIds.push_back(cellId);
    merge(result, predicate);
    merge(result, selected);
    merge(result, alternate);

    const std::string routerId = cellId + ":selection";
    JsonObject router;
    router.set("cellId", JsonValue(routerId));
    router.set("semanticAddress", JsonValue(transformationId + "#/" + pointer + "/selection"));
    router.set("altitude", JsonValue("mechanic"));
    router.set("parentCellId", JsonValue(parentCellId));
    JsonObject router_input;
    router_input.set("portId", JsonValue(routerId + ":input"));
    router_input.set("contractId", JsonValue("semantic-value.v1"));
    router.set("input", JsonValue(std::move(router_input)));
    JsonObject router_execution;
    router_execution.set("kind", JsonValue("junction"));
    router_execution.set("authorityId", JsonValue("junction:boolean-selection.v1"));
    router_execution.set("authorityDigest", JsonValue(sha256_value(*when_node)));
    router_execution.set("protocolRef", JsonValue("cell-execution-protocol.v1"));
    router.set("execution", JsonValue(std::move(router_execution)));
    JsonObject router_outcome;
    router_outcome.set("portId", JsonValue(routerId + ":outcome"));
    router_outcome.set("contractId", JsonValue("semantic-value.v1"));
    router_outcome.set("variants", string_array({"TRUE", "FALSE"}));
    router.set("outcome", JsonValue(std::move(router_outcome)));
    router.set("sourcePointers",
               string_array({"semantic-transformation.authority.json#/" + pointer + "/when"}));
    router.set("sourceAuthorityDigests", string_array({authorityDigest}));
    result.cells.push_back(JsonValue(std::move(router)));

    const std::string resultSlotId =
        "slot:mechanic:" + scopeId + ":" + replace_pointer_runs(pointer) + ":result";
    JsonObject identity;
    identity.set("cellId", JsonValue(cellId));
    identity.set("semanticAddress", JsonValue(transformationId + "#/" + pointer));
    identity.set("altitude", JsonValue("mechanic"));
    identity.set("parentCellId", JsonValue(parentCellId));
    JsonObject identity_input;
    identity_input.set("portId", JsonValue(cellId + ":input"));
    identity_input.set("contractId", JsonValue("semantic-value.v1"));
    identity.set("input", JsonValue(std::move(identity_input)));
    JsonObject identity_execution;
    identity_execution.set("kind", JsonValue("mechanic"));
    identity_execution.set("authorityId", JsonValue("mechanic:identity.v1"));
    identity_execution.set("authorityDigest", JsonValue(sha256_value(node)));
    identity_execution.set("protocolRef", JsonValue("cell-execution-protocol.v1"));
    identity_execution.set("providerSlotId", JsonValue(resultSlotId));
    identity.set("execution", JsonValue(std::move(identity_execution)));
    JsonObject identity_outcome;
    identity_outcome.set("portId", JsonValue(cellId + ":outcome"));
    identity_outcome.set("contractId", JsonValue("semantic-value.v1"));
    identity_outcome.set("variants", string_array({"VALUE"}));
    identity.set("outcome", JsonValue(std::move(identity_outcome)));
    identity.set("sourcePointers",
                 string_array({"semantic-transformation.authority.json#/" + pointer}));
    identity.set("sourceAuthorityDigests", string_array({authorityDigest}));
    result.cells.push_back(JsonValue(std::move(identity)));

    JsonObject result_slot;
    result_slot.set("slotId", JsonValue(resultSlotId));
    result_slot.set("cellId", JsonValue(cellId));
    result_slot.set("mechanicId", JsonValue("identity"));
    result_slot.set("profileConstraints", string_array({"deterministic", "target-neutral"}));
    result.requiredProviderSlots.push_back(JsonValue(std::move(result_slot)));

    result.edges.push_back(make_edge(routerId + ":predicate", "sequence",
                                     predicate.exitCellIds.front(), routerId, authorityDigest,
                                     pointer, "", "", ""));
    const std::string groupId = "group:" + routerId;
    result.edges.push_back(make_edge(routerId + ":true", "selection", routerId,
                                     selected.entryCellIds.front(), authorityDigest, pointer, "TRUE",
                                     groupId, ""));
    result.edges.push_back(make_edge(routerId + ":false", "selection", routerId,
                                     alternate.entryCellIds.front(), authorityDigest, pointer,
                                     "FALSE", groupId, ""));

    JsonObject group;
    group.set("groupId", JsonValue(groupId));
    group.set("kind", JsonValue("selection"));
    group.set("edgeIds", string_array({routerId + ":true", routerId + ":false"}));
    group.set("policy", JsonValue("exactly-one"));
    group.set("exhaustive", JsonValue(true));
    group.set("exclusive", JsonValue(true));
    group.set("defaultEdgeId", JsonValue(routerId + ":false"));
    result.edgeGroups.push_back(JsonValue(std::move(group)));

    result.edges.push_back(make_edge(cellId + ":then-result", "sequence",
                                     selected.exitCellIds.front(), cellId, authorityDigest, pointer,
                                     "", "", ""));
    result.edges.push_back(make_edge(cellId + ":else-result", "sequence",
                                     alternate.exitCellIds.front(), cellId, authorityDigest, pointer,
                                     "", "", ""));
    return result;
  }
};

}  // namespace

TransformationFragment TransformationGraphCompiler::compile(
    const std::string& transformationId, const JsonValue& root, const std::string& parentCellId,
    const std::string& authorityDigest, long long maximumCollectionIterations,
    const std::string& scopeId) const {
  return Compiler().run(transformationId, root, parentCellId, authorityDigest,
                        maximumCollectionIterations, scopeId);
}

}  // namespace sda::graph
