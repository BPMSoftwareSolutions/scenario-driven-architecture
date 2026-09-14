#include <cstddef>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#include "graph/consumer_host.hpp"
#include "graph/execution_graph_scheduler.hpp"
#include "graph/ordered_json.hpp"

namespace {

using sda::graph::canonical_graph_digest;
using sda::graph::execute_graph_plan;
using sda::graph::GraphConsumerOptions;
using sda::graph::JsonObject;
using sda::graph::JsonValue;
using sda::graph::parse_ordered_json;
using sda::graph::PlatformEffectPort;
using sda::graph::stringify_ordered_json;

int g_checks = 0;
int g_failures = 0;

void check(bool condition, const std::string& message) {
  g_checks += 1;
  if (!condition) {
    g_failures += 1;
    std::cout << "FAIL: " << message << "\n";
  }
}

const JsonValue* member(const JsonValue& value, std::string_view key) {
  if (!value.is_object()) return nullptr;
  return value.as_object().find(key);
}

JsonValue* mutable_member(JsonValue& value, std::string_view key) {
  if (!value.is_object()) return nullptr;
  for (auto& entry : value.as_object().entries()) {
    if (entry.first == key) return &entry.second;
  }
  return nullptr;
}

std::string text_of(const JsonValue& value, std::string_view key,
                    const std::string& fallback = std::string()) {
  const JsonValue* found = member(value, key);
  return (found != nullptr && found->is_string()) ? found->as_string() : fallback;
}

JsonValue object(std::initializer_list<std::pair<std::string, JsonValue>> entries) {
  JsonObject result;
  for (const auto& [key, value] : entries) result.set(key, value);
  return JsonValue(std::move(result));
}

JsonValue read_json_file(const std::filesystem::path& path) {
  std::ifstream stream(path, std::ios::binary);
  if (!stream) throw std::runtime_error("cannot read fixture: " + path.string());
  std::ostringstream buffer;
  buffer << stream.rdbuf();
  return parse_ordered_json(buffer.str());
}

struct Dispatch {
  int count = 0;
  std::string capability;
  JsonValue input;
  std::string root_execution_id;
  JsonValue root_input;
};

PlatformEffectPort fixture_effect(Dispatch& dispatch) {
  return [&dispatch](const JsonValue& binding, const JsonValue& input,
                     const JsonValue& context) -> JsonValue {
    dispatch.count += 1;
    dispatch.capability = member(binding, "providerCapabilityId") != nullptr
                              ? member(binding, "providerCapabilityId")->as_string()
                              : std::string();
    dispatch.input = input;
    dispatch.root_execution_id = text_of(context, "rootExecutionId");
    dispatch.root_input = member(context, "rootInput") != nullptr ? *member(context, "rootInput")
                                                                  : JsonValue();
    JsonObject value;
    value.set("observedExchange", input);
    return JsonValue(std::move(value));
  };
}

JsonValue fixture_plan(const JsonValue& document) {
  return *member(document, "plan");
}

std::string expected_digest = "sha256:04b89190a3de4aa0f626322a6b00c644792191499b2da686df7f6cff6fe97250";

void test_dispatches_declared_effect(const JsonValue& document) {
  const JsonValue plan = fixture_plan(document);
  const JsonValue input = *member(document, "input");
  const JsonValue expected = *member(document, "expected");
  const std::string root_execution_id = text_of(document, "rootExecutionId");

  Dispatch dispatch;
  GraphConsumerOptions options;
  options.effects["sda-governed-http-exchange-port.v1"] = fixture_effect(dispatch);
  options.rootExecutionId = root_execution_id;

  const JsonValue result = execute_graph_plan(object({{"plan", plan}}), input, options);

  check(text_of(result, "disposition") == text_of(expected, "disposition"),
        "disposition: " + text_of(result, "disposition"));
  const JsonValue* outcome = member(result, "outcome");
  const JsonValue* expected_outcome = member(expected, "outcome");
  check(outcome != nullptr && expected_outcome != nullptr && *outcome == *expected_outcome,
        "outcome mismatch");
  const JsonValue* graph_execution = member(result, "graphExecution");
  check(graph_execution != nullptr &&
            text_of(*graph_execution, "observedPathDigest") == expected_digest,
        "observedPathDigest: " +
            (graph_execution != nullptr ? text_of(*graph_execution, "observedPathDigest")
                                        : std::string()));
  check(dispatch.count == 1, "effect dispatched once, observed " + std::to_string(dispatch.count));
  check(dispatch.capability == "sda-governed-http-exchange-port.v1",
        "capability: " + dispatch.capability);
  check(dispatch.input == input, "effect input mismatch");
  check(dispatch.root_execution_id == root_execution_id,
        "rootExecutionId: " + dispatch.root_execution_id);
  check(dispatch.root_input == input, "rootInput mismatch");
}

void test_rejects_wrong_input_contract(const JsonValue& document) {
  const JsonValue plan = fixture_plan(document);
  const std::string root_execution_id = text_of(document, "rootExecutionId");

  Dispatch dispatch;
  GraphConsumerOptions options;
  options.effects["sda-governed-http-exchange-port.v1"] = fixture_effect(dispatch);
  options.rootExecutionId = root_execution_id;

  const JsonValue result =
      execute_graph_plan(object({{"plan", plan}}), object({{"value", 42}}), options);

  check(text_of(result, "disposition") == "rejected",
        "rejected disposition: " + text_of(result, "disposition"));
  const JsonValue* graph_execution = member(result, "graphExecution");
  check(graph_execution != nullptr && text_of(*graph_execution, "outcomeVariant") == "INPUT_REJECTED",
        "outcomeVariant: " +
            (graph_execution != nullptr ? text_of(*graph_execution, "outcomeVariant")
                                        : std::string()));
  check(dispatch.count == 0, "rejected input must not dispatch the effect");
}

void test_undeclared_port_surfaces_missing_capability(const JsonValue& document) {
  const JsonValue plan = fixture_plan(document);
  const JsonValue input = *member(document, "input");
  const std::string root_execution_id = text_of(document, "rootExecutionId");

  JsonValue modified = parse_ordered_json(stringify_ordered_json(plan));
  JsonValue* graph = mutable_member(modified, "canonicalGraph");
  if (graph == nullptr) throw std::runtime_error("fixture graph missing");
  JsonValue* cells = mutable_member(*graph, "cells");
  if (cells == nullptr) throw std::runtime_error("fixture cells missing");
  for (JsonValue& cell : cells->as_array()) {
    JsonValue* execution = mutable_member(cell, "execution");
    if (execution == nullptr) continue;
    JsonValue* configuration = mutable_member(*execution, "configuration");
    if (configuration == nullptr) continue;
    JsonValue* binding = mutable_member(*configuration, "binding");
    if (binding == nullptr) continue;
    binding->as_object().set("platformCapabilityId", "sda-undeclared-effect-port.v1");
  }
  const std::string digest = canonical_graph_digest(*graph);
  modified.as_object().set("canonicalGraphDigest", JsonValue(digest));
  JsonValue* overlay = mutable_member(modified, "realizationOverlay");
  if (overlay != nullptr) overlay->as_object().set("canonicalGraphDigest", JsonValue(digest));

  GraphConsumerOptions options;
  options.rootExecutionId = root_execution_id;

  const JsonValue result = execute_graph_plan(object({{"plan", modified}}), input, options);
  check(text_of(result, "disposition") == "failed",
        "undeclared port disposition: " + text_of(result, "disposition"));
  const JsonValue* outcome = member(result, "outcome");
  const std::string message =
      outcome != nullptr ? text_of(*outcome, "message") : std::string();
  check(message.find("MISSING_SDA_PLATFORM_CAPABILITY") != std::string::npos,
        "missing capability message: " + message);
}

}  // namespace

int main(int argc, char* argv[]) {
  try {
    std::filesystem::path root;
    const std::filesystem::path relative =
        "conformance/execution-graph/fixtures/graph-host-effect.plan.v3.json";
    if (argc >= 2) {
      root = argv[1];
    } else {
      std::filesystem::path candidate = std::filesystem::current_path();
      while (!std::filesystem::exists(candidate / relative) && candidate.has_parent_path() &&
             candidate.parent_path() != candidate) {
        candidate = candidate.parent_path();
      }
      root = candidate;
    }
    const JsonValue document = read_json_file(root / relative);

    test_dispatches_declared_effect(document);
    test_rejects_wrong_input_contract(document);
    test_undeclared_port_surfaces_missing_capability(document);

    std::cout << "CPP GRAPH HOST EFFECT: tests " << g_checks << ", pass " << (g_checks - g_failures)
              << ", fail " << g_failures << "\n";
    return g_failures == 0 ? 0 : 1;
  } catch (const std::exception& error) {
    std::cerr << "CPP GRAPH HOST EFFECT: fatal: " << error.what() << "\n";
    return 1;
  }
}
