#pragma once

#include <functional>
#include <map>
#include <string>

#include "contract_catalog_admission.hpp"
#include "execution_graph_effect_provider.hpp"
#include "governed_effect_ports.hpp"
#include "ordered_json.hpp"

namespace sda::graph {

using StateProjection = std::function<JsonValue(const JsonValue& binding, const JsonValue& input,
                                                const JsonValue& context)>;

struct GraphConsumerOptions {
  JsonValue graphOutcomes;
  JsonValue graphOutcomeCatalog;
  JsonValue portOutcomes;
  std::map<std::string, PlatformEffectPort> effects;
  std::map<std::string, StateProjection> stateProjections;
  PlatformEffectDispatcher platformEffectDispatcher;
  GovernedEffectContext* effectContext = nullptr;
  std::string rootExecutionId;
  std::function<bool()> cancelled;
  const ContractCatalogAdmission* contractAdmission = nullptr;
};

// Projected-consumer graph host ("Runtime A"). Executes a graph-native v3 plan,
// admits input/output contracts from plan.contractCatalog, and dispatches
// declared mechanics to host-registered effects, built-in governed ports, bound
// transformations and identity. An undispatched declared capability is a missing
// platform capability, never a silent pass-through.
JsonValue execute_graph_plan(const JsonValue& application, const JsonValue& input,
                             const GraphConsumerOptions& options);

}  // namespace sda::graph
