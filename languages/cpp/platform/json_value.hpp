#pragma once

#include <filesystem>
#include <map>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

namespace sda::platform {

struct JsonValue {
  using Array = std::vector<JsonValue>;
  using Object = std::map<std::string, JsonValue>;
  using Storage = std::variant<std::nullptr_t, bool, double, std::string, Array, Object>;

  JsonValue() : value(nullptr) {}
  JsonValue(std::nullptr_t) : value(nullptr) {}
  JsonValue(bool item) : value(item) {}
  JsonValue(double item) : value(item) {}
  JsonValue(int item) : value(static_cast<double>(item)) {}
  JsonValue(std::string item) : value(std::move(item)) {}
  JsonValue(const char* item) : value(std::string(item)) {}
  JsonValue(Array item) : value(std::move(item)) {}
  JsonValue(Object item) : value(std::move(item)) {}

  const Object& as_object(std::string_view label = "value") const;
  const Array& as_array(std::string_view label = "value") const;
  const std::string& as_string(std::string_view label = "value") const;
  bool as_boolean(std::string_view label = "value") const;
  double as_number(std::string_view label = "value") const;
  const JsonValue& member(const std::string& name) const;
  const JsonValue* optional_member(const std::string& name) const;

  Storage value;
};

JsonValue parse_json(std::string source);
JsonValue read_json(const std::filesystem::path& file);
std::string canonicalize_json(const JsonValue& value);

}  // namespace sda::platform
