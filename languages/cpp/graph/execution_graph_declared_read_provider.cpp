#include "execution_graph_declared_read_provider.hpp"

#include <stdexcept>
#include <string>
#include <utility>

namespace sda::graph {
namespace {

const JsonValue* member(const JsonValue& value, std::string_view key) {
  if (!value.is_object()) return nullptr;
  return value.as_object().find(key);
}

}  // namespace

GraphProvider create_declared_read_provider(DeclaredReadQuery read_query) {
  return [read_query = std::move(read_query)](const JsonValue& input,
                                              const ExecutionContext& context) -> ProviderOutcome {
    const JsonValue* configuration = context.configuration;
    if (configuration != nullptr && configuration->is_object()) {
      const JsonValue* binding = member(*configuration, "binding");
      const JsonValue* binding_configuration =
          binding != nullptr ? member(*binding, "configuration") : nullptr;
      if (binding_configuration != nullptr && binding_configuration->is_object()) {
        configuration = binding_configuration;
      }
    }
    const std::string statement = [&]() {
      const JsonValue* declared = configuration != nullptr ? member(*configuration, "statement")
                                                          : nullptr;
      return (declared != nullptr && declared->is_string()) ? declared->as_string() : std::string();
    }();
    if (statement.empty()) throw std::runtime_error("DECLARED_READ_STATEMENT_MISSING");
    if (!read_query) throw std::runtime_error("DECLARED_READ_EXECUTOR_MISSING");

    JsonObject options;
    options.set("input", input);
    options.set("rowLimit", JsonValue(1));
    options.set("retainObjects", JsonValue(false));
    const JsonValue result = read_query(statement, JsonValue(std::move(options)));

    const JsonValue* truncated = member(result, "truncated");
    if (truncated != nullptr && truncated->is_boolean() && truncated->as_boolean()) {
      throw std::runtime_error("DECLARED_READ_AUTHORITY_NOT_COHERENT");
    }
    const JsonValue* recordsets = member(result, "recordsets");
    if (recordsets == nullptr || !recordsets->is_array() || recordsets->as_array().size() != 1) {
      throw std::runtime_error("DECLARED_READ_AUTHORITY_NOT_COHERENT");
    }
    if (!recordsets->as_array()[0].is_array() || recordsets->as_array()[0].as_array().size() != 1) {
      throw std::runtime_error("DECLARED_READ_AUTHORITY_NOT_COHERENT");
    }
    const JsonValue& record = recordsets->as_array()[0].as_array()[0];
    JsonValue value = record;
    const JsonValue* result_column =
        configuration != nullptr ? member(*configuration, "resultColumn") : nullptr;
    if (result_column != nullptr && !result_column->is_null()) {
      const std::string column = result_column->is_string() ? result_column->as_string() : std::string();
      const JsonValue* column_value = record.is_object() ? record.as_object().find(column) : nullptr;
      value = column_value != nullptr ? *column_value : JsonValue();
    }
    if (value.is_string()) value = parse_ordered_json(value.as_string());
    return ProviderOutcome{value, std::nullopt, std::nullopt};
  };
}

}  // namespace sda::graph
