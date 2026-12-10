#include "execution_graph_mechanic_provider.hpp"

#include <map>
#include <memory>
#include <stdexcept>
#include <string>

#include "transformation_evaluator.hpp"

namespace sda::graph {
namespace {

const JsonValue* member(const JsonValue& value, std::string_view key) {
  if (!value.is_object()) return nullptr;
  return value.as_object().find(key);
}

std::string text_of(const JsonValue* value, std::string_view key,
                    const std::string& fallback = std::string()) {
  if (value == nullptr) return fallback;
  const JsonValue* found = member(*value, key);
  return (found != nullptr && found->is_string()) ? found->as_string() : fallback;
}

bool collection_operator(const std::string& operation) {
  return operation == "map" || operation == "flat-map" || operation == "filter" ||
         operation == "find" || operation == "some" || operation == "every";
}

}  // namespace

GraphProvider create_mechanic_provider() {
  auto occurrences = std::make_shared<std::map<std::string, int>>();
  return [occurrences](const JsonValue& input, const ExecutionContext& context) -> ProviderOutcome {
    const JsonValue* configuration = context.configuration;
    const JsonValue* expression = configuration;
    bool port_cell = false;
    if (configuration != nullptr && configuration->is_object()) {
      const JsonValue* binding = member(*configuration, "binding");
      const JsonValue* binding_configuration = binding != nullptr ? member(*binding, "configuration")
                                                                  : nullptr;
      if (binding_configuration != nullptr && binding_configuration->is_object()) {
        const JsonValue* declared = member(*binding_configuration, "expression");
        if (declared != nullptr) {
          expression = declared;
          port_cell = true;
        }
      }
    }
    if (expression != nullptr && expression->is_object()) {
      const JsonValue* op_value = member(*expression, "op");
      if (op_value != nullptr && op_value->is_string()) {
        const std::string operation = op_value->as_string();
        const JsonValue& transformation_input =
            context.decompositionInput != nullptr ? *context.decompositionInput : input;
        const JsonValue& root = context.rootInput != nullptr ? *context.rootInput : transformation_input;
        JsonValue outcome_value;
        try {
          outcome_value = evaluate_expression(*expression, transformation_input, root);
        } catch (const Refusal& refusal) {
          // A declared refuse fails the port's cell with its code; a mechanic cell is
          // evaluated without its enclosing bindings and still answers its input
          // (conformance/suites/value-graph-cell-outcome.v1.json).
          if (refusal.declared && port_cell) throw std::runtime_error(refusal.code);
          return ProviderOutcome{input, std::string("VALUE"), std::nullopt};
        } catch (...) {
          return ProviderOutcome{input, std::string("VALUE"), std::nullopt};
        }
        if (outcome_value.is_null()) {
          // Absence is one value: a null, declared or an absent path (a mechanic cell's
          // name read apart from its binding included), is the cell's outcome. Only a
          // literal with no value member at all is the lexical-binding refusal
          // (conformance/suites/value-graph-cell-outcome.v1.json).
          if (operation == "literal" && member(*expression, "value") == nullptr) {
            throw std::runtime_error("LEXICAL_BINDING_NOT_AVAILABLE_AT_CELL_ALTITUDE");
          }
          return ProviderOutcome{JsonValue(), std::string("VALUE"), std::nullopt};
        }
        if (collection_operator(operation)) {
          int occurrence = (*occurrences)[context.cellId];
          (*occurrences)[context.cellId] = occurrence + 1;
          int iterations = 0;
          const JsonValue* from = member(*expression, "from");
          if (from != nullptr) {
            const JsonValue source = evaluate_expression(*from, transformation_input, root);
            if (source.is_array()) iterations = static_cast<int>(source.as_array().size());
          }
          return ProviderOutcome{outcome_value,
                                 occurrence < iterations ? std::string("CONTINUE")
                                                         : std::string("STOP"),
                                 std::nullopt};
        }
        return ProviderOutcome{outcome_value, std::nullopt, std::nullopt};
      }
    }
    if (context.authorityId == "mechanic:identity.v1") {
      return ProviderOutcome{input, std::string("VALUE"), std::nullopt};
    }
    throw std::runtime_error("UNDECLARED_EXECUTION_MECHANIC: '" + context.cellId + "'");
  };
}

}  // namespace sda::graph
