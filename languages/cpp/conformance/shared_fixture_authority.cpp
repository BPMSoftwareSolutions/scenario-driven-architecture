#include "shared_fixture_authority.hpp"

#include <algorithm>
#include <cctype>
#include <cstdint>
#include <fstream>
#include <map>
#include <optional>
#include <sstream>
#include <stdexcept>
#include <string_view>
#include <utility>
#include <variant>

namespace sda::conformance {
namespace {

struct JsonValue {
  using Array = std::vector<JsonValue>;
  using Object = std::map<std::string, JsonValue>;
  std::variant<std::nullptr_t, bool, double, std::string, Array, Object> value;
};

class JsonParser {
 public:
  explicit JsonParser(std::string source) : source_(std::move(source)) {}

  JsonValue parse() {
    auto value = parse_value();
    whitespace();
    if (position_ != source_.size()) fail("unexpected trailing JSON content");
    return value;
  }

 private:
  JsonValue parse_value() {
    whitespace();
    if (position_ == source_.size()) fail("expected JSON value");
    switch (source_[position_]) {
      case '{': return JsonValue{parse_object()};
      case '[': return JsonValue{parse_array()};
      case '"': return JsonValue{parse_string()};
      case 't': literal("true"); return JsonValue{true};
      case 'f': literal("false"); return JsonValue{false};
      case 'n': literal("null"); return JsonValue{nullptr};
      default:
        if (source_[position_] == '-' || std::isdigit(static_cast<unsigned char>(source_[position_]))) {
          return JsonValue{parse_number()};
        }
        fail("unsupported JSON token");
    }
  }

  JsonValue::Object parse_object() {
    expect('{');
    JsonValue::Object result;
    whitespace();
    if (consume('}')) return result;
    while (true) {
      whitespace();
      if (position_ == source_.size() || source_[position_] != '"') fail("expected object member name");
      auto name = parse_string();
      whitespace();
      expect(':');
      if (!result.emplace(name, parse_value()).second) fail("duplicate object member");
      whitespace();
      if (consume('}')) return result;
      expect(',');
    }
  }

  JsonValue::Array parse_array() {
    expect('[');
    JsonValue::Array result;
    whitespace();
    if (consume(']')) return result;
    while (true) {
      result.push_back(parse_value());
      whitespace();
      if (consume(']')) return result;
      expect(',');
    }
  }

  std::string parse_string() {
    expect('"');
    std::string result;
    while (position_ < source_.size()) {
      const char current = source_[position_++];
      if (current == '"') return result;
      if (static_cast<unsigned char>(current) < 0x20) fail("control character in string");
      if (current != '\\') {
        result.push_back(current);
        continue;
      }
      if (position_ == source_.size()) fail("unterminated escape sequence");
      const char escape = source_[position_++];
      switch (escape) {
        case '"': result.push_back('"'); break;
        case '\\': result.push_back('\\'); break;
        case '/': result.push_back('/'); break;
        case 'b': result.push_back('\b'); break;
        case 'f': result.push_back('\f'); break;
        case 'n': result.push_back('\n'); break;
        case 'r': result.push_back('\r'); break;
        case 't': result.push_back('\t'); break;
        case 'u': append_unicode(result, unicode_code_unit()); break;
        default: fail("invalid string escape");
      }
    }
    fail("unterminated string");
  }

  std::uint32_t unicode_code_unit() {
    std::uint32_t value = 0;
    for (int index = 0; index < 4; index += 1) {
      if (position_ == source_.size()) fail("incomplete unicode escape");
      const char digit = source_[position_++];
      value <<= 4;
      if (digit >= '0' && digit <= '9') value += static_cast<std::uint32_t>(digit - '0');
      else if (digit >= 'a' && digit <= 'f') value += static_cast<std::uint32_t>(digit - 'a' + 10);
      else if (digit >= 'A' && digit <= 'F') value += static_cast<std::uint32_t>(digit - 'A' + 10);
      else fail("invalid unicode escape");
    }
    return value;
  }

  static void append_unicode(std::string& target, std::uint32_t value) {
    if (value <= 0x7f) target.push_back(static_cast<char>(value));
    else if (value <= 0x7ff) {
      target.push_back(static_cast<char>(0xc0 | (value >> 6)));
      target.push_back(static_cast<char>(0x80 | (value & 0x3f)));
    } else {
      target.push_back(static_cast<char>(0xe0 | (value >> 12)));
      target.push_back(static_cast<char>(0x80 | ((value >> 6) & 0x3f)));
      target.push_back(static_cast<char>(0x80 | (value & 0x3f)));
    }
  }

  double parse_number() {
    const auto start = position_;
    if (consume('-')) {}
    digits();
    if (consume('.')) digits();
    if (position_ < source_.size() && (source_[position_] == 'e' || source_[position_] == 'E')) {
      position_ += 1;
      if (position_ < source_.size() && (source_[position_] == '+' || source_[position_] == '-')) position_ += 1;
      digits();
    }
    return std::stod(source_.substr(start, position_ - start));
  }

  void digits() {
    const auto start = position_;
    while (position_ < source_.size() && std::isdigit(static_cast<unsigned char>(source_[position_]))) position_ += 1;
    if (position_ == start) fail("expected number digit");
  }

  void literal(std::string_view expected) {
    if (source_.compare(position_, expected.size(), expected) != 0) fail("invalid JSON literal");
    position_ += expected.size();
  }

  void whitespace() {
    while (position_ < source_.size() && std::isspace(static_cast<unsigned char>(source_[position_]))) position_ += 1;
  }

  bool consume(char expected) {
    if (position_ < source_.size() && source_[position_] == expected) {
      position_ += 1;
      return true;
    }
    return false;
  }

  void expect(char expected) {
    if (!consume(expected)) fail(std::string("expected '") + expected + "'");
  }

  [[noreturn]] void fail(const std::string& message) const {
    throw std::runtime_error(message + " at JSON byte " + std::to_string(position_));
  }

  std::string source_;
  std::size_t position_ = 0;
};

std::string read_file(const std::filesystem::path& file) {
  std::ifstream stream(file, std::ios::binary);
  if (!stream) throw std::runtime_error("cannot read JSON authority: " + file.string());
  std::ostringstream content;
  content << stream.rdbuf();
  return content.str();
}

JsonValue read_json(const std::filesystem::path& file) {
  return JsonParser(read_file(file)).parse();
}

const JsonValue::Object& object(const JsonValue& value, std::string_view label) {
  const auto* result = std::get_if<JsonValue::Object>(&value.value);
  if (!result) throw std::runtime_error(std::string(label) + " must be a JSON object");
  return *result;
}

const JsonValue::Array& array(const JsonValue& value, std::string_view label) {
  const auto* result = std::get_if<JsonValue::Array>(&value.value);
  if (!result) throw std::runtime_error(std::string(label) + " must be a JSON array");
  return *result;
}

const JsonValue& member(const JsonValue::Object& value, const std::string& name) {
  const auto found = value.find(name);
  if (found == value.end()) throw std::runtime_error("missing JSON authority member: " + name);
  return found->second;
}

const JsonValue* optional_member(const JsonValue::Object& value, const std::string& name) {
  const auto found = value.find(name);
  return found == value.end() ? nullptr : &found->second;
}

std::string string(const JsonValue& value, std::string_view label) {
  const auto* result = std::get_if<std::string>(&value.value);
  if (!result) throw std::runtime_error(std::string(label) + " must be a JSON string");
  return *result;
}

bool boolean(const JsonValue& value, std::string_view label) {
  const auto* result = std::get_if<bool>(&value.value);
  if (!result) throw std::runtime_error(std::string(label) + " must be a JSON boolean");
  return *result;
}

std::vector<std::filesystem::path> json_files(const std::filesystem::path& directory) {
  if (!std::filesystem::is_directory(directory)) throw std::runtime_error("JSON authority directory is missing: " + directory.string());
  std::vector<std::filesystem::path> files;
  for (const auto& entry : std::filesystem::directory_iterator(directory)) {
    if (entry.is_regular_file() && entry.path().extension() == ".json") files.push_back(entry.path());
  }
  std::sort(files.begin(), files.end());
  return files;
}

std::string action_outcome(const JsonValue::Object& fixture, const std::string& action) {
  const auto* value = optional_member(fixture, action);
  if (!value) return "";
  return string(member(object(*value, action), "outcome"), action + ".outcome");
}

}  // namespace

std::vector<SharedExecutionFixture> load_shared_execution_fixtures(
    const std::filesystem::path& corpus_directory,
    const std::filesystem::path& expectations_directory,
    const std::filesystem::path& execution_vector) {
  std::map<std::string, JsonValue> expectations;
  for (const auto& file : json_files(expectations_directory)) {
    auto document = read_json(file);
    const auto& expectation = object(document, "expectation");
    expectations.emplace(string(member(expectation, "fixtureId"), "fixtureId"), std::move(document));
  }

  std::vector<std::string> canonical_steps;
  const auto vector_document = read_json(execution_vector);
  for (const auto& value : array(member(object(vector_document, "execution vector"), "steps"), "steps")) {
    canonical_steps.push_back(string(member(object(value, "execution step"), "stepId"), "stepId"));
  }
  if (canonical_steps.empty()) throw std::runtime_error("canonical execution vector has no steps");

  std::vector<SharedExecutionFixture> fixtures;
  for (const auto& file : json_files(corpus_directory)) {
    const auto document = read_json(file);
    const auto& fixture = object(document, "fixture");
    const auto fixture_id = string(member(fixture, "fixtureId"), "fixtureId");
    const auto expectation_found = expectations.find(fixture_id);
    if (expectation_found == expectations.end()) throw std::runtime_error("fixture has no expectation: " + fixture_id);
    const auto& expectation = object(expectation_found->second, "expectation");
    if (string(member(fixture, "expectationId"), "expectationId") != string(member(expectation, "expectationId"), "expectationId")) {
      throw std::runtime_error("fixture expectation identity mismatch: " + fixture_id);
    }

    const auto& scenario = object(member(fixture, "scenario"), "scenario");
    const auto& input = object(member(scenario, "input"), "scenario.input");
    const auto& event = object(member(scenario, "event"), "scenario.event");
    const auto& outcome = object(member(scenario, "outcome"), "scenario.outcome");
    const bool input_rejected = action_outcome(fixture, "admitInput") == "reject";
    const bool execution_throws = action_outcome(fixture, "executeEventAuthority") == "throw";
    const bool outcome_rejected = action_outcome(fixture, "admitOutcome") == "reject";
    const std::size_t trace_size = input_rejected ? 1 : execution_throws ? 3 : outcome_rejected ? 4 : canonical_steps.size();
    if (trace_size > canonical_steps.size()) throw std::runtime_error("fixture trace exceeds canonical execution vector");

    fixtures.push_back(SharedExecutionFixture{
        .fixture_id = fixture_id,
        .scenario_id = string(member(scenario, "scenarioId"), "scenario.scenarioId"),
        .input_id = string(member(input, "inputId"), "scenario.input.inputId"),
        .input_contract_id = string(member(object(member(input, "contract"), "scenario.input.contract"), "contractId"), "scenario.input.contract.contractId"),
        .event_id = string(member(event, "eventId"), "scenario.event.eventId"),
        .execution_authority_id = string(member(event, "executionAuthorityId"), "scenario.event.executionAuthorityId"),
        .outcome_id = string(member(outcome, "outcomeId"), "scenario.outcome.outcomeId"),
        .outcome_contract_id = string(member(object(member(outcome, "contract"), "scenario.outcome.contract"), "contractId"), "scenario.outcome.contract.contractId"),
        .terminal = boolean(member(outcome, "terminal"), "scenario.outcome.terminal"),
        .input_rejected = input_rejected,
        .execution_throws = execution_throws,
        .outcome_rejected = outcome_rejected,
        .expected_disposition = string(member(object(member(expectation, "expected"), "expectation.expected"), "disposition"), "expectation.expected.disposition"),
        .expected_trace = std::vector<std::string>(canonical_steps.begin(), canonical_steps.begin() + static_cast<std::ptrdiff_t>(trace_size))});
  }
  if (fixtures.empty()) throw std::runtime_error("shared execution corpus is empty");
  return fixtures;
}

}  // namespace sda::conformance
