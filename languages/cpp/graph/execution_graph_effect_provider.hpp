#pragma once

#include <functional>
#include <map>
#include <string>

#include "execution_graph_scheduler.hpp"
#include "governed_effect_ports.hpp"
#include "ordered_json.hpp"

namespace sda::graph {

// Host-registered effect port. It receives the invocation binding (carrying the
// platform capability id), the carrier input, and the root execution context.
using PlatformEffectPort = std::function<JsonValue(const JsonValue& binding, const JsonValue& input,
                                                   const JsonValue& context)>;

using PlatformEffectDispatcher =
    std::function<JsonValue(const std::string& operation_kind, const JsonValue& input,
                            const JsonValue& configuration)>;

struct PlatformEffectHost {
  std::map<std::string, PlatformEffectPort> effects;
  PlatformEffectDispatcher invoke_platform_effect;
  GovernedEffectContext* effect_context = nullptr;
};

// Scheduler-shaped platform-effect provider. Dispatches the declared mechanic to
// host-registered effects and the built-in governed ports, else a host operation
// kind dispatcher, and otherwise reports a missing platform capability.
GraphProvider create_platform_effect_provider(PlatformEffectHost host);

}  // namespace sda::graph
