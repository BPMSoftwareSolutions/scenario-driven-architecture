#pragma once

#include <cstddef>
#include <map>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace sda::graph {

class JsonValue;

// JSON object that preserves member declaration order. The evaluator's object,
// format, json-stringify and object-values mechanics observe declaration order,
// which the sorted std::map in sda::platform::JsonValue does not retain.
class JsonObject {
 public:
  using Entry = std::pair<std::string, JsonValue>;

  JsonObject() = default;

  // Insert or replace. An existing member keeps its original position, matching
  // JavaScript assignment and Object.assign.
  void set(std::string key, JsonValue value);

  const JsonValue* find(std::string_view key) const;
  bool contains(std::string_view key) const;
  std::size_t size() const { return entries_.size(); }
  bool empty() const { return entries_.empty(); }

  const std::vector<Entry>& entries() const { return entries_; }
  std::vector<Entry>& entries() { return entries_; }

 private:
  std::vector<Entry> entries_;
  std::map<std::string, std::size_t, std::less<>> index_;
};

class JsonValue {
 public:
  enum class Type { Null, Boolean, Number, String, Array, Object };
  using Array = std::vector<JsonValue>;

  JsonValue() = default;
  JsonValue(std::nullptr_t) {}
  JsonValue(bool value) : type_(Type::Boolean), boolean_(value) {}
  JsonValue(double value) : type_(Type::Number), number_(value) {}
  JsonValue(int value) : type_(Type::Number), number_(static_cast<double>(value)) {}
  JsonValue(long long value) : type_(Type::Number), number_(static_cast<double>(value)) {}
  JsonValue(std::string value) : type_(Type::String), string_(std::move(value)) {}
  JsonValue(const char* value) : type_(Type::String), string_(value) {}
  JsonValue(Array value) : type_(Type::Array), array_(std::move(value)) {}
  JsonValue(JsonObject value) : type_(Type::Object), object_(std::move(value)) {}

  Type type() const { return type_; }
  bool is_null() const { return type_ == Type::Null; }
  bool is_boolean() const { return type_ == Type::Boolean; }
  bool is_number() const { return type_ == Type::Number; }
  bool is_string() const { return type_ == Type::String; }
  bool is_array() const { return type_ == Type::Array; }
  bool is_object() const { return type_ == Type::Object; }
  bool is_primitive() const {
    return type_ == Type::Null || type_ == Type::Boolean || type_ == Type::Number ||
           type_ == Type::String;
  }

  bool as_boolean() const;
  double as_number() const;
  const std::string& as_string() const;
  const Array& as_array() const;
  Array& as_array();
  const JsonObject& as_object() const;
  JsonObject& as_object();

  // Deep structural equality. Object comparison ignores member order, matching
  // the shared runner's isDeepStrictEqual judgement of composite results.
  bool operator==(const JsonValue& other) const;
  bool operator!=(const JsonValue& other) const { return !(*this == other); }

 private:
  Type type_ = Type::Null;
  bool boolean_ = false;
  double number_ = 0;
  std::string string_;
  Array array_;
  JsonObject object_;
};

class JsonParseError : public std::runtime_error {
 public:
  explicit JsonParseError(const std::string& message) : std::runtime_error(message) {}
};

// Parse JSON text into a value that preserves object declaration order.
JsonValue parse_ordered_json(std::string_view source);

// Serialize in declaration order with no insignificant whitespace. Numbers use
// the shortest exact decimal; non-ASCII bytes are emitted verbatim as UTF-8.
std::string stringify_ordered_json(const JsonValue& value);

// Shortest exact decimal text for a number, matching JavaScript String(number).
std::string number_text(double value);

}  // namespace sda::graph
