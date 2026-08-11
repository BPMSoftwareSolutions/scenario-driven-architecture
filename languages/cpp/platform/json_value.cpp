#include "json_value.hpp"

#include <charconv>
#include <cctype>
#include <cstdint>
#include <fstream>
#include <iomanip>
#include <sstream>
#include <stdexcept>
#include <utility>

namespace sda::platform {
namespace {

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
      case '{': return parse_object();
      case '[': return parse_array();
      case '"': return parse_string();
      case 't': literal("true"); return true;
      case 'f': literal("false"); return false;
      case 'n': literal("null"); return nullptr;
      default:
        if (source_[position_] == '-' || std::isdigit(static_cast<unsigned char>(source_[position_]))) return parse_number();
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
      if (!result.emplace(std::move(name), parse_value()).second) fail("duplicate object member");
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
        case 'u': append_unicode_escape(result); break;
        default: fail("invalid string escape");
      }
    }
    fail("unterminated string");
  }

  void append_unicode_escape(std::string& target) {
    std::uint32_t codepoint = unicode_code_unit();
    if (codepoint >= 0xd800 && codepoint <= 0xdbff) {
      if (position_ + 2 > source_.size() || source_[position_] != '\\' || source_[position_ + 1] != 'u') fail("missing low unicode surrogate");
      position_ += 2;
      const auto low = unicode_code_unit();
      if (low < 0xdc00 || low > 0xdfff) fail("invalid low unicode surrogate");
      codepoint = 0x10000 + ((codepoint - 0xd800) << 10) + (low - 0xdc00);
    } else if (codepoint >= 0xdc00 && codepoint <= 0xdfff) {
      fail("unexpected low unicode surrogate");
    }
    append_utf8(target, codepoint);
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

  static void append_utf8(std::string& target, std::uint32_t value) {
    if (value <= 0x7f) target.push_back(static_cast<char>(value));
    else if (value <= 0x7ff) {
      target.push_back(static_cast<char>(0xc0 | (value >> 6)));
      target.push_back(static_cast<char>(0x80 | (value & 0x3f)));
    } else if (value <= 0xffff) {
      target.push_back(static_cast<char>(0xe0 | (value >> 12)));
      target.push_back(static_cast<char>(0x80 | ((value >> 6) & 0x3f)));
      target.push_back(static_cast<char>(0x80 | (value & 0x3f)));
    } else {
      target.push_back(static_cast<char>(0xf0 | (value >> 18)));
      target.push_back(static_cast<char>(0x80 | ((value >> 12) & 0x3f)));
      target.push_back(static_cast<char>(0x80 | ((value >> 6) & 0x3f)));
      target.push_back(static_cast<char>(0x80 | (value & 0x3f)));
    }
  }

  double parse_number() {
    const auto start = position_;
    consume('-');
    if (consume('0')) {
      if (position_ < source_.size() && std::isdigit(static_cast<unsigned char>(source_[position_]))) fail("leading zero in number");
    } else {
      digits();
    }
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

std::string escape_string(const std::string& value) {
  std::ostringstream output;
  output << '"';
  for (const unsigned char character : value) {
    switch (character) {
      case '"': output << "\\\""; break;
      case '\\': output << "\\\\"; break;
      case '\b': output << "\\b"; break;
      case '\f': output << "\\f"; break;
      case '\n': output << "\\n"; break;
      case '\r': output << "\\r"; break;
      case '\t': output << "\\t"; break;
      default:
        if (character < 0x20) output << "\\u" << std::hex << std::setw(4) << std::setfill('0') << static_cast<int>(character) << std::dec;
        else output << static_cast<char>(character);
    }
  }
  output << '"';
  return output.str();
}

std::string canonical_number(double value) {
  char buffer[64];
  const auto [end, error] = std::to_chars(std::begin(buffer), std::end(buffer), value, std::chars_format::general);
  if (error != std::errc{}) throw std::runtime_error("cannot canonicalize JSON number");
  return std::string(buffer, end);
}

}  // namespace

const JsonValue::Object& JsonValue::as_object(std::string_view label) const {
  const auto* result = std::get_if<Object>(&value);
  if (!result) throw std::runtime_error(std::string(label) + " must be a JSON object");
  return *result;
}

const JsonValue::Array& JsonValue::as_array(std::string_view label) const {
  const auto* result = std::get_if<Array>(&value);
  if (!result) throw std::runtime_error(std::string(label) + " must be a JSON array");
  return *result;
}

const std::string& JsonValue::as_string(std::string_view label) const {
  const auto* result = std::get_if<std::string>(&value);
  if (!result) throw std::runtime_error(std::string(label) + " must be a JSON string");
  return *result;
}

bool JsonValue::as_boolean(std::string_view label) const {
  const auto* result = std::get_if<bool>(&value);
  if (!result) throw std::runtime_error(std::string(label) + " must be a JSON boolean");
  return *result;
}

double JsonValue::as_number(std::string_view label) const {
  const auto* result = std::get_if<double>(&value);
  if (!result) throw std::runtime_error(std::string(label) + " must be a JSON number");
  return *result;
}

const JsonValue& JsonValue::member(const std::string& name) const {
  const auto& object = as_object();
  const auto found = object.find(name);
  if (found == object.end()) throw std::runtime_error("missing JSON member: " + name);
  return found->second;
}

const JsonValue* JsonValue::optional_member(const std::string& name) const {
  const auto& object = as_object();
  const auto found = object.find(name);
  return found == object.end() ? nullptr : &found->second;
}

JsonValue parse_json(std::string source) {
  return JsonParser(std::move(source)).parse();
}

JsonValue read_json(const std::filesystem::path& file) {
  std::ifstream stream(file, std::ios::binary);
  if (!stream) throw std::runtime_error("cannot read JSON document: " + file.string());
  std::ostringstream content;
  content << stream.rdbuf();
  return parse_json(content.str());
}

std::string canonicalize_json(const JsonValue& value) {
  if (std::holds_alternative<std::nullptr_t>(value.value)) return "null";
  if (const auto* boolean = std::get_if<bool>(&value.value)) return *boolean ? "true" : "false";
  if (const auto* number = std::get_if<double>(&value.value)) return canonical_number(*number);
  if (const auto* text = std::get_if<std::string>(&value.value)) return escape_string(*text);
  if (const auto* array = std::get_if<JsonValue::Array>(&value.value)) {
    std::string result = "[";
    for (std::size_t index = 0; index < array->size(); index += 1) {
      if (index) result += ',';
      result += canonicalize_json((*array)[index]);
    }
    return result + ']';
  }
  const auto& object = std::get<JsonValue::Object>(value.value);
  std::string result = "{";
  std::size_t index = 0;
  for (const auto& [name, item] : object) {
    if (index++) result += ',';
    result += escape_string(name) + ':' + canonicalize_json(item);
  }
  return result + '}';
}

}  // namespace sda::platform
