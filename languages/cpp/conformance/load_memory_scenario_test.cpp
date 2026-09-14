#include "graph/load_memory_scenario.hpp"
#include "graph/ordered_json.hpp"
#include "platform/sha256.hpp"

#include <functional>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {

using sda::graph::JsonObject;
using sda::graph::JsonValue;
using sda::graph::MemoryFile;
using sda::graph::MemoryPlan;
using sda::graph::MemoryScenario;
using sda::graph::MemoryScenarioError;
using sda::graph::load_memory_scenario;
using sda::platform::sha256_hex;

int g_failures = 0;
int g_total = 0;

const std::string kOrigin = "sidefx-memory://body/";
const std::string kBase = "embodiments/cap-one/scenarios/demo-scenario/cpp";
const std::string kBody = kBase + "/body";

void require(bool condition, const std::string& message) {
  if (!condition) throw std::runtime_error(message);
}

JsonValue object(std::initializer_list<JsonObject::Entry> entries) {
  JsonObject result;
  for (const auto& entry : entries) result.set(entry.first, entry.second);
  return JsonValue(std::move(result));
}

const JsonValue& field(const JsonValue& value, const std::string& name) {
  require(value.is_object(), "value is not an object");
  const JsonValue* found = value.as_object().find(name);
  require(found != nullptr, "missing field: " + name);
  return *found;
}

MemoryFile file(const std::string& relative_path, const std::string& content) {
  return MemoryFile{relative_path, content, "sha256:" + sha256_hex(content)};
}

MemoryPlan base_plan() {
  MemoryPlan plan;
  plan.files.push_back(file(kBody + "/composition.hpp", R"(#pragma once
#include <string>
#include "scenario.hpp"

struct Composition {
  static std::string create_scenario(const std::string& context) {
    return std::string("{\"scenario\":\"") + scenario_name() + "\",\"context\":" + context + "}";
  }
};
)"));
  plan.files.push_back(file(kBody + "/scenario.hpp", R"(#pragma once
#include <string>
inline std::string scenario_name() { return "demo"; }
)"));
  plan.receipts.push_back(sda::graph::MemoryReceipt{kBase, "demo"});
  plan.selected_scenario_id = "demo";
  return plan;
}

std::string expect_error(const std::function<void()>& action) {
  try {
    action();
  } catch (const MemoryScenarioError& error) {
    return error.what();
  }
  throw std::runtime_error("expected MemoryScenarioError but none was thrown");
}

bool starts_with(const std::string& value, const std::string& prefix) {
  return value.compare(0, prefix.size(), prefix) == 0;
}

void compiles_a_body_from_the_resource_map() {
  const MemoryPlan plan = base_plan();
  const MemoryScenario scenario = load_memory_scenario(plan);
  const JsonValue context = object({{"observer", JsonValue()}});
  const JsonValue result = scenario.create_scenario(context);
  require(field(result, "scenario").as_string() == "demo", "scenario output mismatch");
  require(field(field(result, "context"), "observer").is_null(), "context output mismatch");
  const JsonValue second = scenario.create_scenario(object({{"observer", "second"}}));
  require(field(second, "scenario").as_string() == "demo", "second scenario output mismatch");
  require(field(field(second, "context"), "observer").as_string() == "second",
          "second context output mismatch");

  const std::vector<std::string> expected = {kOrigin + kBody + "/composition.hpp",
                                             kOrigin + kBody + "/scenario.hpp"};
  require(scenario.modules.size() == expected.size(), "module count mismatch");
  for (std::size_t index = 0; index < expected.size(); ++index) {
    require(scenario.modules[index].id == expected[index], "module id mismatch");
  }
  require(scenario.accesses.size() == expected.size(), "access count mismatch");
  for (std::size_t index = 0; index < expected.size(); ++index) {
    require(scenario.accesses[index].kind == "resource", "access kind mismatch");
    require(scenario.accesses[index].id == expected[index], "access id mismatch");
  }
  require(scenario.external_dependencies.empty(), "external dependencies should be empty");
}

void rejects_digest_mismatch() {
  MemoryPlan plan = base_plan();
  plan.files[1].digest = "sha256:" + std::string(64, '0');
  const std::string error = expect_error([&]() { load_memory_scenario(plan); });
  require(starts_with(error, "MEMORY_RESOURCE_DIGEST_MISMATCH"), "digest error mismatch: " + error);
}

void rejects_duplicate_resource() {
  MemoryPlan plan = base_plan();
  plan.files.push_back(plan.files[0]);
  const std::string error = expect_error([&]() { load_memory_scenario(plan); });
  require(error == "MEMORY_RESOURCE_COLLISION", "collision error mismatch: " + error);
}

void rejects_missing_selected_scenario() {
  MemoryPlan plan = base_plan();
  plan.selected_scenario_id = "absent";
  const std::string error = expect_error([&]() { load_memory_scenario(plan); });
  require(error == "MEMORY_SELECTED_SCENARIO_MISSING", "selected error mismatch: " + error);
}

void rejects_unadmitted_dependency() {
  MemoryPlan plan = base_plan();
  plan.files.push_back(file(kBody + "/CMakeLists.txt", R"(cmake_minimum_required(VERSION 3.20)
project(demo LANGUAGES CXX)
find_package(jsonschema REQUIRED)
)"));
  const std::string error = expect_error([&]() { load_memory_scenario(plan); });
  require(error == "MEMORY_EXTERNAL_DEPENDENCY_NOT_ADMITTED:jsonschema",
          "dependency error mismatch: " + error);
}

void rejects_invalid_resource_path() {
  MemoryPlan plan = base_plan();
  plan.files[0].relative_path = kBody + "/composition.hpp?query=1";
  const std::string error = expect_error([&]() { load_memory_scenario(plan); });
  require(error == "MEMORY_RESOURCE_PATH_INVALID", "path error mismatch: " + error);
}

void check(const std::string& name, const std::function<void()>& action) {
  g_total += 1;
  try {
    action();
    std::cout << "ok   " << name << "\n";
  } catch (const std::exception& error) {
    g_failures += 1;
    std::cout << "FAIL " << name << ": " << error.what() << "\n";
  }
}

}  // namespace

int main() {
  check("compiles a body from the resource map", compiles_a_body_from_the_resource_map);
  check("rejects a digest mismatch", rejects_digest_mismatch);
  check("rejects a duplicate resource", rejects_duplicate_resource);
  check("rejects a missing selected scenario", rejects_missing_selected_scenario);
  check("rejects an unadmitted dependency", rejects_unadmitted_dependency);
  check("rejects an invalid resource path", rejects_invalid_resource_path);
  std::cout << "CPP MEMORY SCENARIO: tests " << g_total << ", pass " << (g_total - g_failures)
            << ", fail " << g_failures << "\n";
  return g_failures == 0 ? 0 : 1;
}
