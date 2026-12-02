// The cpp target's conformance bridge: a resolver body. It reads
// conformance-bridge-request.v1 lines on stdin, resolves each operation from the
// target's conformance bindings, invokes it, and answers
// conformance-bridge-answer.v1 lines on stdout. It holds no comparison, no schema
// knowledge, no suite and no operation identity.
//
// C++ cannot load a function by name at run time, so the functions a binding may
// name are registered in exports, keyed "<providerModule>.<providerExport>", as
// the cpp mechanic registry does. Registration names a function and nothing more:
// which operation it serves and how it is called are the bindings' data.
#include <cstdlib>
#include <fstream>
#include <functional>
#include <iostream>
#include <map>
#include <regex>
#include <sstream>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

#include "graph/ordered_json.hpp"
#include "graph/transformation_evaluator.hpp"

namespace {

using sda::graph::JsonObject;
using sda::graph::JsonValue;
using Export = std::function<JsonValue(const std::vector<JsonValue>&)>;

struct Fault {
  std::string code;
  std::string message;
};

// Adapts a function of N JSON values to the positional call the bindings declare.
template <typename... Parameters, std::size_t... Index>
Export positional(JsonValue (*function)(Parameters...), std::index_sequence<Index...>) {
  return [function](const std::vector<JsonValue>& arguments) {
    if (arguments.size() != sizeof...(Parameters)) {
      throw Fault{"PROVIDER_NOT_RESOLVED", "the export takes " + std::to_string(sizeof...(Parameters)) +
                                               " arguments, the binding declares " + std::to_string(arguments.size())};
    }
    return function(arguments[Index]...);
  };
}

template <typename... Parameters>
Export positional(JsonValue (*function)(Parameters...)) {
  return positional(function, std::index_sequence_for<Parameters...>{});
}

const std::map<std::string, Export>& exports() {
  static const std::map<std::string, Export> table = {
      {"graph.evaluate_in_scope", positional(&sda::graph::evaluate_in_scope)},
  };
  return table;
}

const JsonValue* member(const JsonValue& value, const std::string& name) {
  return value.is_object() ? value.as_object().find(name) : nullptr;
}

std::string text(const JsonValue& value, const std::string& name) {
  const JsonValue* found = member(value, name);
  return found != nullptr && found->is_string() ? found->as_string() : std::string();
}

std::vector<JsonValue> arguments_of(const JsonValue* declared, const JsonValue& request, const std::string& fallback) {
  std::vector<JsonValue> values;
  JsonValue specs = JsonValue::Array{};
  if (declared != nullptr && declared->is_array()) {
    specs = *declared;
  } else {
    JsonObject spec;
    spec.set("from", JsonValue(fallback));
    specs.as_array().push_back(JsonValue(spec));
  }
  for (const JsonValue& spec : specs.as_array()) {
    // Bytes, paths, nested calls, collaborators and fresh directories are protocol members this bridge does not embody.
    for (const char* unembodied : {"encoding", "call", "stub", "observer", "stream", "clock", "cancellation"}) {
      if (member(spec, unembodied) != nullptr) throw Fault{"ARGUMENT_NOT_EMBODIED", std::string("the cpp bridge does not embody an argument's ") + unembodied};
    }
    if (text(spec, "from") == "directory") throw Fault{"DIRECTORY_NOT_EMBODIED", "the cpp bridge does not embody fresh directories"};
    if (text(spec, "from") == "kept") throw Fault{"KEPT_NOT_EMBODIED", "the cpp bridge does not embody kept values"};
    if (const JsonValue* literal = member(spec, "literal")) {
      values.push_back(*literal);
      continue;
    }
    const JsonValue* source = member(request, text(spec, "from"));
    JsonValue current = source != nullptr ? *source : JsonValue();
    const std::string path = text(spec, "path");
    if (!path.empty()) {
      std::stringstream segments(path);
      std::string segment;
      while (std::getline(segments, segment, '.')) {
        const JsonValue* next = member(current, segment);
        current = next != nullptr ? *next : JsonValue();
      }
    }
    values.push_back(current);
  }
  return values;
}

JsonValue report(const JsonValue& request_id, const std::string& kind, const std::string& code, const std::string& message) {
  JsonObject detail;
  detail.set("code", JsonValue(code));
  detail.set("message", JsonValue(message));
  JsonObject answer;
  answer.set("requestId", request_id);
  answer.set(kind, JsonValue(detail));
  return JsonValue(answer);
}

std::string code_of(const std::string& message, const std::string& fallback) {
  static const std::regex leading("^([A-Z][A-Z0-9_]*[A-Z0-9])(?:[^a-z]|$)");
  std::smatch match;
  return std::regex_search(message, match, leading) ? match[1].str() : fallback;
}

JsonValue answer(const std::string& line, const std::map<std::string, JsonValue>& operations) {
  JsonValue request;
  try {
    request = sda::graph::parse_ordered_json(line);
  } catch (const std::exception& error) {
    return report(JsonValue(1), "fault", "REQUEST_NOT_JSON", error.what());
  }
  const JsonValue* request_id_member = member(request, "requestId");
  const JsonValue request_id = request_id_member != nullptr ? *request_id_member : JsonValue(1);
  if (member(request, "release") != nullptr) {
    JsonObject released;
    released.set("requestId", request_id);
    released.set("released", JsonValue(true));
    return JsonValue(released);
  }
  const std::string operation_id = text(request, "operation");
  const auto operation = operations.find(operation_id);
  if (operation == operations.end()) return report(request_id, "fault", "OPERATION_NOT_BOUND", operation_id);
  if (const JsonValue* factory = member(operation->second, "factory"); factory != nullptr && factory->is_boolean() && factory->as_boolean()) {
    return report(request_id, "fault", "FACTORY_NOT_EMBODIED", operation_id + ": the cpp bridge binds functions only");
  }
  if (const JsonValue* construct = member(operation->second, "construct"); construct != nullptr && construct->is_boolean() && construct->as_boolean()) {
    return report(request_id, "fault", "CONSTRUCT_NOT_EMBODIED", operation_id + ": the cpp bridge binds functions only");
  }
  // A step's member call, kept result and gates are protocol members this bridge does not embody.
  if (member(request, "invoke") != nullptr) return report(request_id, "fault", "MEMBER_NOT_EMBODIED", operation_id + ": the cpp bridge binds functions only");
  if (member(request, "keep") != nullptr) return report(request_id, "fault", "KEEP_NOT_EMBODIED", operation_id + ": the cpp bridge keeps no native result");
  if (member(request, "gates") != nullptr) return report(request_id, "fault", "GATES_NOT_EMBODIED", operation_id + ": the cpp bridge runs no step concurrently");
  if (member(operation->second, "result") != nullptr) {
    return report(request_id, "fault", "RESULT_NOT_EMBODIED", operation_id + ": the cpp bridge answers JSON values only");
  }
  const std::string key = text(operation->second, "providerModule") + "." + text(operation->second, "providerExport");
  const auto exported = exports().find(key);
  if (exported == exports().end()) return report(request_id, "fault", "PROVIDER_NOT_RESOLVED", operation_id + ": no registered export " + key);
  try {
    JsonObject answered;
    answered.set("requestId", request_id);
    answered.set("value", exported->second(arguments_of(member(operation->second, "arguments"), request, "input")));
    return JsonValue(answered);
  } catch (const Fault& fault) {
    return report(request_id, "fault", fault.code, operation_id + ": " + fault.message);
  } catch (const sda::graph::Refusal& refusal) {
    return report(request_id, "refusal", refusal.code, refusal.code);
  } catch (const std::exception& error) {
    return report(request_id, "refusal", code_of(error.what(), "EXCEPTION"), error.what());
  }
}

}  // namespace

int main() {
#ifdef _WIN32
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
#endif
  const char* bindings_path = std::getenv("SDA_CONFORMANCE_BINDINGS");
  if (bindings_path == nullptr) {
    std::cerr << "SDA_CONFORMANCE_BINDINGS is not set\n";
    return 2;
  }
  std::ifstream file(bindings_path, std::ios::binary);
  std::stringstream content;
  content << file.rdbuf();
  const JsonValue bindings = sda::graph::parse_ordered_json(content.str());
  std::map<std::string, JsonValue> operations;
  if (const JsonValue* declared = member(bindings, "operations"); declared != nullptr && declared->is_array()) {
    for (const JsonValue& operation : declared->as_array()) operations[text(operation, "providerProfileId")] = operation;
  }
  std::string line;
  while (std::getline(std::cin, line)) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    if (line.find_first_not_of(" \t") == std::string::npos) continue;
    std::cout << sda::graph::stringify_ordered_json(answer(line, operations)) << '\n' << std::flush;
  }
  return 0;
}
