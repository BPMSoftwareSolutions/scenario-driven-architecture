#include "artifact_store_provider.hpp"

#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <cctype>
#include <cerrno>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <string>
#include <vector>

#include "platform/sha256.hpp"

namespace sda::graph {
namespace {

using sda::platform::sha256_hex;

[[noreturn]] void refuse(const std::string& code) { throw ArtifactStoreError(code); }

const JsonValue* member(const JsonValue& value, const std::string& name) {
  if (!value.is_object()) return nullptr;
  return value.as_object().find(name);
}

std::string utf8_digest(const std::string& content) {
  return sha256_hex(std::string_view(content));
}

std::string bytes_digest(const std::vector<char>& bytes) {
  return sha256_hex(std::string_view(bytes.data(), bytes.size()));
}

bool all_digits(const std::string& text) {
  if (text.empty()) return false;
  return std::all_of(text.begin(), text.end(),
                     [](char value) { return value >= '0' && value <= '9'; });
}

std::vector<std::string> path_segments(const std::string& declared_path) {
  std::vector<std::string> segments;
  if (declared_path.empty()) return segments;
  const bool absolute = declared_path.front() == '/';
  const std::string body = absolute ? declared_path.substr(1) : declared_path;
  const char separator = absolute ? '/' : '.';
  std::string current;
  for (const char character : body) {
    if (character == separator) {
      if (!current.empty()) segments.push_back(current);
      current.clear();
    } else {
      current.push_back(character);
    }
  }
  if (!current.empty()) segments.push_back(current);
  return segments;
}

std::vector<std::string> split_slashes(const std::string& text) {
  std::vector<std::string> segments;
  std::string current;
  for (const char character : text) {
    if (character == '/') {
      if (!current.empty()) segments.push_back(current);
      current.clear();
    } else {
      current.push_back(character);
    }
  }
  if (!current.empty()) segments.push_back(current);
  return segments;
}

std::string unescape_segment(const std::string& segment) {
  std::string result;
  result.reserve(segment.size());
  for (std::size_t index = 0; index < segment.size(); ++index) {
    if (segment[index] == '~' && index + 1 < segment.size()) {
      if (segment[index + 1] == '1') {
        result.push_back('/');
        index += 1;
        continue;
      }
      if (segment[index + 1] == '0') {
        result.push_back('~');
        index += 1;
        continue;
      }
    }
    result.push_back(segment[index]);
  }
  return result;
}

const JsonValue* value_at_path(const JsonValue& value, const std::string& declared_path) {
  const JsonValue* current = &value;
  for (const std::string& raw : path_segments(declared_path)) {
    const std::string segment = unescape_segment(raw);
    if (current->is_array() && all_digits(segment)) {
      const std::size_t index = static_cast<std::size_t>(std::stoull(segment));
      if (index >= current->as_array().size()) return nullptr;
      current = &current->as_array()[index];
    } else if (current->is_object()) {
      const JsonValue* found = current->as_object().find(segment);
      if (found == nullptr) return nullptr;
      current = found;
    } else {
      return nullptr;
    }
  }
  return current;
}

JsonValue* value_at_path_mutable(JsonValue& value, const std::string& declared_path) {
  JsonValue* current = &value;
  for (const std::string& raw : path_segments(declared_path)) {
    const std::string segment = unescape_segment(raw);
    if (current->is_array() && all_digits(segment)) {
      const std::size_t index = static_cast<std::size_t>(std::stoull(segment));
      if (index >= current->as_array().size()) return nullptr;
      current = &current->as_array()[index];
    } else if (current->is_object()) {
      JsonValue* found = nullptr;
      for (auto& entry : current->as_object().entries()) {
        if (entry.first == segment) {
          found = &entry.second;
          break;
        }
      }
      if (found == nullptr) return nullptr;
      current = found;
    } else {
      return nullptr;
    }
  }
  return current;
}

bool is_absolute_path(const std::string& value) {
  if (value.empty()) return false;
  if (value.front() == '/' || value.front() == '\\') return true;
  return value.size() >= 2 && std::isalpha(static_cast<unsigned char>(value.front())) != 0 &&
         value[1] == ':';
}

std::string percent_decode(const std::string& value) {
  std::string result;
  result.reserve(value.size());
  for (std::size_t index = 0; index < value.size(); ++index) {
    if (value[index] == '%' && index + 2 < value.size()) {
      const auto digit = [](char character) -> int {
        if (character >= '0' && character <= '9') return character - '0';
        if (character >= 'a' && character <= 'f') return character - 'a' + 10;
        if (character >= 'A' && character <= 'F') return character - 'A' + 10;
        return -1;
      };
      const int high = digit(value[index + 1]);
      const int low = digit(value[index + 2]);
      if (high >= 0 && low >= 0) {
        result.push_back(static_cast<char>(high * 16 + low));
        index += 2;
        continue;
      }
    }
    result.push_back(value[index]);
  }
  return result;
}

std::string file_path(const std::string& reference) {
  const std::string prefix = "file:";
  if (reference.compare(0, prefix.size(), prefix) != 0) return reference;
  std::string rest = reference.substr(prefix.size());
  if (rest.rfind("//", 0) == 0) {
    rest = rest.substr(2);
    const std::size_t slash = rest.find('/');
    rest = slash == std::string::npos ? std::string() : rest.substr(slash);
  }
  return percent_decode(rest);
}

std::string basename(const std::string& name) {
  const std::size_t slash = name.find_last_of('/');
  return slash == std::string::npos ? name : name.substr(slash + 1);
}

bool path_is_symlink(const std::string& path) {
  std::error_code error;
  return std::filesystem::is_symlink(std::filesystem::path(path), error);
}

bool path_exists(const std::string& path) {
  std::error_code error;
  return std::filesystem::exists(std::filesystem::path(path), error);
}

bool path_is_directory(const std::string& path) {
  std::error_code error;
  return std::filesystem::is_directory(std::filesystem::path(path), error);
}

bool path_is_regular_file(const std::string& path) {
  std::error_code error;
  return std::filesystem::is_regular_file(std::filesystem::path(path), error);
}

std::string read_text_file(const std::string& path, bool& ok) {
  std::ifstream stream(path, std::ios::binary);
  if (!stream) {
    ok = false;
    return std::string();
  }
  std::ostringstream buffer;
  buffer << stream.rdbuf();
  ok = true;
  return buffer.str();
}

std::string clean_path(const std::filesystem::path& path) {
  return path.lexically_normal().generic_string();
}

std::string resolve_test_artifact_root(const JsonValue& test_artifact_context) {
  const JsonValue* execution = member(test_artifact_context, "testExecution");
  if (execution == nullptr || !execution->is_boolean() || !execution->as_boolean()) {
    refuse("TEST_ARTIFACT_ROOT_CONTEXT_INVALID");
  }
  const JsonValue* root_value = member(test_artifact_context, "testArtifactRoot");
  const JsonValue* marker_value = member(test_artifact_context, "testArtifactRootMarker");
  if (root_value == nullptr || marker_value == nullptr || !root_value->is_string() ||
      !marker_value->is_string()) {
    refuse("TEST_ARTIFACT_ROOT_INVALID");
  }
  const std::string root = root_value->as_string();
  const std::string expected_marker = marker_value->as_string();
  if (!is_absolute_path(root) || !path_is_directory(root) || path_is_symlink(root)) {
    refuse("TEST_ARTIFACT_ROOT_INVALID");
  }
  const std::string marker_path =
      (std::filesystem::path(root) / ".sda-test-artifact-root.json").generic_string();
  if (!path_is_regular_file(marker_path) || path_is_symlink(marker_path)) {
    refuse("TEST_ARTIFACT_ROOT_NOT_OWNED");
  }
  bool read_ok = false;
  const std::string marker_text = read_text_file(marker_path, read_ok);
  if (!read_ok) refuse("TEST_ARTIFACT_ROOT_NOT_OWNED");
  JsonValue document;
  try {
    document = parse_ordered_json(marker_text);
  } catch (...) {
    refuse("TEST_ARTIFACT_ROOT_NOT_OWNED");
  }
  const JsonValue* marker = member(document, "marker");
  const JsonValue* document_root = member(document, "root");
  if (marker == nullptr || document_root == nullptr || !marker->is_string() ||
      !document_root->is_string() || marker->as_string() != expected_marker ||
      document_root->as_string() != root) {
    refuse("TEST_ARTIFACT_ROOT_NOT_OWNED");
  }
  std::error_code error;
  const auto canonical = std::filesystem::canonical(std::filesystem::path(root), error);
  if (error) refuse("TEST_ARTIFACT_ROOT_NOT_OWNED");
  return canonical.generic_string();
}

int hex_value(char character) {
  if (character >= '0' && character <= '9') return character - '0';
  if (character >= 'a' && character <= 'f') return character - 'a' + 10;
  if (character >= 'A' && character <= 'F') return character - 'A' + 10;
  return -1;
}

int base64_value(char character) {
  if (character >= 'A' && character <= 'Z') return character - 'A';
  if (character >= 'a' && character <= 'z') return character - 'a' + 26;
  if (character >= '0' && character <= '9') return character - '0' + 52;
  if (character == '+') return 62;
  if (character == '/') return 63;
  return -1;
}

std::vector<char> encode_content(const std::string& content, const std::string& encoding) {
  std::vector<char> bytes;
  if (encoding.empty() || encoding == "utf-8" || encoding == "utf8") {
    bytes.assign(content.begin(), content.end());
    return bytes;
  }
  if (encoding == "base64") {
    int accumulator = 0;
    int bits = 0;
    for (const char character : content) {
      if (character == '=' || character == '\n' || character == '\r' || character == ' ' ||
          character == '\t') {
        continue;
      }
      const int value = base64_value(character);
      if (value < 0) refuse("ARTIFACT_CONTENT_ENCODING_INVALID: " + encoding);
      accumulator = (accumulator << 6) | value;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        bytes.push_back(static_cast<char>((accumulator >> bits) & 0xff));
      }
    }
    return bytes;
  }
  if (encoding == "hex") {
    if (content.size() % 2 != 0) refuse("ARTIFACT_CONTENT_ENCODING_INVALID: " + encoding);
    for (std::size_t index = 0; index < content.size(); index += 2) {
      const int high = hex_value(content[index]);
      const int low = hex_value(content[index + 1]);
      if (high < 0 || low < 0) refuse("ARTIFACT_CONTENT_ENCODING_INVALID: " + encoding);
      bytes.push_back(static_cast<char>(high * 16 + low));
    }
    return bytes;
  }
  refuse("ARTIFACT_CONTENT_ENCODING_INVALID: " + encoding);
}

void write_atomic(const std::string& directory, const std::string& destination,
                  const std::string& logical_name, const std::vector<char>& bytes) {
  const std::filesystem::path template_path =
      std::filesystem::path(directory) / (logical_name + ".tmpXXXXXX");
  std::string mutable_template = template_path.generic_string();
  std::vector<char> buffer(mutable_template.begin(), mutable_template.end());
  buffer.push_back('\0');
  const int descriptor = mkstemp(buffer.data());
  if (descriptor < 0) {
    refuse("MISSING_SDA_PLATFORM_CAPABILITY: atomic artifact replacement is not supported.");
  }
  const std::string temporary(buffer.data());
  std::size_t written = 0;
  bool failed = false;
  while (written < bytes.size()) {
    const ssize_t count = ::write(descriptor, bytes.data() + written, bytes.size() - written);
    if (count <= 0) {
      if (errno == EINTR) continue;
      failed = true;
      break;
    }
    written += static_cast<std::size_t>(count);
  }
  if (::close(descriptor) != 0) failed = true;
  if (!failed && std::rename(temporary.c_str(), destination.c_str()) != 0) failed = true;
  if (failed) {
    std::error_code ignored;
    std::filesystem::remove(temporary, ignored);
    refuse("MISSING_SDA_PLATFORM_CAPABILITY: atomic artifact replacement is not supported.");
  }
}

}  // namespace

JsonValue store_artifact(const JsonValue& configuration, const JsonValue& input,
                         const JsonValue& context, const std::string& binding_url,
                         std::optional<JsonValue> test_artifact_context) {
  const JsonValue* content_path = member(configuration, "contentPath");
  const std::string path_text =
      (content_path != nullptr && content_path->is_string()) ? content_path->as_string()
                                                             : std::string();
  const JsonValue* content = value_at_path(input, path_text);
  if (content == nullptr || !content->is_string()) refuse("ARTIFACT_CONTENT_MISSING");
  const std::string content_text = content->as_string();

  const JsonValue* encoding_value = member(configuration, "encoding");
  const std::string encoding =
      (encoding_value != nullptr && encoding_value->is_string() &&
       !encoding_value->as_string().empty())
          ? encoding_value->as_string()
          : "utf-8";
  const std::vector<char> content_bytes = encode_content(content_text, encoding);
  const std::string content_byte_digest = bytes_digest(content_bytes);

  std::optional<JsonValue> resolved_test_context = test_artifact_context;
  if (!resolved_test_context.has_value()) {
    const JsonValue* candidate = member(context, "testArtifactContext");
    if (candidate != nullptr && candidate->is_object()) resolved_test_context = *candidate;
  }

  std::string projected_root;
  if (!resolved_test_context.has_value()) {
    projected_root = std::filesystem::path(file_path(binding_url)).parent_path().generic_string();
  } else {
    projected_root = resolve_test_artifact_root(*resolved_test_context);
  }

  const JsonValue* dynamic_directory = nullptr;
  const JsonValue* directory_path_value = member(configuration, "directoryPath");
  if (directory_path_value != nullptr && directory_path_value->is_string()) {
    dynamic_directory = value_at_path(input, directory_path_value->as_string());
  }
  const JsonValue* declared_value = member(configuration, "directory");
  if (declared_value == nullptr && dynamic_directory != nullptr) declared_value = dynamic_directory;
  if (declared_value == nullptr || !declared_value->is_string() ||
      declared_value->as_string().empty() || is_absolute_path(declared_value->as_string())) {
    refuse("ARTIFACT_DIRECTORY_INVALID");
  }
  std::string declared_directory = declared_value->as_string();
  std::replace(declared_directory.begin(), declared_directory.end(), '\\', '/');

  const std::filesystem::path root_path = std::filesystem::path(projected_root).lexically_normal();
  const std::filesystem::path resolved_directory =
      (root_path / declared_directory).lexically_normal();
  const std::string directory = clean_path(resolved_directory);
  const std::string root = clean_path(root_path);
  if ((directory + "/").compare(0, root.size() + 1, root + "/") != 0) {
    refuse("MISSING_SDA_PLATFORM_CAPABILITY: artifact directory escapes the projected workspace.");
  }

  std::vector<std::string> segments;
  for (const std::string& segment : split_slashes(declared_directory)) {
    const std::string decoded = unescape_segment(segment);
    if (decoded == "." || decoded == "..") refuse("ARTIFACT_DIRECTORY_INVALID");
    segments.push_back(decoded);
  }
  if (path_is_symlink(directory)) refuse("ARTIFACT_DIRECTORY_SYMLINK_REJECTED");
  std::string cursor = root;
  for (const std::string& segment : segments) {
    cursor = (std::filesystem::path(cursor) / segment).generic_string();
    if (path_is_symlink(cursor)) refuse("ARTIFACT_DIRECTORY_SYMBOLIC_LINK_REJECTED");
  }
  {
    std::error_code error;
    std::filesystem::create_directories(std::filesystem::path(directory), error);
    if (error) refuse(error.message());
  }

  const JsonValue* dynamic_name = nullptr;
  const JsonValue* logical_name_path = member(configuration, "logicalNamePath");
  if (logical_name_path != nullptr && logical_name_path->is_string()) {
    dynamic_name = value_at_path(input, logical_name_path->as_string());
  }
  const JsonValue* suffix_value = member(configuration, "logicalNameSuffix");
  const std::string suffix = (suffix_value != nullptr && suffix_value->is_string())
                                 ? suffix_value->as_string()
                                 : std::string();
  const JsonValue* from_sha = member(configuration, "logicalNameFromContentSha256");
  std::string logical_name;
  bool logical_name_set = false;
  if (from_sha != nullptr && from_sha->is_boolean() && from_sha->as_boolean()) {
    logical_name = content_byte_digest + suffix;
    logical_name_set = true;
  } else {
    const JsonValue* declared_name = member(configuration, "logicalName");
    if (declared_name != nullptr && declared_name->is_string()) {
      logical_name = declared_name->as_string();
      logical_name_set = true;
    } else if (dynamic_name != nullptr && dynamic_name->is_string()) {
      logical_name = dynamic_name->as_string() + suffix;
      logical_name_set = true;
    }
  }
  if (!logical_name_set || logical_name.empty() || logical_name != basename(logical_name)) {
    refuse("ARTIFACT_LOGICAL_NAME_INVALID");
  }

  const std::string destination =
      (std::filesystem::path(directory) / logical_name).generic_string();
  if (path_is_symlink(destination)) refuse("ARTIFACT_DESTINATION_SYMBOLIC_LINK_REJECTED");
  const JsonValue* policy = member(configuration, "existingDestinationPolicy");
  if (policy != nullptr && policy->is_string() && policy->as_string() == "reject" &&
      path_exists(destination)) {
    refuse("ARTIFACT_DESTINATION_EXISTS");
  }
  write_atomic(directory, destination, logical_name, content_bytes);

  JsonValue result = input;
  const JsonValue* target_path_value = member(configuration, "targetPath");
  const std::string target_path = (target_path_value != nullptr && target_path_value->is_string())
                                      ? target_path_value->as_string()
                                      : std::string();
  JsonValue* target = value_at_path_mutable(result, target_path);
  if (target == nullptr || !target->is_object()) refuse("ARTIFACT_REFERENCE_TARGET_MISSING");
  const JsonValue* root_execution_id = member(context, "rootExecutionId");
  target->as_object().set("path", JsonValue(destination));
  target->as_object().set("sha256", JsonValue(utf8_digest(content_text)));
  target->as_object().set("byteSha256", JsonValue("sha256:" + content_byte_digest));
  target->as_object().set("byteLength", JsonValue(static_cast<double>(content_bytes.size())));
  target->as_object().set("rootExecutionId",
                          root_execution_id != nullptr ? *root_execution_id : JsonValue());
  return result;
}

}  // namespace sda::graph
