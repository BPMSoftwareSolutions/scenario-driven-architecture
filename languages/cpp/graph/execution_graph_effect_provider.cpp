#include "execution_graph_effect_provider.hpp"

#include <memory>
#include <stdexcept>
#include <string>
#include <utility>

namespace sda::graph {
namespace {

const JsonValue* member(const JsonValue& value, std::string_view key) {
  if (!value.is_object()) return nullptr;
  return value.as_object().find(key);
}

const JsonValue* object_or_null(const JsonValue* value) {
  return (value != nullptr && value->is_object()) ? value : nullptr;
}

JsonValue host_context_of(const ExecutionContext& context) {
  JsonObject host_context;
  host_context.set("rootInput", context.rootInput != nullptr ? *context.rootInput : JsonValue());
  host_context.set("rootExecutionId", JsonValue(context.rootExecutionId));
  host_context.set("cellId", JsonValue(context.cellId));
  host_context.set("cellExecutionId", JsonValue(context.cellExecutionId));
  return JsonValue(std::move(host_context));
}

}  // namespace

GraphProvider create_platform_effect_provider(PlatformEffectHost host) {
  std::shared_ptr<GovernedEffectContext> owned;
  GovernedEffectContext* effect_context = host.effect_context;
  if (effect_context == nullptr) {
    owned = std::make_shared<GovernedEffectContext>();
    effect_context = owned.get();
  }
  const std::map<std::string, PlatformEffectPort> effects = std::move(host.effects);
  const PlatformEffectDispatcher dispatcher = std::move(host.invoke_platform_effect);
  return [effects, dispatcher, effect_context, owned](const JsonValue& input,
                                                      const ExecutionContext& context) -> ProviderOutcome {
    const JsonValue* cell_configuration = object_or_null(context.configuration);
    const JsonValue* binding =
        cell_configuration != nullptr ? object_or_null(member(*cell_configuration, "binding")) : nullptr;
    const JsonValue* configuration =
        (binding != nullptr ? object_or_null(member(*binding, "configuration")) : nullptr);
    if (configuration == nullptr) configuration = cell_configuration;
    static const JsonValue kEmpty;
    if (configuration == nullptr) configuration = &kEmpty;

    std::string mechanic_id;
    const JsonValue* declared_capability =
        binding != nullptr ? member(*binding, "platformCapabilityId") : nullptr;
    if (declared_capability != nullptr && declared_capability->is_string()) {
      mechanic_id = declared_capability->as_string();
    }
    if (mechanic_id.empty()) mechanic_id = context.authorityId;

    const auto effect = effects.find(mechanic_id);
    if (effect != effects.end()) {
      JsonObject invocation;
      const JsonValue* port_id = cell_configuration != nullptr ? member(*cell_configuration, "portId")
                                                               : nullptr;
      invocation.set("bindingId", JsonValue("port:" + (port_id != nullptr && port_id->is_string()
                                                            ? port_id->as_string()
                                                            : std::string())));
      invocation.set("mechanicType", JsonValue("event-port"));
      invocation.set("providerCapabilityId", JsonValue(mechanic_id));
      invocation.set("configuration", *configuration);
      return ProviderOutcome{effect->second(JsonValue(std::move(invocation)), input,
                                            host_context_of(context)),
                             std::nullopt, std::nullopt};
    }

    if (mechanic_id == "sda-external-credential-reference-binding-port.v1") {
      return ProviderOutcome{
          JsonValue(bind_external_credential_reference(configuration->as_object(), input, context,
                                                       *effect_context)),
          std::nullopt, std::nullopt};
    }
    if (mechanic_id == "sda-governed-http-exchange-port.v1") {
      return ProviderOutcome{
          JsonValue(observe_governed_http_exchange(configuration->as_object(), input, context,
                                                   *effect_context)),
          std::nullopt, std::nullopt};
    }

    if (dispatcher) {
      std::string operation_kind;
      const JsonValue* declared_operation =
          configuration->is_object() ? member(*configuration, "operationKind") : nullptr;
      if (declared_operation != nullptr && declared_operation->is_string()) {
        operation_kind = declared_operation->as_string();
      }
      if (operation_kind.empty()) operation_kind = mechanic_id;
      return ProviderOutcome{dispatcher(operation_kind, input, *configuration), std::nullopt,
                             std::nullopt};
    }

    throw std::runtime_error("MISSING_SDA_PLATFORM_CAPABILITY: '" + mechanic_id + "'");
  };
}

}  // namespace sda::graph
