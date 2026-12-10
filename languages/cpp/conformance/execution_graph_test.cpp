#include <algorithm>
#include <cstddef>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <map>
#include <optional>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "graph/consumer_host.hpp"
#include "graph/execution_graph_compiler.hpp"
#include "graph/execution_graph_execution_provider.hpp"
#include "graph/execution_graph_mechanic_provider.hpp"
#include "graph/execution_graph_scheduler.hpp"

namespace {

using sda::graph::BindingContext;
using sda::graph::canonical_graph_digest;
using sda::graph::create_mechanic_provider;
using sda::graph::execute_graph_plan;
using sda::graph::execute_semantic_execution_graph;
using sda::graph::ExecutionContext;
using sda::graph::ExecutionGraphCompilation;
using sda::graph::ExecutionProviderContext;
using sda::graph::GraphConsumerOptions;
using sda::graph::GraphProvider;
using sda::graph::JsonObject;
using sda::graph::JsonValue;
using sda::graph::parse_ordered_json;
using sda::graph::ProviderOutcome;
using sda::graph::SchedulerOptions;
using sda::graph::SemanticExecutionGraphCompiler;
using sda::graph::SemanticExecutionGraphScheduler;
using sda::graph::sha256_digest;

const std::string kD = "sha256:" + std::string(64, 'a');

int g_checks = 0;
int g_failures = 0;

void check(bool condition, const std::string& message) {
  g_checks += 1;
  if (!condition) {
    g_failures += 1;
    std::cout << "FAIL: " << message << "\n";
  }
}

const JsonValue* member_ptr(const JsonValue& value, std::string_view key) {
  if (!value.is_object()) return nullptr;
  return value.as_object().find(key);
}

std::string text_of(const JsonValue& value, std::string_view key,
                    const std::string& fallback = std::string()) {
  const JsonValue* found = member_ptr(value, key);
  return (found != nullptr && found->is_string()) ? found->as_string() : fallback;
}

JsonValue object(std::initializer_list<std::pair<std::string, JsonValue>> entries) {
  JsonObject result;
  for (const auto& [key, value] : entries) result.set(key, value);
  return JsonValue(std::move(result));
}

JsonValue string_array(const std::vector<std::string>& values) {
  JsonValue::Array array;
  array.reserve(values.size());
  for (const std::string& value : values) array.emplace_back(value);
  return JsonValue(std::move(array));
}

ProviderOutcome outcome_value(const JsonValue& value) {
  return ProviderOutcome{value, {}, {}};
}

ProviderOutcome outcome_variant(const JsonValue& value, const std::string& variant) {
  return ProviderOutcome{value, variant, {}};
}

ProviderOutcome outcome_disposition(const JsonValue& value, const std::string& variant,
                                    const std::string& disposition) {
  return ProviderOutcome{value, variant, disposition};
}

std::vector<std::string> testimony_ids(const JsonValue& result, const std::string& key,
                                       const std::string& id_key) {
  std::vector<std::string> ids;
  const JsonValue* list = member_ptr(result, key);
  if (list == nullptr || !list->is_array()) return ids;
  for (const JsonValue& item : list->as_array()) {
    if (const JsonValue* id = member_ptr(item, id_key)) {
      if (id->is_string()) ids.push_back(id->as_string());
    }
  }
  return ids;
}

int count_admission(const JsonValue& result, const std::string& disposition) {
  int count = 0;
  const JsonValue* list = member_ptr(result, "edgeTestimony");
  if (list == nullptr || !list->is_array()) return count;
  for (const JsonValue& item : list->as_array()) {
    if (text_of(item, "admissionDisposition") == disposition) count += 1;
  }
  return count;
}

template <typename F>
bool throws_with(F&& action, const std::string& fragment) {
  try {
    action();
  } catch (const std::exception& error) {
    return std::string(error.what()).find(fragment) != std::string::npos;
  } catch (...) {
    return false;
  }
  return false;
}

struct CellOptions {
  std::string altitude = "mechanic";
  std::string kind;
  std::string authorityId;
  std::string inputContract = "value.v1";
  std::string outcomeContract = "value.v1";
  std::vector<std::string> variants{"SUCCESS"};
  std::string parentCellId;
  bool hasParent = false;
  bool terminal = false;
  bool slot = true;
  std::string primitiveProfileId;
  std::string cardinality;
  bool hasConfiguration = false;
  JsonValue configuration;
  bool observational = false;
  std::map<std::string, std::string> variantClassifications;
};

JsonValue make_cell(const std::string& id, const CellOptions& options = {}) {
  const std::string kind = options.kind.empty()
                               ? (options.altitude == "physical" ? "physical" : "mechanic")
                               : options.kind;
  const std::string authority =
      options.authorityId.empty() ? "authority:" + id : options.authorityId;
  JsonValue input = object({{"portId", id + ":input"}, {"contractId", options.inputContract}});
  if (!options.cardinality.empty()) input.as_object().set("cardinality", options.cardinality);
  JsonValue execution = object({{"kind", kind},
                                {"authorityId", authority},
                                {"authorityDigest", kD},
                                {"protocolRef", "cell-execution-protocol.v1"}});
  if (options.slot) execution.as_object().set("providerSlotId", "slot:" + id);
  if (!options.primitiveProfileId.empty()) {
    execution.as_object().set("primitiveProfileId", options.primitiveProfileId);
  }
  if (options.hasConfiguration) execution.as_object().set("configuration", options.configuration);
  if (options.observational) execution.as_object().set("observational", true);
  JsonValue outcome =
      object({{"portId", id + ":outcome"}, {"contractId", options.outcomeContract}});
  outcome.as_object().set("variants", string_array(options.variants));
  if (!options.variantClassifications.empty()) {
    JsonObject classifications;
    for (const auto& [variant, classification] : options.variantClassifications) {
      classifications.set(variant, JsonValue(classification));
    }
    outcome.as_object().set("variantClassifications", JsonValue(std::move(classifications)));
  }
  JsonObject cell;
  cell.set("cellId", id);
  cell.set("semanticAddress", "fixture/" + id);
  cell.set("altitude", options.altitude);
  cell.set("parentCellId", options.hasParent ? JsonValue(options.parentCellId) : JsonValue());
  cell.set("input", input);
  cell.set("execution", execution);
  cell.set("outcome", outcome);
  cell.set("sourcePointers", string_array({"fixture.json#/" + id}));
  cell.set("sourceAuthorityDigests", string_array({kD}));
  if (options.terminal) cell.set("terminal", true);
  return JsonValue(std::move(cell));
}

JsonValue make_edge(const std::string& id, const std::string& kind, const JsonValue& from_cell,
                    const JsonValue& to_cell,
                    std::initializer_list<std::pair<std::string, JsonValue>> extra = {}) {
  const JsonValue* from_outcome = member_ptr(from_cell, "outcome");
  const JsonValue* to_input = member_ptr(to_cell, "input");
  const JsonValue* to_outcome = member_ptr(to_cell, "outcome");
  const std::string from_port = text_of(*from_outcome, "portId");
  const std::string to_port =
      kind == "return" ? text_of(*to_outcome, "portId") : text_of(*to_input, "portId");
  JsonObject edge;
  edge.set("edgeId", id);
  edge.set("kind", kind);
  edge.set("from", object({{"cellId", text_of(from_cell, "cellId")}, {"portId", from_port}}));
  edge.set("to", object({{"cellId", text_of(to_cell, "cellId")}, {"portId", to_port}}));
  edge.set("edgeContractId", text_of(*to_input, "contractId"));
  edge.set("authorityDigest", kD);
  edge.set("sourcePointers", string_array({"fixture.json#/edges/" + id}));
  for (const auto& [key, value] : extra) edge.set(key, value);
  return JsonValue(std::move(edge));
}

struct GraphOptions {
  JsonValue::Array decompositions;
  JsonValue::Array edgeGroups;
  JsonValue::Array recurrenceAuthorities;
};

JsonValue make_graph(const std::string& id, const JsonValue& root,
                     const std::vector<JsonValue>& cells, const std::vector<JsonValue>& edges,
                     const GraphOptions& options = {}) {
  JsonObject graph;
  graph.set("graphType", "sda-semantic-execution-graph.v1");
  graph.set("graphId", "graph:" + id);
  graph.set("graphVersion", "1.0.0");
  graph.set("rootCellId", text_of(root, "cellId"));
  graph.set("authority", object({{"capabilityId", id},
                                 {"authorityDigest", kD},
                                 {"sourceRefs", string_array({"fixture.json"})}}));
  JsonValue::Array cell_array;
  for (const JsonValue& cell : cells) cell_array.push_back(cell);
  graph.set("cells", JsonValue(std::move(cell_array)));
  JsonValue::Array edge_array;
  for (const JsonValue& edge : edges) edge_array.push_back(edge);
  graph.set("edges", JsonValue(std::move(edge_array)));
  graph.set("decompositions", JsonValue(options.decompositions));
  graph.set("edgeGroups", JsonValue(options.edgeGroups));
  graph.set("recurrenceAuthorities", JsonValue(options.recurrenceAuthorities));
  JsonValue::Array slots;
  for (const JsonValue& cell : cells) {
    const JsonValue* execution = member_ptr(cell, "execution");
    const JsonValue* slot = execution != nullptr ? member_ptr(*execution, "providerSlotId") : nullptr;
    if (slot != nullptr && slot->is_string()) {
      slots.push_back(object({{"slotId", *slot},
                             {"cellId", text_of(cell, "cellId")},
                             {"mechanicId", text_of(cell, "cellId")},
                             {"profileConstraints", string_array({"deterministic"})}}));
    }
  }
  graph.set("requiredProviderSlots", JsonValue(std::move(slots)));
  return JsonValue(std::move(graph));
}

JsonValue make_overlay(const JsonValue& graph,
                       const std::map<std::string, std::string>& providers_by_cell = {}) {
  JsonValue::Array bindings;
  const JsonValue* slots = member_ptr(graph, "requiredProviderSlots");
  if (slots != nullptr && slots->is_array()) {
    for (const JsonValue& slot : slots->as_array()) {
      const std::string cell_id = text_of(slot, "cellId");
      const auto found = providers_by_cell.find(cell_id);
      const std::string profile =
          found == providers_by_cell.end() ? "provider:" + cell_id : found->second;
      bindings.push_back(object({{"slotId", *member_ptr(slot, "slotId")},
                                 {"cellId", cell_id},
                                 {"mechanicId", *member_ptr(slot, "mechanicId")},
                                 {"providerProfileId", profile},
                                 {"providerProfileDigest",
                                  sha256_digest(object({{"cellId", cell_id}}))},
                                 {"implementationRef", "fixture-provider"}}));
    }
  }
  JsonObject overlay;
  overlay.set("overlayType", "execution-graph-realization-overlay.v1");
  overlay.set("overlayId", "overlay:" + text_of(graph, "graphId") + ":node");
  overlay.set("graphId", text_of(graph, "graphId"));
  overlay.set("canonicalGraphDigest", canonical_graph_digest(graph));
  overlay.set("targetId", "node");
  overlay.set("providerBindings", JsonValue(std::move(bindings)));
  overlay.set("physicalCells", JsonValue(JsonValue::Array{}));
  overlay.set("physicalEdges", JsonValue(JsonValue::Array{}));
  return JsonValue(std::move(overlay));
}

JsonValue make_plan(const JsonValue& graph, const JsonValue& overlay) {
  JsonObject plan;
  plan.set("executionEmbodimentPlanType", "consumer-execution-embodiment-plan.v3");
  plan.set("canonicalGraphDigest", canonical_graph_digest(graph));
  plan.set("canonicalGraph", graph);
  plan.set("realizationOverlay", overlay);
  return JsonValue(std::move(plan));
}

JsonValue execute_graph(const JsonValue& graph, const JsonValue& overlay,
                        const std::map<std::string, GraphProvider>& providers,
                        const JsonValue& input, SchedulerOptions options = {}) {
  options.providers = providers;
  return SemanticExecutionGraphScheduler(make_plan(graph, overlay), std::move(options))
      .execute(input);
}

JsonValue run_case_with(const JsonValue& graph,
                        const std::map<std::string, GraphProvider>& providers,
                        const JsonValue& input, SchedulerOptions options) {
  return execute_graph(graph, make_overlay(graph), providers, input, std::move(options));
}

JsonValue run_case(const JsonValue& graph,
                   const std::map<std::string, GraphProvider>& providers,
                   const JsonValue& input) {
  return run_case_with(graph, providers, input, SchedulerOptions{});
}

JsonValue read_json_file(const std::filesystem::path& path) {
  std::ifstream stream(path, std::ios::binary);
  if (!stream) throw std::runtime_error("cannot read fixture: " + path.string());
  std::ostringstream buffer;
  buffer << stream.rdbuf();
  return parse_ordered_json(buffer.str());
}

void run_shared_fixture(const std::filesystem::path& root, const std::string& relative,
                        const std::map<std::string, GraphProvider>& providers) {
  const JsonValue document = read_json_file(root / relative);
  const JsonValue* plan = member_ptr(document, "plan");
  const JsonValue* input = member_ptr(document, "input");
  const JsonValue* expected = member_ptr(document, "expected");
  check(plan != nullptr && input != nullptr && expected != nullptr, relative + ": fixture shape");

  const std::string canonical = canonical_graph_digest(*member_ptr(*plan, "canonicalGraph"));
  std::cout << "  " << relative << " canonicalGraphDigest=" << canonical << "\n";
  check(canonical == text_of(*plan, "canonicalGraphDigest"),
        relative + ": canonicalGraphDigest " + canonical + " != " +
            text_of(*plan, "canonicalGraphDigest"));

  SchedulerOptions options;
  options.providers = providers;
  if (const JsonValue* root_execution = member_ptr(document, "rootExecutionId")) {
    if (root_execution->is_string()) options.rootExecutionId = root_execution->as_string();
  }
  const JsonValue result =
      SemanticExecutionGraphScheduler(*plan, std::move(options)).execute(*input);
  std::cout << "  " << relative << " observedPathDigest="
            << text_of(result, "observedPathDigest") << "\n";

  if (member_ptr(*expected, "disposition") != nullptr) {
    check(text_of(result, "disposition") == text_of(*expected, "disposition"),
          relative + ": disposition " + text_of(result, "disposition") + " != " +
              text_of(*expected, "disposition"));
  }
  if (const JsonValue* outcome = member_ptr(*expected, "outcome")) {
    const JsonValue* actual = member_ptr(result, "outcome");
    check(actual != nullptr && *actual == *outcome, relative + ": outcome mismatch");
  }
  if (const JsonValue* digest = member_ptr(*expected, "observedPathDigest")) {
    check(text_of(result, "observedPathDigest") == digest->as_string(),
          relative + ": observedPathDigest " + text_of(result, "observedPathDigest") + " != " +
              digest->as_string());
  }
  if (const JsonValue* cells = member_ptr(*expected, "selectedCellIds")) {
    check(string_array(testimony_ids(result, "cellTestimony", "cellId")) == *cells,
          relative + ": selectedCellIds mismatch");
  }
  if (const JsonValue* edges = member_ptr(*expected, "selectedEdgeIds")) {
    check(string_array(testimony_ids(result, "edgeTestimony", "edgeId")) == *edges,
          relative + ": selectedEdgeIds mismatch");
  }
  if (member_ptr(*expected, "joinIterationId") != nullptr) {
    const JsonValue* edges = member_ptr(result, "edgeTestimony");
    if (edges != nullptr && edges->is_array()) {
      for (const JsonValue& edge : edges->as_array()) {
        const std::string edge_id = text_of(edge, "edgeId");
        if (edge_id == "edge:scope-join:findings" || edge_id == "edge:scope-join:review") {
          check(member_ptr(edge, "iterationId") == nullptr,
                relative + ": join edge carries iterationId " + edge_id);
        }
      }
    }
  }
}

std::map<std::string, GraphProvider> cross_target_providers() {
  std::map<std::string, GraphProvider> providers;
  providers["portable:cell:choose"] = [](const JsonValue& input, const ExecutionContext&) {
    const JsonValue* route = member_ptr(input, "route");
    return outcome_variant(input, route != nullptr && route->is_string() ? route->as_string()
                                                                         : std::string());
  };
  providers["portable:cell:left"] = [](const JsonValue& input, const ExecutionContext&) {
    const JsonValue* request = member_ptr(input, "requestId");
    return outcome_value(object(
        {{"selected", "LEFT"}, {"requestId", request != nullptr ? *request : JsonValue()}}));
  };
  providers["portable:cell:right"] = [](const JsonValue& input, const ExecutionContext&) {
    const JsonValue* request = member_ptr(input, "requestId");
    return outcome_value(object(
        {{"selected", "RIGHT"}, {"requestId", request != nullptr ? *request : JsonValue()}}));
  };
  return providers;
}

std::map<std::string, GraphProvider> for_each_providers() {
  std::map<std::string, GraphProvider> providers;
  providers["provider:parity.fold:body"] = [](const JsonValue& element, const ExecutionContext&) {
    return outcome_value(object({{"caseId", *member_ptr(element, "caseId")},
                                 {"actual", *member_ptr(element, "actual")},
                                 {"expected", *member_ptr(element, "expected")}}));
  };
  providers["provider:parity.compare"] = [](const JsonValue& results, const ExecutionContext&) {
    bool passed = true;
    JsonValue::Array cases;
    for (const JsonValue& item : results.as_array()) {
      const JsonValue* actual = member_ptr(item, "actual");
      const JsonValue* expected = member_ptr(item, "expected");
      if (actual == nullptr || expected == nullptr || !(*actual == *expected)) passed = false;
      cases.push_back(*member_ptr(item, "caseId"));
    }
    return outcome_value(object({{"passed", passed}, {"cases", JsonValue(std::move(cases))}}));
  };
  return providers;
}

std::map<std::string, GraphProvider> decomposed_rejoin_providers() {
  std::map<std::string, GraphProvider> providers;
  providers["portable:cell:scope-root"] = [](const JsonValue& input, const ExecutionContext&) {
    return outcome_value(input);
  };
  providers["portable:cell:scope-loop"] = [](const JsonValue& input, const ExecutionContext&) {
    int pass = 0;
    if (const JsonValue* declared = member_ptr(input, "pass")) {
      if (declared->is_number()) pass = static_cast<int>(declared->as_number());
    }
    JsonValue value = input;
    value.as_object().set("pass", pass + 1);
    return outcome_variant(value, pass != 0 ? "STOP" : "CONTINUE");
  };
  providers["portable:cell:scope-done"] = [](const JsonValue&, const ExecutionContext&) {
    return outcome_value(object({{"findings", JsonValue(JsonValue::Array{})}}));
  };
  providers["portable:cell:scope-review"] = [](const JsonValue&, const ExecutionContext&) {
    return outcome_value(object({{"review", "AGREE"}}));
  };
  providers["portable:cell:scope-joined"] = [](const JsonValue& input, const ExecutionContext&) {
    return outcome_value(input);
  };
  return providers;
}

void case_selection() {
  const JsonValue root = make_cell("cell:choose", CellOptions{.variants = {"LEFT", "RIGHT"}});
  const JsonValue left = make_cell("cell:left", CellOptions{.terminal = true});
  const JsonValue right = make_cell("cell:right", CellOptions{.terminal = true});
  const JsonValue left_edge = make_edge("edge:left", "selection", root, left,
                                        {{"selectsVariant", "LEFT"}, {"groupId", "group:choice"}});
  const JsonValue right_edge = make_edge("edge:right", "selection", root, right,
                                         {{"selectsVariant", "RIGHT"}, {"groupId", "group:choice"}});
  GraphOptions graph_options;
  graph_options.edgeGroups.push_back(
      object({{"groupId", "group:choice"},
              {"kind", "selection"},
              {"edgeIds", string_array({"edge:left", "edge:right"})},
              {"policy", "exactly-one"},
              {"exhaustive", true},
              {"exclusive", true}}));
  const JsonValue graph = make_graph("selection", root, {root, left, right},
                                     {left_edge, right_edge}, graph_options);
  std::map<std::string, GraphProvider> providers;
  providers["provider:cell:choose"] = [](const JsonValue&, const ExecutionContext&) {
    return outcome_variant(object({{"chosen", "left"}}), "LEFT");
  };
  providers["provider:cell:left"] = [](const JsonValue& input, const ExecutionContext&) {
    JsonValue value = input;
    value.as_object().set("result", "left");
    return outcome_value(value);
  };
  providers["provider:cell:right"] = [](const JsonValue&, const ExecutionContext&) {
    return outcome_value(object({{"result", "right"}}));
  };
  const JsonValue result = run_case(graph, providers, object({{"request", true}}));
  check(*member_ptr(result, "outcome") == object({{"chosen", "left"}, {"result", "left"}}),
        "selection: outcome");
  check(string_array(testimony_ids(result, "cellTestimony", "cellId")) ==
            string_array({"cell:choose", "cell:left"}),
        "selection: cell testimony order");
  check(string_array(testimony_ids(result, "edgeTestimony", "edgeId")) ==
            string_array({"edge:left"}),
        "selection: edge testimony");
}

void case_boolean_junction() {
  const JsonValue predicate = make_cell(
      "cell:boolean-object-predicate",
      CellOptions{.kind = "junction",
                  .authorityId = "junction:boolean-selection.v1",
                  .variants = {"TRUE", "FALSE"},
                  .slot = false});
  const JsonValue truthy = make_cell("cell:boolean-object-truthy", CellOptions{.terminal = true});
  const JsonValue falsey = make_cell("cell:boolean-object-falsey", CellOptions{.terminal = true});
  const JsonValue true_edge = make_edge("edge:boolean-object:true", "selection", predicate, truthy,
                                        {{"selectsVariant", "TRUE"},
                                         {"groupId", "group:boolean-object"}});
  const JsonValue false_edge = make_edge("edge:boolean-object:false", "selection", predicate,
                                         falsey,
                                         {{"selectsVariant", "FALSE"},
                                          {"groupId", "group:boolean-object"}});
  GraphOptions graph_options;
  graph_options.edgeGroups.push_back(
      object({{"groupId", "group:boolean-object"},
              {"kind", "selection"},
              {"edgeIds", string_array({"edge:boolean-object:true", "edge:boolean-object:false"})},
              {"policy", "exactly-one"},
              {"exhaustive", true},
              {"exclusive", true},
              {"defaultEdgeId", "edge:boolean-object:false"}}));
  const JsonValue graph = make_graph("boolean-object-selection", predicate,
                                     {predicate, truthy, falsey}, {true_edge, false_edge},
                                     graph_options);
  std::map<std::string, GraphProvider> providers;
  providers["provider:cell:boolean-object-truthy"] =
      [](const JsonValue& value, const ExecutionContext&) {
        return outcome_value(object({{"selected", "truthy"}, {"value", value}}));
      };
  providers["provider:cell:boolean-object-falsey"] =
      [](const JsonValue& value, const ExecutionContext&) {
        return outcome_value(object({{"selected", "falsey"}, {"value", value}}));
      };
  const JsonValue result =
      run_case(graph, providers,
               object({{"disposition", "HOLD"},
                       {"findings", JsonValue(JsonValue::Array{object({{"code", "missing-input"}})})}}));
  check(text_of(*member_ptr(result, "outcome"), "selected") == "truthy", "boolean junction: outcome");
  check(string_array(testimony_ids(result, "edgeTestimony", "edgeId")) ==
            string_array({"edge:boolean-object:true"}),
        "boolean junction: edge testimony");
}

void case_broadcast_all_required_join() {
  const JsonValue root = make_cell("cell:broadcast");
  const JsonValue a = make_cell("cell:a");
  const JsonValue b = make_cell("cell:b");
  const JsonValue c = make_cell("cell:c");
  const JsonValue join =
      make_cell("cell:join", CellOptions{.terminal = true, .cardinality = "named-product"});
  std::vector<JsonValue> edges;
  edges.push_back(make_edge("edge:broadcast:cell:a", "broadcast", root, a,
                            {{"groupId", "group:broadcast"}}));
  edges.push_back(make_edge("edge:broadcast:cell:b", "broadcast", root, b,
                            {{"groupId", "group:broadcast"}}));
  edges.push_back(make_edge("edge:broadcast:cell:c", "broadcast", root, c,
                            {{"groupId", "group:broadcast"}}));
  for (const auto& [cell, slot] :
       std::vector<std::pair<JsonValue, std::string>>{{a, "a"}, {b, "b"}, {c, "c"}}) {
    edges.push_back(make_edge("edge:join:" + slot, "join", cell, join,
                              {{"groupId", "group:join"},
                               {"joinSlotId", slot},
                               {"bindingAuthorityId", "binding:join:" + slot}}));
  }
  GraphOptions graph_options;
  graph_options.edgeGroups.push_back(
      object({{"groupId", "group:broadcast"},
              {"kind", "broadcast"},
              {"edgeIds", string_array({"edge:broadcast:cell:a", "edge:broadcast:cell:b",
                                        "edge:broadcast:cell:c"})},
              {"policy", "all"}}));
  graph_options.edgeGroups.push_back(
      object({{"groupId", "group:join"},
              {"kind", "join"},
              {"edgeIds", string_array({"edge:join:a", "edge:join:b", "edge:join:c"})},
              {"policy", "all-required"},
              {"joinCellId", "cell:join"},
              {"requiredSlotIds", string_array({"a", "b", "c"})}}));
  const JsonValue graph =
      make_graph("fanout-join", root, {root, a, b, c, join}, edges, graph_options);
  std::map<std::string, GraphProvider> providers;
  for (const JsonValue* cell : {&root, &a, &b, &c, &join}) {
    const std::string id = text_of(*cell, "cellId");
    providers["provider:" + id] = [id, is_join = (id == "cell:join")](
                                      const JsonValue& input, const ExecutionContext&) {
      return outcome_value(is_join ? input : JsonValue(id));
    };
  }
  SchedulerOptions options;
  options.projectBinding = [](const std::string& binding, const JsonValue& value,
                              const BindingContext&) {
    return JsonValue(binding + ":" + value.as_string());
  };
  const JsonValue result = run_case_with(graph, providers, JsonValue("start"), options);
  check(*member_ptr(result, "outcome") ==
            object({{"a", "binding:join:a:cell:a"},
                    {"b", "binding:join:b:cell:b"},
                    {"c", "binding:join:c:cell:c"}}),
        "broadcast join: outcome");
  check(count_admission(result, "buffered") == 2, "broadcast join: two buffered legs");
}

void case_first_admitted_join() {
  const JsonValue root = make_cell("cell:first-broadcast");
  const JsonValue fast = make_cell("cell:fast");
  const JsonValue slow = make_cell("cell:slow");
  const JsonValue joined = make_cell("cell:first-joined", CellOptions{.terminal = true});
  std::vector<JsonValue> edges;
  edges.push_back(
      make_edge("edge:first:cell:fast", "broadcast", root, fast, {{"groupId", "group:first-broadcast"}}));
  edges.push_back(
      make_edge("edge:first:cell:slow", "broadcast", root, slow, {{"groupId", "group:first-broadcast"}}));
  edges.push_back(make_edge("edge:first-join:fast", "join", fast, joined,
                            {{"groupId", "group:first-join"}, {"joinSlotId", "fast"}}));
  edges.push_back(make_edge("edge:first-join:slow", "join", slow, joined,
                            {{"groupId", "group:first-join"}, {"joinSlotId", "slow"}}));
  GraphOptions graph_options;
  graph_options.edgeGroups.push_back(
      object({{"groupId", "group:first-broadcast"},
              {"kind", "broadcast"},
              {"edgeIds", string_array({"edge:first:cell:fast", "edge:first:cell:slow"})},
              {"policy", "all"}}));
  graph_options.edgeGroups.push_back(
      object({{"groupId", "group:first-join"},
              {"kind", "join"},
              {"edgeIds", string_array({"edge:first-join:fast", "edge:first-join:slow"})},
              {"policy", "first-admitted"},
              {"joinCellId", "cell:first-joined"},
              {"requiredSlotIds", string_array({})}}));
  const JsonValue graph =
      make_graph("first-admitted", root, {root, fast, slow, joined}, edges, graph_options);
  std::map<std::string, GraphProvider> providers;
  for (const JsonValue* cell : {&root, &fast, &slow, &joined}) {
    const std::string id = text_of(*cell, "cellId");
    providers["provider:" + id] = [id, is_join = (id == "cell:first-joined")](
                                      const JsonValue& input, const ExecutionContext&) {
      return outcome_value(is_join ? input : JsonValue(id));
    };
  }
  const JsonValue result = run_case(graph, providers, JsonValue("start"));
  check(*member_ptr(result, "outcome") == object({{"fast", "cell:fast"}}),
        "first-admitted join: outcome");
  int joined_count = 0;
  for (const JsonValue& item : member_ptr(result, "cellTestimony")->as_array()) {
    if (text_of(item, "cellId") == "cell:first-joined") joined_count += 1;
  }
  check(joined_count == 1, "first-admitted join: continues once");
  bool slow_cancelled = false;
  for (const JsonValue& item : member_ptr(result, "edgeTestimony")->as_array()) {
    if (text_of(item, "edgeId") == "edge:first-join:slow" &&
        text_of(item, "admissionDisposition") == "cancelled") {
      slow_cancelled = true;
    }
  }
  check(slow_cancelled, "first-admitted join: later leg cancelled");
}

void case_nested_decomposition() {
  const JsonValue parent = make_cell(
      "cell:parent", CellOptions{.altitude = "scenario", .kind = "scenario", .terminal = true, .slot = false});
  CellOptions child_options;
  child_options.parentCellId = "cell:parent";
  child_options.hasParent = true;
  const JsonValue child = make_cell("cell:child", child_options);
  const JsonValue returned = make_edge("edge:return", "return", child, parent);
  GraphOptions graph_options;
  graph_options.decompositions.push_back(
      object({{"parentCellId", "cell:parent"},
              {"entryCellIds", string_array({"cell:child"})},
              {"exitCellIds", string_array({"cell:child"})},
              {"returnBindingAuthorityId", "binding:return"}}));
  const JsonValue graph =
      make_graph("nested", parent, {parent, child}, {returned}, graph_options);
  std::map<std::string, GraphProvider> providers;
  providers["provider:cell:child"] = [](const JsonValue& input, const ExecutionContext&) {
    JsonValue value = input;
    value.as_object().set("nested", true);
    return outcome_value(value);
  };
  const JsonValue result = run_case(graph, providers, object({{"value", 1}}));
  check(*member_ptr(result, "outcome") == object({{"value", 1}, {"nested", true}}),
        "nested decomposition: outcome");
  check(string_array(testimony_ids(result, "cellTestimony", "cellId")) ==
            string_array({"cell:child", "cell:parent"}),
        "nested decomposition: testimony order");
}

void case_transformation_reentry() {
  const JsonValue transformation = make_cell(
      "cell:bound-transformation",
      CellOptions{.authorityId = "operation:sda-authority-transformation-port.v1",
                  .terminal = true});
  CellOptions leaf_options;
  leaf_options.parentCellId = "cell:bound-transformation";
  leaf_options.hasParent = true;
  const JsonValue leaf = make_cell("cell:bound-transformation-testimony", leaf_options);
  const JsonValue returned =
      make_edge("edge:bound-transformation-return", "return", leaf, transformation);
  GraphOptions graph_options;
  graph_options.decompositions.push_back(
      object({{"parentCellId", "cell:bound-transformation"},
              {"entryCellIds", string_array({"cell:bound-transformation-testimony"})},
              {"exitCellIds", string_array({"cell:bound-transformation-testimony"})},
              {"returnBindingAuthorityId", "binding:bound-transformation-return"}}));
  const JsonValue graph = make_graph("decomposed-bound-transformation", transformation,
                                     {transformation, leaf}, {returned}, graph_options);
  int parent_executions = 0;
  std::map<std::string, GraphProvider> providers;
  providers["provider:cell:bound-transformation-testimony"] =
      [](const JsonValue&, const ExecutionContext&) {
        return outcome_value(JsonValue("partial-child-value"));
      };
  providers["provider:cell:bound-transformation"] =
      [&parent_executions](const JsonValue& input, const ExecutionContext&) {
        parent_executions += 1;
        return outcome_value(object({{"enteringCarrier", input}, {"projected", true}}));
      };
  const JsonValue carrier = object(
      {{"observedFacts", JsonValue(JsonValue::Array{object({{"semanticIdentity", "interfaces.authority.json"}})})}});
  const JsonValue result = run_case(graph, providers, carrier);
  check(parent_executions == 1, "transformation re-entry: parent executes once");
  check(*member_ptr(result, "outcome") ==
            object({{"enteringCarrier", carrier}, {"projected", true}}),
        "transformation re-entry: outcome");
  check(string_array(testimony_ids(result, "cellTestimony", "cellId")) ==
            string_array({"cell:bound-transformation-testimony", "cell:bound-transformation"}),
        "transformation re-entry: testimony order");
}

void case_lexical_transformation_input() {
  const JsonValue transformation = make_cell(
      "cell:lexical-transformation",
      CellOptions{.altitude = "scenario", .kind = "scenario", .terminal = true, .slot = false});
  CellOptions preceding_options;
  preceding_options.parentCellId = "cell:lexical-transformation";
  preceding_options.hasParent = true;
  const JsonValue preceding = make_cell("cell:lexical-preceding-leaf", preceding_options);
  CellOptions final_options;
  final_options.parentCellId = "cell:lexical-transformation";
  final_options.hasParent = true;
  const JsonValue final_expression = make_cell("cell:lexical-final-expression", final_options);
  const JsonValue sequence =
      make_edge("edge:lexical-sequence", "sequence", preceding, final_expression);
  const JsonValue returned =
      make_edge("edge:lexical-return", "return", final_expression, transformation);
  GraphOptions graph_options;
  graph_options.decompositions.push_back(
      object({{"parentCellId", "cell:lexical-transformation"},
              {"entryCellIds", string_array({"cell:lexical-preceding-leaf"})},
              {"exitCellIds", string_array({"cell:lexical-final-expression"})},
              {"returnBindingAuthorityId", "binding:lexical-return"}}));
  const JsonValue graph = make_graph("decomposed-transformation-lexical-input", transformation,
                                     {transformation, preceding, final_expression},
                                     {sequence, returned}, graph_options);
  std::map<std::string, GraphProvider> providers;
  providers["provider:cell:lexical-preceding-leaf"] =
      [](const JsonValue&, const ExecutionContext&) { return outcome_value(JsonValue(false)); };
  providers["provider:cell:lexical-final-expression"] =
      [](const JsonValue& input, const ExecutionContext& context) {
        const JsonValue* decomposition =
            context.decompositionInput != nullptr ? context.decompositionInput : nullptr;
        return outcome_value(object(
            {{"enteringCarrier", decomposition != nullptr ? *decomposition : JsonValue()},
             {"precedingLeafOutcome", input}}));
      };
  const JsonValue result =
      run_case(graph, providers, object({{"scenarioId", "preserved"}}));
  check(*member_ptr(result, "outcome") ==
            object({{"enteringCarrier", object({{"scenarioId", "preserved"}})},
                    {"precedingLeafOutcome", false}}),
        "lexical transformation: outcome");
}

void case_bounded_recurrence() {
  const JsonValue loop =
      make_cell("cell:loop", CellOptions{.variants = {"CONTINUE", "STOP"}});
  const JsonValue done = make_cell("cell:done", CellOptions{.terminal = true});
  const JsonValue recur = make_edge("edge:recur", "recurrence", loop, loop,
                                    {{"selectsVariant", "CONTINUE"},
                                     {"groupId", "group:recur"},
                                     {"recurrenceAuthorityId", "recurrence:loop"}});
  const JsonValue stop = make_edge("edge:stop", "selection", loop, done,
                                   {{"selectsVariant", "STOP"}, {"groupId", "group:stop"}});
  GraphOptions graph_options;
  graph_options.edgeGroups.push_back(object({{"groupId", "group:recur"},
                                             {"kind", "recurrence"},
                                             {"edgeIds", string_array({"edge:recur"})},
                                             {"policy", "bounded"}}));
  graph_options.edgeGroups.push_back(object({{"groupId", "group:stop"},
                                             {"kind", "selection"},
                                             {"edgeIds", string_array({"edge:stop"})},
                                             {"policy", "exactly-one"},
                                             {"exhaustive", true},
                                             {"exclusive", true}}));
  graph_options.recurrenceAuthorities.push_back(
      object({{"recurrenceAuthorityId", "recurrence:loop"},
              {"continuationVariant", "CONTINUE"},
              {"stopVariant", "STOP"},
              {"maximumIterations", 3},
              {"cancellationPolicy", "immediate"},
              {"authorityDigest", kD}}));
  const JsonValue graph = make_graph("recurrence", loop, {loop, done}, {recur, stop}, graph_options);

  std::map<std::string, GraphProvider> providers;
  providers["provider:cell:loop"] = [](const JsonValue& input, const ExecutionContext&) {
    const int count = static_cast<int>(member_ptr(input, "count")->as_number()) + 1;
    return outcome_variant(object({{"count", count}}), count - 1 < 2 ? "CONTINUE" : "STOP");
  };
  providers["provider:cell:done"] = [](const JsonValue& input, const ExecutionContext&) {
    return outcome_value(input);
  };
  const JsonValue result = run_case(graph, providers, object({{"count", 0}}));
  check(member_ptr(*member_ptr(result, "outcome"), "count") != nullptr &&
            member_ptr(*member_ptr(result, "outcome"), "count")->as_number() == 3,
        "bounded recurrence: outcome count");
  int recurrences = 0;
  for (const JsonValue& edge : member_ptr(result, "edgeTestimony")->as_array()) {
    if (text_of(edge, "edgeId") == "edge:recur") recurrences += 1;
  }
  check(recurrences == 2, "bounded recurrence: two recurrence edges");

  std::map<std::string, GraphProvider> diverging = providers;
  diverging["provider:cell:loop"] = [](const JsonValue& input, const ExecutionContext&) {
    const int count = static_cast<int>(member_ptr(input, "count")->as_number()) + 1;
    return outcome_variant(object({{"count", count}}), "CONTINUE");
  };
  check(throws_with([&]() { run_case(graph, diverging, object({{"count", 0}})); },
                    "RECURRENCE_BOUND_EXCEEDED"),
        "bounded recurrence: bound exceeded");
}

void case_budgeted_recurrence() {
  const JsonValue loop =
      make_cell("cell:budgeted-loop", CellOptions{.variants = {"RETRY", "REGENERATE", "STOP"}});
  const JsonValue done = make_cell("cell:budgeted-done", CellOptions{.terminal = true});
  const JsonValue retry = make_edge("edge:budgeted-retry", "recurrence", loop, loop,
                                    {{"selectsVariant", "RETRY"},
                                     {"groupId", "group:budgeted"},
                                     {"recurrenceAuthorityId", "recurrence:budgeted"}});
  const JsonValue regenerate = make_edge("edge:budgeted-regenerate", "recurrence", loop, loop,
                                         {{"selectsVariant", "REGENERATE"},
                                          {"groupId", "group:budgeted"},
                                          {"recurrenceAuthorityId", "recurrence:budgeted"}});
  const JsonValue stop = make_edge("edge:budgeted-stop", "selection", loop, done,
                                   {{"selectsVariant", "STOP"},
                                    {"groupId", "group:budgeted-stop"}});
  GraphOptions graph_options;
  graph_options.edgeGroups.push_back(
      object({{"groupId", "group:budgeted"},
              {"kind", "recurrence"},
              {"edgeIds", string_array({"edge:budgeted-retry", "edge:budgeted-regenerate"})},
              {"policy", "bounded"}}));
  graph_options.edgeGroups.push_back(
      object({{"groupId", "group:budgeted-stop"},
              {"kind", "selection"},
              {"edgeIds", string_array({"edge:budgeted-stop"})},
              {"policy", "exactly-one"},
              {"exhaustive", true},
              {"exclusive", true}}));
  graph_options.recurrenceAuthorities.push_back(
      object({{"recurrenceAuthorityId", "recurrence:budgeted"},
              {"continuationVariant", "RETRY"},
              {"continuationVariants", string_array({"RETRY", "REGENERATE"})},
              {"stopVariant", "STOP"},
              {"maximumIterations", 10},
              {"budgetContractId", "request.v1"},
              {"budgetValuePath", "/attemptBudget"},
              {"cancellationPolicy", "immediate"},
              {"authorityDigest", kD}}));
  const JsonValue graph = make_graph("budgeted-recurrence", loop, {loop, done},
                                     {retry, regenerate, stop}, graph_options);
  int counter = 0;
  std::map<std::string, GraphProvider> providers;
  providers["provider:cell:budgeted-loop"] =
      [&counter](const JsonValue& input, const ExecutionContext&) {
        const std::string variant = (counter++ % 2) != 0 ? "REGENERATE" : "RETRY";
        return outcome_variant(input, variant);
      };
  providers["provider:cell:budgeted-done"] = [](const JsonValue& input, const ExecutionContext&) {
    return outcome_value(input);
  };
  check(throws_with(
            [&]() {
              run_case(graph, providers, object({{"attemptBudget", 2}, {"count", 0}}));
            },
            "RECURRENCE_BOUND_EXCEEDED"),
        "budgeted recurrence: declared budget bounds continuation variants");
}

void case_route_cancelled_recurrence() {
  const JsonValue loop =
      make_cell("cell:cancel-loop", CellOptions{.variants = {"CONTINUE", "STOP"}});
  const JsonValue done = make_cell("cell:cancel-done", CellOptions{.terminal = true});
  const JsonValue cancelled_cell = make_cell("cell:cancelled", CellOptions{.terminal = true});
  const JsonValue recur = make_edge("edge:cancel-recur", "recurrence", loop, loop,
                                    {{"selectsVariant", "CONTINUE"},
                                     {"groupId", "group:cancel-recur"},
                                     {"recurrenceAuthorityId", "recurrence:cancel"}});
  const JsonValue stop = make_edge("edge:cancel-stop", "selection", loop, done,
                                   {{"selectsVariant", "STOP"},
                                    {"groupId", "group:cancel-stop"}});
  const JsonValue cancel = make_edge("edge:cancel-route", "cancellation", loop, cancelled_cell,
                                     {{"groupId", "group:cancel-route"}});
  GraphOptions graph_options;
  graph_options.edgeGroups.push_back(object({{"groupId", "group:cancel-recur"},
                                             {"kind", "recurrence"},
                                             {"edgeIds", string_array({"edge:cancel-recur"})},
                                             {"policy", "bounded"}}));
  graph_options.edgeGroups.push_back(object({{"groupId", "group:cancel-stop"},
                                             {"kind", "selection"},
                                             {"edgeIds", string_array({"edge:cancel-stop"})},
                                             {"policy", "exactly-one"},
                                             {"exhaustive", true},
                                             {"exclusive", true}}));
  graph_options.edgeGroups.push_back(object({{"groupId", "group:cancel-route"},
                                             {"kind", "cancellation"},
                                             {"edgeIds", string_array({"edge:cancel-route"})},
                                             {"policy", "first-match"}}));
  graph_options.recurrenceAuthorities.push_back(
      object({{"recurrenceAuthorityId", "recurrence:cancel"},
              {"continuationVariant", "CONTINUE"},
              {"stopVariant", "STOP"},
              {"maximumIterations", 3},
              {"cancellationPolicy", "route-cancelled"},
              {"authorityDigest", kD}}));
  const JsonValue graph = make_graph("route-cancelled", loop, {loop, done, cancelled_cell},
                                     {recur, stop, cancel}, graph_options);
  std::map<std::string, GraphProvider> providers;
  providers["provider:cell:cancel-loop"] = [](const JsonValue& input, const ExecutionContext&) {
    return outcome_variant(input, "CONTINUE");
  };
  providers["provider:cell:cancel-done"] = [](const JsonValue& input, const ExecutionContext&) {
    return outcome_value(input);
  };
  providers["provider:cell:cancelled"] = [](const JsonValue& input, const ExecutionContext&) {
    JsonValue value = input;
    value.as_object().set("routedCancellation", true);
    return outcome_value(value);
  };
  int checks = 0;
  SchedulerOptions options;
  options.cancelled = [&checks]() { return ++checks > 1; };
  const JsonValue result = run_case_with(graph, providers, object({}), options);
  check(text_of(result, "disposition") == "completed", "route-cancelled: disposition");
  check(*member_ptr(result, "outcome") == object({{"routedCancellation", true}}),
        "route-cancelled: outcome");
  bool routed = false;
  for (const JsonValue& edge : member_ptr(result, "edgeTestimony")->as_array()) {
    if (text_of(edge, "edgeId") == "edge:cancel-route") routed = true;
  }
  check(routed, "route-cancelled: declared cancellation edge traversed");
}

void case_exceptional_routes() {
  for (const auto& [kind, disposition] :
       std::vector<std::pair<std::string, std::string>>{{"failure", "failed"},
                                                        {"cancellation", "cancelled"}}) {
    const std::string root_id = "cell:" + kind;
    const std::string terminal_id = "cell:" + kind + ":terminal";
    CellOptions root_options;
    root_options.variants = {kind == "failure" ? "FAILURE" : "CANCELLED"};
    const JsonValue root = make_cell(root_id, root_options);
    const JsonValue terminal = make_cell(terminal_id, CellOptions{.terminal = true});
    const JsonValue route =
        make_edge("edge:" + kind, kind, root, terminal, {{"groupId", "group:" + kind}});
    GraphOptions graph_options;
    graph_options.edgeGroups.push_back(object({{"groupId", "group:" + kind},
                                               {"kind", kind},
                                               {"edgeIds", string_array({"edge:" + kind})},
                                               {"policy", "first-match"}}));
    const JsonValue graph = make_graph(kind, root, {root, terminal}, {route}, graph_options);
    std::map<std::string, GraphProvider> providers;
    providers["provider:" + root_id] = [kind, disposition](const JsonValue&,
                                                           const ExecutionContext&) {
      return outcome_disposition(object({{"routed", kind}}),
                                 kind == "failure" ? "FAILURE" : "CANCELLED", disposition);
    };
    providers["provider:" + terminal_id] = [](const JsonValue& input, const ExecutionContext&) {
      return outcome_value(input);
    };
    const JsonValue result = run_case(graph, providers, object({}));
    check(string_array(testimony_ids(result, "edgeTestimony", "edgeId")) ==
              string_array({"edge:" + kind}),
          kind + ": declared exceptional route traversed");
  }
}

void case_outcome_classification() {
  const JsonValue mechanic =
      make_cell("cell:classified-mechanic",
                CellOptions{.variants = {"SUCCESS", "FAILURE"},
                            .variantClassifications = {{"FAILURE", "failure"}}});
  const JsonValue provider =
      make_cell("cell:classified-provider",
                CellOptions{.altitude = "provider",
                            .kind = "provider",
                            .variants = {"SUCCESS", "FAILURE"}});
  const JsonValue physical =
      make_cell("cell:classified-physical",
                CellOptions{.altitude = "physical",
                            .kind = "physical",
                            .variants = {"SUCCESS"},
                            .terminal = true,
                            .variantClassifications = {{"SUCCESS", "success"}}});
  const JsonValue first_edge =
      make_edge("edge:classified:mechanic-provider", "sequence", mechanic, provider);
  const JsonValue second_edge =
      make_edge("edge:classified:provider-physical", "sequence", provider, physical);
  const JsonValue graph = make_graph("classified-outcome", mechanic,
                                     {mechanic, provider, physical}, {first_edge, second_edge});
  std::map<std::string, GraphProvider> providers;
  providers["provider:cell:classified-mechanic"] =
      [](const JsonValue& input, const ExecutionContext&) {
        return outcome_variant(input, "FAILURE");
      };
  providers["provider:cell:classified-provider"] =
      [](const JsonValue& input, const ExecutionContext&) {
        return outcome_variant(input, "FAILURE");
      };
  providers["provider:cell:classified-physical"] =
      [](const JsonValue& input, const ExecutionContext&) { return outcome_value(input); };
  const JsonValue result = run_case(graph, providers, object({{"request", true}}));
  check(text_of(result, "disposition") == "completed",
        "outcome classification: declared failure does not alter disposition");
  const JsonValue* testimony = member_ptr(result, "cellTestimony");
  check(testimony != nullptr && testimony->is_array() && testimony->as_array().size() == 3,
        "outcome classification: three testimony entries");
  if (testimony == nullptr || !testimony->is_array() || testimony->as_array().size() != 3) {
    return;
  }
  const JsonValue::Array& cells = testimony->as_array();
  check(text_of(cells[0], "cellAltitude") == "mechanic" &&
            text_of(cells[0], "outcomeVariant") == "FAILURE" &&
            text_of(cells[0], "disposition") == "completed" &&
            text_of(cells[0], "outcomeClassification") == "failure",
        "outcome classification: declared failing variant testifies completed as failure");
  check(text_of(cells[1], "cellAltitude") == "provider" &&
            text_of(cells[1], "outcomeVariant") == "FAILURE" &&
            member_ptr(cells[1], "outcomeClassification") == nullptr,
        "outcome classification: undeclared variant carries none");
  check(text_of(cells[2], "cellAltitude") == "physical" &&
            text_of(cells[2], "outcomeVariant") == "SUCCESS" &&
            text_of(cells[2], "outcomeClassification") == "success",
        "outcome classification: declared success attaches at physical altitude");
}

void case_observational_effect_descent() {
  const JsonValue provider_outcome_value = object(
      {{"stage", "provider"},
       {"reachedStage", "response-complete"},
       {"exchangeCount", 1},
       {"transportDisposition", "completed"},
       {"redactionVerified", true},
       {"httpStatus", 429},
       {"credential", "super-secret-credential"}});
  int provider_calls = 0;
  int physical_calls = 0;

  const JsonValue mechanic = make_cell("cell:effect-mechanic");
  CellOptions provider_options;
  provider_options.altitude = "provider";
  provider_options.kind = "provider";
  provider_options.parentCellId = "cell:effect-mechanic";
  provider_options.hasParent = true;
  const JsonValue provider = make_cell("cell:effect-provider", provider_options);
  CellOptions physical_options;
  physical_options.altitude = "physical";
  physical_options.kind = "physical";
  physical_options.parentCellId = "cell:effect-provider";
  physical_options.hasParent = true;
  physical_options.primitiveProfileId = "sda-governed-http-exchange-port.v1";
  physical_options.observational = true;
  const JsonValue physical = make_cell("cell:effect-physical", physical_options);

  const JsonValue descent = make_edge("edge:descent", "sequence", provider, physical);
  const JsonValue descent_return = make_edge("edge:descent-return", "return", physical, mechanic);
  GraphOptions graph_options;
  graph_options.decompositions.push_back(object(
      {{"parentCellId", "cell:effect-mechanic"},
       {"entryCellIds", string_array({"cell:effect-provider"})},
       {"exitCellIds", string_array({"cell:effect-physical"})},
       {"returnBindingAuthorityId", "binding:return:cell:effect-mechanic"}}));
  const JsonValue graph = make_graph("observational-effect-descent", mechanic,
                                     {mechanic, provider, physical}, {descent, descent_return},
                                     graph_options);

  std::map<std::string, GraphProvider> providers;
  providers["provider:cell:effect-provider"] =
      [&provider_calls, provider_outcome_value](const JsonValue&, const ExecutionContext&) {
        provider_calls += 1;
        return outcome_variant(provider_outcome_value, "SUCCESS");
      };
  providers["provider:cell:effect-physical"] =
      [&physical_calls](const JsonValue&, const ExecutionContext&) {
        physical_calls += 1;
        return outcome_value(object({{"stage", "physical"}}));
      };

  const JsonValue result = run_case(graph, providers, object({{"request", 1}}));
  check(provider_calls == 1, "observational descent: provider invoked exactly once");
  check(physical_calls == 0, "observational descent: physical provider not invoked");
  check(*member_ptr(result, "outcome") == provider_outcome_value,
        "observational descent: operation outcome is the provider outcome");
  check(text_of(result, "outcomeVariant") == "SUCCESS",
        "observational descent: operation variant is the provider variant");
  check(string_array(testimony_ids(result, "cellTestimony", "cellId")) ==
            string_array({"cell:effect-provider", "cell:effect-physical", "cell:effect-mechanic"}),
        "observational descent: provider, physical, operation testimony order");

  const JsonValue expected_evidence = object({{"reachedStage", "response-complete"},
                                              {"exchangeCount", 1},
                                              {"transportDisposition", "completed"},
                                              {"redactionVerified", true},
                                              {"httpStatus", 429}});
  const JsonValue* testimony = member_ptr(result, "cellTestimony");
  const JsonValue* provider_entry = nullptr;
  const JsonValue* physical_entry = nullptr;
  if (testimony != nullptr && testimony->is_array()) {
    for (const JsonValue& entry : testimony->as_array()) {
      if (text_of(entry, "cellId") == "cell:effect-provider") provider_entry = &entry;
      if (text_of(entry, "cellId") == "cell:effect-physical") physical_entry = &entry;
    }
  }
  const JsonValue* provider_evidence =
      provider_entry != nullptr ? member_ptr(*provider_entry, "providerEvidence") : nullptr;
  const JsonValue* physical_evidence =
      physical_entry != nullptr ? member_ptr(*physical_entry, "providerEvidence") : nullptr;
  check(provider_evidence != nullptr && *provider_evidence == expected_evidence,
        "observational descent: provider testimony carries bounded evidence");
  check(physical_evidence != nullptr && *physical_evidence == expected_evidence,
        "observational descent: physical testimony carries bounded evidence");
}

void case_executable_physical_descent() {
  const JsonValue provider_outcome_value = object({{"stage", "provider"}});
  int provider_calls = 0;
  int physical_calls = 0;
  JsonValue physical_input;

  const JsonValue mechanic = make_cell("cell:executable-mechanic");
  CellOptions provider_options;
  provider_options.altitude = "provider";
  provider_options.kind = "provider";
  provider_options.parentCellId = "cell:executable-mechanic";
  provider_options.hasParent = true;
  const JsonValue provider = make_cell("cell:executable-provider", provider_options);
  CellOptions physical_options;
  physical_options.altitude = "physical";
  physical_options.kind = "physical";
  physical_options.parentCellId = "cell:executable-provider";
  physical_options.hasParent = true;
  physical_options.primitiveProfileId = "sda-declared-primitive-profile.v1";
  const JsonValue physical = make_cell("cell:executable-physical", physical_options);

  const JsonValue descent = make_edge("edge:executable-descent", "sequence", provider, physical);
  const JsonValue descent_return =
      make_edge("edge:executable-descent-return", "return", physical, mechanic);
  GraphOptions graph_options;
  graph_options.decompositions.push_back(object(
      {{"parentCellId", "cell:executable-mechanic"},
       {"entryCellIds", string_array({"cell:executable-provider"})},
       {"exitCellIds", string_array({"cell:executable-physical"})},
       {"returnBindingAuthorityId", "binding:return:cell:executable-mechanic"}}));
  const JsonValue graph = make_graph("executable-physical-descent", mechanic,
                                     {mechanic, provider, physical}, {descent, descent_return},
                                     graph_options);

  std::map<std::string, GraphProvider> providers;
  providers["provider:cell:executable-provider"] =
      [&provider_calls, provider_outcome_value](const JsonValue&, const ExecutionContext&) {
        provider_calls += 1;
        return outcome_variant(provider_outcome_value, "SUCCESS");
      };
  providers["provider:cell:executable-physical"] =
      [&physical_calls, &physical_input](const JsonValue& input, const ExecutionContext&) {
        physical_calls += 1;
        physical_input = input;
        return outcome_value(object({{"stage", "physical"}}));
      };

  const JsonValue root_input = object({{"request", 2}});
  const JsonValue result = run_case(graph, providers, root_input);
  check(provider_calls == 1, "executable descent: provider invoked exactly once");
  check(physical_calls == 1, "executable descent: physical provider invoked");
  check(physical_input == root_input,
        "executable descent: physical runs with the port's declared input");
  check(*member_ptr(result, "outcome") == provider_outcome_value,
        "executable descent: operation outcome is the provider outcome");
}

void case_nested_scenario_root_scope(const std::filesystem::path& root) {
  const JsonValue document = read_json_file(
      root / "conformance/execution-graph/fixtures/graph-compilation-root-scope.sources.json");
  const JsonValue* sources = member_ptr(document, "sources");
  if (sources == nullptr) throw std::runtime_error("fixture is missing 'sources'");
  const ExecutionGraphCompilation compilation =
      SemanticExecutionGraphCompiler().compile(*sources);
  const JsonValue& graph = compilation.graph;
  const JsonValue* cells = member_ptr(graph, "cells");
  const JsonValue* edges = member_ptr(graph, "edges");
  const JsonValue* expected_digest = member_ptr(document, "expectedGraphDigest");
  check(expected_digest != nullptr && expected_digest->is_string() &&
            canonical_graph_digest(graph) == expected_digest->as_string(),
        "nested scenario root: canonical graph digest");
  const JsonValue* expected_cells = member_ptr(document, "expectedCellCount");
  const JsonValue* expected_edges = member_ptr(document, "expectedEdgeCount");
  check(cells != nullptr && cells->is_array() && expected_cells != nullptr &&
            expected_cells->is_number() &&
            cells->as_array().size() == static_cast<std::size_t>(expected_cells->as_number()),
        "nested scenario root: cell count");
  check(edges != nullptr && edges->is_array() && expected_edges != nullptr &&
            expected_edges->is_number() &&
            edges->as_array().size() == static_cast<std::size_t>(expected_edges->as_number()),
        "nested scenario root: edge count");

  JsonValue::Array rule;
  std::map<std::string, bool> seen;
  const JsonValue* slots = member_ptr(graph, "requiredProviderSlots");
  if (slots != nullptr && slots->is_array()) {
    for (const JsonValue& slot : slots->as_array()) {
      const std::string mechanic_id = text_of(slot, "mechanicId");
      if (seen[mechanic_id]) continue;
      seen[mechanic_id] = true;
      rule.push_back(object({{"mechanicId", JsonValue(mechanic_id)},
                             {"providerProfileId", JsonValue("provider:root-scope")},
                             {"providerProfileDigest",
                              JsonValue("sha256:" + std::string(64, '0'))},
                             {"implementationRef", JsonValue("fixture-provider")}}));
    }
  }

  const JsonValue* execution = member_ptr(document, "execution");
  if (execution == nullptr) throw std::runtime_error("fixture is missing 'execution'");
  const JsonValue* execution_input = member_ptr(*execution, "input");
  const JsonValue* expected_outcome = member_ptr(*execution, "expectedOutcome");
  if (execution_input == nullptr || expected_outcome == nullptr) {
    throw std::runtime_error("fixture execution shape is invalid");
  }

  JsonObject configuration;
  configuration.set("targetId", JsonValue("cpp"));
  if (const JsonValue* root_execution_id = member_ptr(*execution, "rootExecutionId")) {
    configuration.set("rootExecutionId", *root_execution_id);
  }
  configuration.set("overlayBindings", JsonValue(std::move(rule)));

  ExecutionProviderContext context;
  context.providers["provider:root-scope"] = create_mechanic_provider();
  const JsonValue result = execute_semantic_execution_graph(
      JsonValue(std::move(configuration)),
      object({{"canonicalGraph", graph}, {"input", *execution_input}}), context);

  check(text_of(result, "disposition") == "completed",
        "nested scenario root: disposition");
  const JsonValue* outcome = member_ptr(result, "outcome");
  check(outcome != nullptr && *outcome == *expected_outcome, "nested scenario root: outcome");
  check(text_of(result, "observedPathDigest") ==
            text_of(*execution, "expectedObservedPathDigest"),
        "nested scenario root: observed path digest");
}

void case_native_contract_admission() {
  CellOptions admit_options;
  admit_options.authorityId = "operation:sda-schema-contract-admission.v1";
  admit_options.inputContract = "input.v1";
  admit_options.outcomeContract = "semantic-value.v1";
  admit_options.terminal = true;
  admit_options.hasConfiguration = true;
  admit_options.configuration = object(
      {{"kind", "invoke-port"},
       {"portId", "admit"},
       {"binding",
        object({{"platformCapabilityId", "sda-schema-contract-admission.v1"},
                {"configuration",
                 object({{"expression", object({{"op", "literal"},
                                               {"value", object({{"admitted", true}})}})}})}})}});
  const JsonValue admit = make_cell("cell:admit", admit_options);
  JsonValue source = make_graph("native-admission", admit, {admit}, {});
  source.as_object().set(
      "requiredProviderSlots",
      JsonValue(JsonValue::Array{object({{"slotId", "slot:cell:admit"},
                                         {"cellId", "cell:admit"},
                                         {"mechanicId", "sda-schema-contract-admission.v1"},
                                         {"profileConstraints", string_array({"profile-bound"})}})}));

  JsonValue schema = object({{"type", "object"},
                             {"required", string_array({"value"})},
                             {"additionalProperties", false},
                             {"properties",
                              object({{"value", object({{"type", "string"}, {"minLength", 1}})}})}});
  JsonObject contracts;
  contracts.set("input.v1", object({{"schema", schema}}));
  JsonObject plan;
  plan.set("executionEmbodimentPlanType", JsonValue("consumer-execution-embodiment-plan.v3"));
  plan.set("target", JsonValue("cpp"));
  plan.set("canonicalGraph", source);
  plan.set("canonicalGraphDigest", JsonValue(canonical_graph_digest(source)));
  plan.set("contractCatalog", JsonValue(object({{"contracts", JsonValue(std::move(contracts))}})));

  JsonObject configuration;
  configuration.set("targetId", JsonValue("cpp"));
  configuration.set("overlayBindings", JsonValue(JsonValue::Array{}));

  ExecutionProviderContext context;
  const JsonValue accepted = execute_semantic_execution_graph(
      JsonValue(configuration),
      object({{"plan", JsonValue(plan)}, {"input", object({{"value", "ok"}})}}), context);
  check(text_of(accepted, "disposition") == "completed",
        "native contract admission: accepted disposition");
  check(*member_ptr(accepted, "outcome") == object({{"admitted", true}}),
        "native contract admission: accepted outcome");

  const JsonValue rejected = execute_semantic_execution_graph(
      JsonValue(configuration),
      object({{"plan", JsonValue(plan)}, {"input", object({{"value", 7}})}}), context);
  check(text_of(rejected, "disposition") == "rejected",
        "native contract admission: rejected disposition");
  check(text_of(rejected, "outcomeVariant") == "INPUT_REJECTED",
        "native contract admission: rejected variant");
}

// Every vector of conformance/suites/value-graph-cell-outcome.v1.json: what a cell
// answers with its evaluated expression. Absence is one value, a declared refuse
// fails the port's cell, and a mechanic cell answers its input. C++'s bridge binds
// the evaluator, not the mechanic provider, so this replays the whole suite against
// create_mechanic_provider(), one provider per vector as the driver binds it.
void case_value_graph_cell_outcome(const std::filesystem::path& root) {
  const JsonValue suite =
      read_json_file(root / "conformance/suites/value-graph-cell-outcome.v1.json");
  const JsonValue* vectors = member_ptr(suite, "vectors");
  check(vectors != nullptr && vectors->is_array(), "cell outcome: suite vectors");
  if (vectors == nullptr || !vectors->is_array()) return;
  for (const JsonValue& vector : vectors->as_array()) {
    const std::string vector_id = text_of(vector, "vectorId");
    const JsonValue* steps = member_ptr(vector, "steps");
    if (steps == nullptr || !steps->is_array()) {
      check(false, "cell outcome: " + vector_id + " has steps");
      continue;
    }
    // One provider per vector: a collection's occurrences are counted per cell across its steps.
    const GraphProvider provider = create_mechanic_provider();
    for (const JsonValue& step : steps->as_array()) {
      const JsonValue* step_input = member_ptr(step, "input");
      const JsonValue* expected = member_ptr(step, "expected");
      const JsonValue* input = step_input != nullptr ? member_ptr(*step_input, "input") : nullptr;
      const JsonValue* declared = step_input != nullptr ? member_ptr(*step_input, "context") : nullptr;
      check(input != nullptr && declared != nullptr && expected != nullptr,
            "cell outcome: " + vector_id + " step shape");
      if (input == nullptr || declared == nullptr || expected == nullptr) continue;
      ExecutionContext context;
      context.graphId = text_of(*declared, "graphId");
      context.cellId = text_of(*declared, "cellId");
      context.cellExecutionId = text_of(*declared, "cellExecutionId");
      context.rootExecutionId = text_of(*declared, "rootExecutionId");
      context.providerProfileId = text_of(*declared, "providerProfileId");
      context.authorityId = text_of(*declared, "authorityId");
      context.configuration = member_ptr(*declared, "configuration");
      context.decompositionInput = member_ptr(*declared, "decompositionInput");
      context.rootInput = member_ptr(*declared, "rootInput");
      if (const JsonValue* refusal = member_ptr(*expected, "refusal")) {
        bool refused = false;
        std::string message;
        try {
          provider(*input, context);
        } catch (const std::exception& error) {
          refused = true;
          message = error.what();
        } catch (...) {
          refused = true;
          message = "(not a std::exception)";
        }
        check(refused && refusal->is_string() && message == refusal->as_string(),
              "cell outcome: " + vector_id + ": refusal '" + message + "'");
      } else {
        const JsonValue* value = member_ptr(*expected, "value");
        const JsonValue* wanted = value != nullptr ? member_ptr(*value, "outcomeValue") : nullptr;
        check(wanted != nullptr, "cell outcome: " + vector_id + " expected value");
        if (wanted == nullptr) continue;
        try {
          const ProviderOutcome answered = provider(*input, context);
          check(answered.outcomeValue == *wanted,
                "cell outcome: " + vector_id + ": outcome value " +
                    sda::graph::stringify_ordered_json(answered.outcomeValue));
          if (const JsonValue* variant = member_ptr(*value, "outcomeVariant")) {
            check(variant->is_string() && answered.outcomeVariant == variant->as_string(),
                  "cell outcome: " + vector_id + ": outcome variant " +
                      answered.outcomeVariant.value_or("(none)"));
          }
        } catch (const std::exception& error) {
          check(false, "cell outcome: " + vector_id + ": answered, did not throw " + error.what());
        }
      }
    }
  }
}

// A consumer host runs a compiled plan whose first port checks its input: an
// admitted input runs every step to the value the steps compute, and a declared
// refuse that a port's evaluation reaches fails the run with its code
// (conformance/suites/consumer-graph-execution.v1.json). C++'s bridge binds no
// consumer host, so this replays every step of the suite through execute_graph_plan.
void case_consumer_graph_execution(const std::filesystem::path& root) {
  const JsonValue suite =
      read_json_file(root / "conformance/suites/consumer-graph-execution.v1.json");
  const JsonValue* vectors = member_ptr(suite, "vectors");
  const JsonValue* documents = member_ptr(suite, "documents");
  check(vectors != nullptr && vectors->is_array() && documents != nullptr && documents->is_object(),
        "consumer graph execution: suite vectors and documents");
  if (vectors == nullptr || !vectors->is_array() || documents == nullptr || !documents->is_object()) return;
  // Each declared document is a plan fixture file; a step names its plan as {"$document": name, "path": "plan"}.
  std::map<std::string, JsonValue> fixtures;
  const auto plan_of = [&](const JsonValue* reference) -> const JsonValue* {
    const std::string name = reference != nullptr ? text_of(*reference, "$document") : std::string();
    const JsonValue* declared = name.empty() ? nullptr : member_ptr(*documents, name);
    if (declared == nullptr || text_of(*reference, "path") != "plan") return nullptr;
    auto found = fixtures.find(name);
    if (found == fixtures.end()) {
      found = fixtures.emplace(name, read_json_file(root / text_of(*declared, "file"))).first;
    }
    return member_ptr(found->second, "plan");
  };
  // A dotted observe path of the result, as the driver projects it.
  const auto observed = [](const JsonValue& result, const std::string& path) {
    const JsonValue* value = &result;
    std::size_t start = 0;
    while (value != nullptr) {
      const std::size_t dot = path.find('.', start);
      const std::string member =
          path.substr(start, dot == std::string::npos ? std::string::npos : dot - start);
      value = value->is_object() ? member_ptr(*value, member) : nullptr;
      if (dot == std::string::npos) break;
      start = dot + 1;
    }
    return value != nullptr ? *value : JsonValue();
  };
  std::size_t declared_steps = 0;
  std::size_t replayed = 0;
  for (const JsonValue& vector : vectors->as_array()) {
    const std::string vector_id = text_of(vector, "vectorId");
    const JsonValue* vector_observe = member_ptr(vector, "observe");
    const JsonValue* steps = member_ptr(vector, "steps");
    check(steps != nullptr && steps->is_array(), "consumer graph execution: " + vector_id + " has steps");
    if (steps == nullptr || !steps->is_array()) continue;
    for (const JsonValue& step : steps->as_array()) {
      ++declared_steps;
      const JsonValue* step_observe = member_ptr(step, "observe");
      const JsonValue* paths = step_observe != nullptr ? step_observe : vector_observe;
      const JsonValue* step_input = member_ptr(step, "input");
      const JsonValue* input = step_input != nullptr ? member_ptr(*step_input, "input") : nullptr;
      const JsonValue* application = step_input != nullptr ? member_ptr(*step_input, "application") : nullptr;
      const JsonValue* plan = application != nullptr ? plan_of(member_ptr(*application, "plan")) : nullptr;
      const JsonValue* step_options = step_input != nullptr ? member_ptr(*step_input, "options") : nullptr;
      const JsonValue* expected = member_ptr(step, "expected");
      const JsonValue* wanted = expected != nullptr ? member_ptr(*expected, "value") : nullptr;
      check(paths != nullptr && paths->is_array() && input != nullptr && plan != nullptr &&
                step_options != nullptr && wanted != nullptr,
            "consumer graph execution: " + vector_id + " step shape");
      if (paths == nullptr || !paths->is_array() || input == nullptr || plan == nullptr ||
          step_options == nullptr || wanted == nullptr) {
        continue;
      }
      GraphConsumerOptions options;
      options.rootExecutionId = text_of(*step_options, "rootExecutionId");
      JsonValue result;
      try {
        result = execute_graph_plan(object({{"plan", *plan}}), *input, options);
      } catch (const std::exception& error) {
        check(false, "consumer graph execution: " + vector_id + ": threw " + error.what());
        continue;
      }
      for (const JsonValue& path : paths->as_array()) {
        const JsonValue* declared = member_ptr(*wanted, path.as_string());
        const JsonValue answered = observed(result, path.as_string());
        check(declared != nullptr && answered == *declared,
              "consumer graph execution: " + vector_id + ": " + path.as_string() + " observed " +
                  sda::graph::stringify_ordered_json(answered));
      }
      ++replayed;
    }
  }
  check(declared_steps > 0 && replayed == declared_steps,
        "consumer graph execution: every step replayed (" + std::to_string(replayed) + " of " +
            std::to_string(declared_steps) + ")");
}

}  // namespace

int main(int argc, char* argv[]) {
  try {
    std::filesystem::path root;
    if (argc >= 2) {
      root = argv[1];
    } else {
      root = std::filesystem::path(__FILE__).parent_path().parent_path().parent_path();
    }

    std::cout << "shared fixtures\n";
    run_shared_fixture(root, "conformance/execution-graph/fixtures/cross-target-selection.plan.v3.json",
                       cross_target_providers());
    run_shared_fixture(root, "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json",
                       for_each_providers());
    run_shared_fixture(root,
                       "conformance/execution-graph/fixtures/decomposed-recurrence-rejoin.plan.v3.json",
                       decomposed_rejoin_providers());

    std::cout << "behavioral cases\n";
    case_selection();
    case_boolean_junction();
    case_broadcast_all_required_join();
    case_first_admitted_join();
    case_nested_decomposition();
    case_nested_scenario_root_scope(root);
    case_transformation_reentry();
    case_lexical_transformation_input();
    case_bounded_recurrence();
    case_budgeted_recurrence();
    case_route_cancelled_recurrence();
    case_exceptional_routes();
    case_outcome_classification();
    case_observational_effect_descent();
    case_executable_physical_descent();
    case_native_contract_admission();
    case_value_graph_cell_outcome(root);
    case_consumer_graph_execution(root);

    std::cout << "CPP EXECUTION GRAPH: tests " << g_checks << ", pass " << (g_checks - g_failures)
              << ", fail " << g_failures << "\n";
    return g_failures == 0 ? 0 : 1;
  } catch (const std::exception& error) {
    std::cerr << "CPP EXECUTION GRAPH: fatal: " << error.what() << "\n";
    return 1;
  }
}
