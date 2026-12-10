#pragma once

#include <string>

#include "ordered_json.hpp"

namespace sda::graph {

// A declared ruling did not admit an operand. A refusal is a result: it is
// thrown so the host can emit a neutral code instead of a value. declared marks
// the expression's own refuse, apart from the evaluator's operand rulings
// (conformance/suites/value-graph-cell-outcome.v1.json).
struct Refusal {
  std::string code;
  bool declared = false;
};

// Evaluate one declared transformation expression with scope.input and
// scope.root. Throws Refusal when the declared ruling refuses an operand.
JsonValue evaluate_expression(const JsonValue& expression, const JsonValue& input,
                              const JsonValue& root);

// Evaluate one declared transformation expression in a scope object whose every
// member is a named binding, as the other targets' engines do.
JsonValue evaluate_in_scope(const JsonValue& expression, const JsonValue& scope);

}  // namespace sda::graph
