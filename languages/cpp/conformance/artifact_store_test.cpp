#include "graph/artifact_store_provider.hpp"
#include "graph/ordered_json.hpp"
#include "platform/sha256.hpp"

#include <unistd.h>

#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <functional>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {

using sda::graph::ArtifactStoreError;
using sda::graph::JsonObject;
using sda::graph::JsonValue;
using sda::graph::store_artifact;
using sda::platform::sha256_hex;

int g_failures = 0;
int g_total = 0;

void require(bool condition, const std::string& message) {
  if (!condition) throw std::runtime_error(message);
}

JsonValue object(std::initializer_list<JsonObject::Entry> entries) {
  JsonObject result;
  for (const auto& entry : entries) result.set(entry.first, entry.second);
  return JsonValue(std::move(result));
}

const JsonValue& field(const JsonValue& value, const std::string& name) {
  require(value.is_object(), "value is not an object");
  const JsonValue* found = value.as_object().find(name);
  require(found != nullptr, "missing field: " + name);
  return *found;
}

std::string write_text(const std::string& path, const std::string& content) {
  std::ofstream stream(path, std::ios::binary | std::ios::trunc);
  require(static_cast<bool>(stream), "cannot write " + path);
  stream.write(content.data(), static_cast<std::streamsize>(content.size()));
  return path;
}

std::string read_bytes(const std::string& path) {
  std::ifstream stream(path, std::ios::binary);
  require(static_cast<bool>(stream), "cannot read " + path);
  std::ostringstream buffer;
  buffer << stream.rdbuf();
  return buffer.str();
}

std::string make_temp_directory() {
  std::string pattern = (std::filesystem::temp_directory_path() / "sda-artifact-store-XXXXXX").string();
  std::vector<char> buffer(pattern.begin(), pattern.end());
  buffer.push_back('\0');
  require(mkdtemp(buffer.data()) != nullptr, "mkdtemp failed");
  return std::string(buffer.data());
}

struct OwnedRoot {
  std::string path;
  std::string marker;
};

int g_marker_counter = 0;

OwnedRoot make_owned_root() {
  OwnedRoot root;
  root.path = make_temp_directory();
  root.marker = "marker-" + std::to_string(getpid()) + "-" + std::to_string(g_marker_counter++);
  const std::string document =
      "{\"marker\":\"" + root.marker + "\",\"root\":\"" + root.path + "\"}";
  write_text((std::filesystem::path(root.path) / ".sda-test-artifact-root.json").string(), document);
  return root;
}

JsonValue test_context(const OwnedRoot& root) {
  return object({{"testExecution", true},
                 {"testArtifactRoot", root.path},
                 {"testArtifactRootMarker", root.marker}});
}

std::string base64_encode(const std::vector<unsigned char>& data) {
  static const char* kTable =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string output;
  int accumulator = 0;
  int bits = -6;
  for (const unsigned char byte : data) {
    accumulator = (accumulator << 8) + byte;
    bits += 8;
    while (bits >= 0) {
      output.push_back(kTable[(accumulator >> bits) & 0x3f]);
      bits -= 6;
    }
  }
  if (bits > -6) output.push_back(kTable[((accumulator << 8) >> (bits + 8)) & 0x3f]);
  while (output.size() % 4 != 0) output.push_back('=');
  return output;
}

std::string expect_error(const std::function<void()>& action) {
  try {
    action();
  } catch (const ArtifactStoreError& error) {
    return error.what();
  }
  throw std::runtime_error("expected ArtifactStoreError but none was thrown");
}

std::string canonical(const std::string& path) {
  return std::filesystem::canonical(std::filesystem::path(path)).generic_string();
}

void materializes_and_binds_a_reference() {
  const OwnedRoot root = make_owned_root();
  const JsonValue configuration = object({{"contentPath", "/payload/content"},
                                          {"targetPath", "/publicationReference"},
                                          {"directory", "artifacts"},
                                          {"logicalName", "artifact.json"}});
  const JsonValue input = object(
      {{"payload", object({{"content", "artifact-content"}})},
       {"publicationReference", object({})}});
  const JsonValue context = object(
      {{"rootExecutionId", "execution:artifact-store"}, {"testArtifactContext", test_context(root)}});
  const JsonValue result = store_artifact(configuration, input, context);
  const JsonValue& reference = field(result, "publicationReference");
  const std::string expected_path =
      (std::filesystem::path(canonical(root.path)) / "artifacts" / "artifact.json").generic_string();
  require(field(reference, "path").as_string() == expected_path, "path mismatch");
  require(read_bytes(expected_path) == "artifact-content", "stored bytes mismatch");
  const std::string expected = sha256_hex("artifact-content");
  require(expected == "e7ba55ec4b1cbb1e2a7f7c8a959e545f4db0230bf1e0a84396990601a1cd63ed",
          "fixture digest mismatch");
  require(field(reference, "sha256").as_string() == expected, "sha256 mismatch");
  require(field(reference, "byteSha256").as_string() == "sha256:" + expected, "byteSha256 mismatch");
  require(field(reference, "byteLength").as_number() == 16, "byteLength mismatch");
  require(field(reference, "rootExecutionId").as_string() == "execution:artifact-store",
          "rootExecutionId mismatch");
  std::filesystem::remove_all(root.path);
}

void base64_derives_byte_evidence() {
  const OwnedRoot root = make_owned_root();
  const std::vector<unsigned char> bytes = {0x40, 0x57, 0x6a, 0x77, 0x7c, 0x77, 0x6a, 0x57,
                                            0x40, 0x29, 0x16, 0x09, 0x04, 0x09, 0x16, 0x29};
  const std::string digest = sha256_hex(
      std::string(reinterpret_cast<const char*>(bytes.data()), bytes.size()));
  const JsonValue configuration = object({{"contentPath", "/content"},
                                          {"targetPath", "/reference"},
                                          {"directory", "artifacts"},
                                          {"logicalNameFromContentSha256", true},
                                          {"logicalNameSuffix", ".bin"},
                                          {"encoding", "base64"},
                                          {"existingDestinationPolicy", "reject"}});
  const JsonValue input =
      object({{"content", base64_encode(bytes)}, {"reference", object({})}});
  const JsonValue context = object(
      {{"rootExecutionId", "byte-proof"}, {"testArtifactContext", test_context(root)}});
  const JsonValue result = store_artifact(configuration, input, context);
  const JsonValue& reference = field(result, "reference");
  const std::string path = field(reference, "path").as_string();
  require(std::filesystem::path(path).filename().string() == digest + ".bin", "logical name mismatch");
  require(field(reference, "byteSha256").as_string() == "sha256:" + digest, "byteSha256 mismatch");
  require(field(reference, "byteLength").as_number() == 16, "byteLength mismatch");
  require(read_bytes(path) == std::string(reinterpret_cast<const char*>(bytes.data()), bytes.size()),
          "decoded bytes mismatch");
  std::filesystem::remove_all(root.path);
}

void projected_root_from_binding_url() {
  const std::string root = make_temp_directory();
  const JsonValue configuration = object({{"contentPath", "/content"},
                                          {"targetPath", "/reference"},
                                          {"directory", "artifacts"},
                                          {"logicalName", "artifact.json"}});
  const JsonValue input = object({{"content", "hello"}, {"reference", object({})}});
  const JsonValue context = object({{"rootExecutionId", "binding"}});
  const std::string binding = (std::filesystem::path(root) / "application-binding.json").string();
  const JsonValue result = store_artifact(configuration, input, context, binding);
  require(field(field(result, "reference"), "path").as_string() ==
              (std::filesystem::path(root) / "artifacts" / "artifact.json").generic_string(),
          "binding dirname root mismatch");

  const std::string url_root = make_temp_directory();
  const std::string url =
      "file://" + (std::filesystem::path(url_root) / "host.mjs").generic_string();
  const JsonValue url_result = store_artifact(configuration, input, context, url);
  require(field(field(url_result, "reference"), "path").as_string() ==
              (std::filesystem::path(url_root) / "artifacts" / "artifact.json").generic_string(),
          "file url root mismatch");
  std::filesystem::remove_all(root);
  std::filesystem::remove_all(url_root);
}

void rejects_existing_destination() {
  const OwnedRoot root = make_owned_root();
  const JsonValue configuration = object({{"contentPath", "/content"},
                                          {"targetPath", "/reference"},
                                          {"directory", "artifacts"},
                                          {"logicalName", "artifact.json"},
                                          {"existingDestinationPolicy", "reject"}});
  const JsonValue input = object({{"content", "x"}, {"reference", object({})}});
  const JsonValue context = object({{"testArtifactContext", test_context(root)}});
  store_artifact(configuration, input, context);
  const std::string error =
      expect_error([&]() { store_artifact(configuration, input, context); });
  require(error == "ARTIFACT_DESTINATION_EXISTS", "expected destination exists, got: " + error);
  std::filesystem::remove_all(root.path);
}

void rejects_directory_escape() {
  const OwnedRoot root = make_owned_root();
  const JsonValue configuration = object({{"contentPath", "/content"},
                                          {"targetPath", "/reference"},
                                          {"directory", "../escape"},
                                          {"logicalName", "artifact.json"}});
  const JsonValue input = object({{"content", "x"}, {"reference", object({})}});
  const std::string error = expect_error([&]() {
    store_artifact(configuration, input,
                   object({{"testArtifactContext", test_context(root)}}));
  });
  require(error == "MISSING_SDA_PLATFORM_CAPABILITY: artifact directory escapes the projected workspace.",
          "escape error mismatch: " + error);
  std::filesystem::remove_all(root.path);
}

void rejects_invalid_directory() {
  const OwnedRoot root = make_owned_root();
  const JsonValue configuration = object({{"contentPath", "/content"},
                                          {"targetPath", "/reference"},
                                          {"directory", "a/../b"},
                                          {"logicalName", "artifact.json"}});
  const JsonValue input = object({{"content", "x"}, {"reference", object({})}});
  const std::string error = expect_error([&]() {
    store_artifact(configuration, input,
                   object({{"testArtifactContext", test_context(root)}}));
  });
  require(error == "ARTIFACT_DIRECTORY_INVALID", "directory error mismatch: " + error);
  std::filesystem::remove_all(root.path);
}

void rejects_invalid_logical_name_and_target() {
  const OwnedRoot root = make_owned_root();
  const JsonValue input = object({{"content", "x"}, {"reference", object({})}});
  const JsonValue context = object({{"testArtifactContext", test_context(root)}});
  const std::string name_error = expect_error([&]() {
    store_artifact(object({{"contentPath", "/content"},
                           {"targetPath", "/reference"},
                           {"directory", "artifacts"},
                           {"logicalName", "nested/artifact.json"}}),
                   input, context);
  });
  require(name_error == "ARTIFACT_LOGICAL_NAME_INVALID", "logical name error mismatch: " + name_error);
  const std::string target_error = expect_error([&]() {
    store_artifact(object({{"contentPath", "/content"},
                           {"targetPath", "/absent"},
                           {"directory", "artifacts"},
                           {"logicalName", "artifact.json"}}),
                   input, context);
  });
  require(target_error == "ARTIFACT_REFERENCE_TARGET_MISSING", "target error mismatch: " + target_error);
  std::filesystem::remove_all(root.path);
}

void rejects_symbolic_link_directory() {
  const OwnedRoot root = make_owned_root();
  const std::string outside = make_temp_directory();
  const std::string link = (std::filesystem::path(root.path) / "linked").string();
  if (::symlink(outside.c_str(), link.c_str()) != 0) {
    std::filesystem::remove_all(root.path);
    std::filesystem::remove_all(outside);
    return;
  }
  const JsonValue configuration = object({{"contentPath", "/content"},
                                          {"targetPath", "/reference"},
                                          {"directory", "linked"},
                                          {"logicalName", "artifact.json"}});
  const JsonValue input = object({{"content", "{}"}, {"reference", object({})}});
  const std::string error = expect_error([&]() {
    store_artifact(configuration, input,
                   object({{"testArtifactContext", test_context(root)}}));
  });
  require(error == "ARTIFACT_DIRECTORY_SYMBOLIC_LINK_REJECTED" ||
              error == "ARTIFACT_DIRECTORY_SYMLINK_REJECTED",
          "symlink error mismatch: " + error);
  require(!std::filesystem::exists(std::filesystem::path(outside) / "artifact.json"),
          "symlink escape wrote outside the root");
  std::filesystem::remove_all(root.path);
  std::filesystem::remove_all(outside);
}

void rejects_invalid_test_artifact_root() {
  const OwnedRoot root = make_owned_root();
  const JsonValue input = object({{"content", "x"}, {"reference", object({})}});
  const JsonValue configuration = object({{"contentPath", "/content"},
                                          {"targetPath", "/reference"},
                                          {"directory", "artifacts"},
                                          {"logicalName", "artifact.json"}});
  const std::string context_error = expect_error([&]() {
    store_artifact(configuration, input,
                   object({{"testArtifactContext", object({{"testExecution", false}})}}));
  });
  require(context_error == "TEST_ARTIFACT_ROOT_CONTEXT_INVALID", "context error mismatch: " + context_error);

  const std::string invalid_error = expect_error([&]() {
    store_artifact(configuration, input,
                   object({{"testArtifactContext",
                            object({{"testExecution", true},
                                    {"testArtifactRoot", "relative"},
                                    {"testArtifactRootMarker", "m"}})}}));
  });
  require(invalid_error == "TEST_ARTIFACT_ROOT_INVALID", "invalid error mismatch: " + invalid_error);

  const std::string not_owned_error = expect_error([&]() {
    store_artifact(configuration, input,
                   object({{"testArtifactContext",
                            object({{"testExecution", true},
                                    {"testArtifactRoot", root.path},
                                    {"testArtifactRootMarker", "wrong"}})}}));
  });
  require(not_owned_error == "TEST_ARTIFACT_ROOT_NOT_OWNED", "not owned error mismatch: " + not_owned_error);
  std::filesystem::remove_all(root.path);
}

void check(const std::string& name, const std::function<void()>& action) {
  g_total += 1;
  try {
    action();
    std::cout << "ok   " << name << "\n";
  } catch (const std::exception& error) {
    g_failures += 1;
    std::cout << "FAIL " << name << ": " << error.what() << "\n";
  }
}

}  // namespace

int main() {
  check("materializes and binds a reference", materializes_and_binds_a_reference);
  check("base64 derives byte evidence", base64_derives_byte_evidence);
  check("projected root from binding url", projected_root_from_binding_url);
  check("rejects existing destination", rejects_existing_destination);
  check("rejects directory escape", rejects_directory_escape);
  check("rejects invalid directory", rejects_invalid_directory);
  check("rejects invalid logical name and target", rejects_invalid_logical_name_and_target);
  check("rejects symbolic link directory", rejects_symbolic_link_directory);
  check("rejects invalid test artifact root", rejects_invalid_test_artifact_root);
  std::cout << "CPP ARTIFACT STORE: tests " << g_total << ", pass " << (g_total - g_failures)
            << ", fail " << g_failures << "\n";
  return g_failures == 0 ? 0 : 1;
}
