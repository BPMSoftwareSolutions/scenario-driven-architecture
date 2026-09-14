#include <cstdio>
#include <iostream>
#include <sstream>
#include <string>

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

#include "graph/ordered_json.hpp"
#include "graph/transformation_evaluator.hpp"

namespace {

const sda::graph::JsonValue* member(const sda::graph::JsonValue& object, const std::string& name) {
  if (!object.is_object()) return nullptr;
  return object.as_object().find(name);
}

}  // namespace

// Reads one declared vector as {expression, scope} on stdin, evaluates it with
// scope.input and scope.root, and writes {"value": ...} or {"refused": "..."}.
int main() {
#ifdef _WIN32
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
#endif

  std::ostringstream buffer;
  buffer << std::cin.rdbuf();
  const std::string source = buffer.str();

  sda::graph::JsonValue document;
  try {
    document = sda::graph::parse_ordered_json(source);
  } catch (const std::exception&) {
    std::cout << "{\"refused\":\"INPUT_INVALID\"}";
    return 0;
  }

  const sda::graph::JsonValue* expression = member(document, "expression");
  const sda::graph::JsonValue* scope = member(document, "scope");
  static const sda::graph::JsonValue kEmpty;
  const sda::graph::JsonValue& scope_value = scope != nullptr ? *scope : kEmpty;
  const sda::graph::JsonValue* input = member(scope_value, "input");
  const sda::graph::JsonValue* root = member(scope_value, "root");

  try {
    const sda::graph::JsonValue value = sda::graph::evaluate_expression(
        expression != nullptr ? *expression : kEmpty, input != nullptr ? *input : kEmpty,
        root != nullptr ? *root : kEmpty);
    std::cout << "{\"value\":" << sda::graph::stringify_ordered_json(value) << '}';
  } catch (const sda::graph::Refusal& refusal) {
    std::cout << "{\"refused\":" << sda::graph::stringify_ordered_json(sda::graph::JsonValue(refusal.code))
              << '}';
  } catch (const std::exception&) {
    std::cout << "{\"refused\":\"TRANSFORMATION_REFUSED\"}";
  }
  return 0;
}
