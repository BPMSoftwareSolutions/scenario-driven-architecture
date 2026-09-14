#include "ordered_json.hpp"

#include <array>
#include <charconv>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <system_error>

namespace sda::graph {
namespace {

void append_utf8(std::string& target, std::uint32_t codepoint) {
  if (codepoint <= 0x7f) {
    target.push_back(static_cast<char>(codepoint));
  } else if (codepoint <= 0x7ff) {
    target.push_back(static_cast<char>(0xc0 | (codepoint >> 6)));
    target.push_back(static_cast<char>(0x80 | (codepoint & 0x3f)));
  } else if (codepoint <= 0xffff) {
    target.push_back(static_cast<char>(0xe0 | (codepoint >> 12)));
    target.push_back(static_cast<char>(0x80 | ((codepoint >> 6) & 0x3f)));
    target.push_back(static_cast<char>(0x80 | (codepoint & 0x3f)));
  } else {
    target.push_back(static_cast<char>(0xf0 | (codepoint >> 18)));
    target.push_back(static_cast<char>(0x80 | ((codepoint >> 12) & 0x3f)));
    target.push_back(static_cast<char>(0x80 | ((codepoint >> 6) & 0x3f)));
    target.push_back(static_cast<char>(0x80 | (codepoint & 0x3f)));
  }
}

class OrderedJsonParser {
 public:
  explicit OrderedJsonParser(std::string_view source) : source_(source) {}

  JsonValue parse() {
    JsonValue value = parse_value();
    whitespace();
    if (position_ != source_.size()) fail("unexpected trailing JSON content");
    return value;
  }

 private:
  JsonValue parse_value() {
    whitespace();
    if (position_ == source_.size()) fail("expected JSON value");
    switch (source_[position_]) {
      case '{': return parse_object();
      case '[': return parse_array();
      case '"': return JsonValue(parse_string());
      case 't': literal("true"); return JsonValue(true);
      case 'f': literal("false"); return JsonValue(false);
      case 'n': literal("null"); return JsonValue();
      default:
        if (source_[position_] == '-' || is_digit(source_[position_])) {
          return JsonValue(parse_number());
        }
        fail("unsupported JSON token");
    }
  }

  JsonValue parse_object() {
    expect('{');
    JsonObject result;
    whitespace();
    if (consume('}')) return JsonValue(std::move(result));
    while (true) {
      whitespace();
      if (position_ == source_.size() || source_[position_] != '"') {
        fail("expected object member name");
      }
      std::string name = parse_string();
      whitespace();
      expect(':');
      result.set(std::move(name), parse_value());
      whitespace();
      if (consume('}')) return JsonValue(std::move(result));
      expect(',');
    }
  }

  JsonValue parse_array() {
    expect('[');
    JsonValue::Array result;
    whitespace();
    if (consume(']')) return JsonValue(std::move(result));
    while (true) {
      result.push_back(parse_value());
      whitespace();
      if (consume(']')) return JsonValue(std::move(result));
      expect(',');
    }
  }

  std::string parse_string() {
    expect('"');
    std::string result;
    while (position_ < source_.size()) {
      const char current = source_[position_++];
      if (current == '"') return result;
      if (static_cast<unsigned char>(current) < 0x20u) fail("control character in string");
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
        case 'u': append_unicode_escape(result); break;
        default: fail("invalid string escape");
      }
    }
    fail("unterminated string");
  }

  void append_unicode_escape(std::string& target) {
    std::uint32_t codepoint = code_unit();
    if (codepoint >= 0xd800u && codepoint <= 0xdbffu) {
      if (position_ + 2u > source_.size() || source_[position_] != '\\' ||
          source_[position_ + 1u] != 'u') {
        fail("missing low unicode surrogate");
      }
      position_ += 2u;
      const std::uint32_t low = code_unit();
      if (low < 0xdc00u || low > 0xdfffu) fail("invalid low unicode surrogate");
      codepoint = 0x10000u + ((codepoint - 0xd800u) << 10) + (low - 0xdc00u);
    } else if (codepoint >= 0xdc00u && codepoint <= 0xdfffu) {
      fail("unexpected low unicode surrogate");
    }
    append_utf8(target, codepoint);
  }

  std::uint32_t code_unit() {
    std::uint32_t value = 0;
    for (int index = 0; index < 4; ++index) {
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

  double parse_number() {
    const auto start = position_;
    consume('-');
    if (consume('0')) {
      if (position_ < source_.size() && is_digit(source_[position_])) fail("leading zero in number");
    } else {
      digits();
    }
    if (consume('.')) digits();
    if (position_ < source_.size() && (source_[position_] == 'e' || source_[position_] == 'E')) {
      position_ += 1;
      if (position_ < source_.size() && (source_[position_] == '+' || source_[position_] == '-')) {
        position_ += 1;
      }
      digits();
    }
    const std::string token(source_.substr(start, position_ - start));
    char* end = nullptr;
    const double value = std::strtod(token.c_str(), &end);
    if (end == token.c_str() || *end != '\0') fail("invalid number");
    return value;
  }

  void digits() {
    const auto start = position_;
    while (position_ < source_.size() && is_digit(source_[position_])) position_ += 1;
    if (position_ == start) fail("expected number digit");
  }

  static bool is_digit(char character) { return character >= '0' && character <= '9'; }

  void literal(std::string_view expected) {
    if (source_.substr(position_, expected.size()) != expected) fail("invalid JSON literal");
    position_ += expected.size();
  }

  void whitespace() {
    while (position_ < source_.size()) {
      const char character = source_[position_];
      if (character == ' ' || character == '\t' || character == '\n' || character == '\r') {
        position_ += 1;
      } else {
        break;
      }
    }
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
    throw JsonParseError(message + " at JSON byte " + std::to_string(position_));
  }

  std::string_view source_;
  std::size_t position_ = 0;
};

void write_string(std::string& output, const std::string& value) {
  static constexpr char kHexDigits[] = "0123456789abcdef";
  output.push_back('"');
  for (const unsigned char character : value) {
    switch (character) {
      case '"': output += "\\\""; break;
      case '\\': output += "\\\\"; break;
      case '\b': output += "\\b"; break;
      case '\f': output += "\\f"; break;
      case '\n': output += "\\n"; break;
      case '\r': output += "\\r"; break;
      case '\t': output += "\\t"; break;
      default:
        if (character < 0x20u) {
          output += "\\u00";
          output.push_back(kHexDigits[(character >> 4) & 0x0fu]);
          output.push_back(kHexDigits[character & 0x0fu]);
        } else {
          output.push_back(static_cast<char>(character));
        }
    }
  }
  output.push_back('"');
}

void write_value(std::string& output, const JsonValue& value) {
  switch (value.type()) {
    case JsonValue::Type::Null: output += "null"; return;
    case JsonValue::Type::Boolean: output += value.as_boolean() ? "true" : "false"; return;
    case JsonValue::Type::Number: output += number_text(value.as_number()); return;
    case JsonValue::Type::String: write_string(output, value.as_string()); return;
    case JsonValue::Type::Array: {
      output.push_back('[');
      const auto& array = value.as_array();
      for (std::size_t index = 0; index < array.size(); ++index) {
        if (index != 0) output.push_back(',');
        write_value(output, array[index]);
      }
      output.push_back(']');
      return;
    }
    case JsonValue::Type::Object: {
      output.push_back('{');
      bool first = true;
      for (const auto& [name, member] : value.as_object().entries()) {
        if (!first) output.push_back(',');
        first = false;
        write_string(output, name);
        output.push_back(':');
        write_value(output, member);
      }
      output.push_back('}');
      return;
    }
  }
}

}  // namespace

void JsonObject::set(std::string key, JsonValue value) {
  const auto found = index_.find(key);
  if (found != index_.end()) {
    entries_[found->second].second = std::move(value);
    return;
  }
  index_.emplace(key, entries_.size());
  entries_.emplace_back(std::move(key), std::move(value));
}

const JsonValue* JsonObject::find(std::string_view key) const {
  const auto found = index_.find(key);
  if (found == index_.end()) return nullptr;
  return &entries_[found->second].second;
}

bool JsonObject::contains(std::string_view key) const {
  return index_.find(key) != index_.end();
}

bool JsonValue::as_boolean() const {
  if (type_ != Type::Boolean) throw std::runtime_error("value is not a JSON boolean");
  return boolean_;
}

double JsonValue::as_number() const {
  if (type_ != Type::Number) throw std::runtime_error("value is not a JSON number");
  return number_;
}

const std::string& JsonValue::as_string() const {
  if (type_ != Type::String) throw std::runtime_error("value is not a JSON string");
  return string_;
}

const JsonValue::Array& JsonValue::as_array() const {
  if (type_ != Type::Array) throw std::runtime_error("value is not a JSON array");
  return array_;
}

JsonValue::Array& JsonValue::as_array() {
  if (type_ != Type::Array) throw std::runtime_error("value is not a JSON array");
  return array_;
}

const JsonObject& JsonValue::as_object() const {
  if (type_ != Type::Object) throw std::runtime_error("value is not a JSON object");
  return object_;
}

JsonObject& JsonValue::as_object() {
  if (type_ != Type::Object) throw std::runtime_error("value is not a JSON object");
  return object_;
}

bool JsonValue::operator==(const JsonValue& other) const {
  if (type_ != other.type_) return false;
  switch (type_) {
    case Type::Null: return true;
    case Type::Boolean: return boolean_ == other.boolean_;
    case Type::Number:
      return number_ == other.number_ || (std::isnan(number_) && std::isnan(other.number_));
    case Type::String: return string_ == other.string_;
    case Type::Array: {
      if (array_.size() != other.array_.size()) return false;
      for (std::size_t index = 0; index < array_.size(); ++index) {
        if (!(array_[index] == other.array_[index])) return false;
      }
      return true;
    }
    case Type::Object: {
      if (object_.size() != other.object_.size()) return false;
      for (const auto& [name, member] : object_.entries()) {
        const JsonValue* candidate = other.object_.find(name);
        if (candidate == nullptr || !(member == *candidate)) return false;
      }
      return true;
    }
  }
  return false;
}

JsonValue parse_ordered_json(std::string_view source) {
  return OrderedJsonParser(source).parse();
}

std::string stringify_ordered_json(const JsonValue& value) {
  std::string output;
  write_value(output, value);
  return output;
}

std::string number_text(double value) {
  if (std::isnan(value) || std::isinf(value)) return "null";
  if (value == 0.0) return "0";
  if (value == std::rint(value) && std::abs(value) < 9.007199254740992e15) {
    return std::to_string(static_cast<long long>(value));
  }
  std::array<char, 64> buffer{};
  const auto result = std::to_chars(buffer.data(), buffer.data() + buffer.size(), value);
  if (result.ec != std::errc{}) {
    std::array<char, 32> fallback{};
    std::snprintf(fallback.data(), fallback.size(), "%.17g", value);
    return std::string(fallback.data());
  }
  return std::string(buffer.data(), result.ptr);
}

}  // namespace sda::graph
