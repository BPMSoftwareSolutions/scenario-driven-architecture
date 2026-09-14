#include "governed_effect_ports.hpp"

#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>

#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdlib>
#include <iostream>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace {

using sda::graph::bind_external_credential_reference;
using sda::graph::ExecutionContext;
using sda::graph::GovernedEffectContext;
using sda::graph::JsonObject;
using sda::graph::JsonValue;
using sda::graph::observe_governed_http_exchange;
using sda::graph::parse_ordered_json;
using sda::graph::stringify_ordered_json;

const std::string kSecret = "governed-test-secret-never-testimony";
const std::string kDigest = "sha256:" + std::string(64, 'a');

int g_failures = 0;

void check(bool condition, const std::string& message) {
  if (!condition) {
    std::cerr << "FAIL: " << message << '\n';
    g_failures += 1;
  }
}

std::string lower_ascii(std::string value) {
  for (char& character : value) {
    if (character >= 'A' && character <= 'Z') character = static_cast<char>(character - 'A' + 'a');
  }
  return value;
}

std::string trim(const std::string& value) {
  const auto first = value.find_first_not_of(" \t");
  if (first == std::string::npos) return "";
  const auto last = value.find_last_not_of(" \t");
  return value.substr(first, last - first + 1);
}

std::string field_string(const JsonObject& object, const std::string& key) {
  const JsonValue* value = object.find(key);
  if (value == nullptr || !value->is_string()) return "";
  return value->as_string();
}

bool field_is_null(const JsonObject& object, const std::string& key) {
  const JsonValue* value = object.find(key);
  return value == nullptr || value->is_null();
}

std::string base64_encode(const std::string& input) {
  static constexpr char kTable[] =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string output;
  std::size_t position = 0;
  while (position + 3 <= input.size()) {
    const unsigned value = (static_cast<unsigned char>(input[position]) << 16) |
                           (static_cast<unsigned char>(input[position + 1]) << 8) |
                           static_cast<unsigned char>(input[position + 2]);
    output.push_back(kTable[(value >> 18) & 0x3f]);
    output.push_back(kTable[(value >> 12) & 0x3f]);
    output.push_back(kTable[(value >> 6) & 0x3f]);
    output.push_back(kTable[value & 0x3f]);
    position += 3;
  }
  if (position + 1 == input.size()) {
    const unsigned value = static_cast<unsigned char>(input[position]) << 16;
    output.push_back(kTable[(value >> 18) & 0x3f]);
    output.push_back(kTable[(value >> 12) & 0x3f]);
    output.push_back('=');
    output.push_back('=');
  } else if (position + 2 == input.size()) {
    const unsigned value = (static_cast<unsigned char>(input[position]) << 16) |
                           (static_cast<unsigned char>(input[position + 1]) << 8);
    output.push_back(kTable[(value >> 18) & 0x3f]);
    output.push_back(kTable[(value >> 12) & 0x3f]);
    output.push_back(kTable[(value >> 6) & 0x3f]);
    output.push_back('=');
  }
  return output;
}

class LoopbackHttpServer {
 public:
  struct Observation {
    std::string method;
    std::string path;
    std::string credential;
    std::string body;
  };

  LoopbackHttpServer() { start(); }
  ~LoopbackHttpServer() { stop(); }

  int port() const { return port_; }

  std::vector<Observation> observations() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return observations_;
  }

 private:
  void start() {
    const int descriptor = ::socket(AF_INET, SOCK_STREAM, 0);
    int reuse = 1;
    ::setsockopt(descriptor, SOL_SOCKET, SO_REUSEADDR, &reuse, sizeof(reuse));
    sockaddr_in address{};
    address.sin_family = AF_INET;
    address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    address.sin_port = 0;
    ::bind(descriptor, reinterpret_cast<sockaddr*>(&address), sizeof(address));
    ::listen(descriptor, 16);
    socklen_t length = sizeof(address);
    ::getsockname(descriptor, reinterpret_cast<sockaddr*>(&address), &length);
    port_ = ntohs(address.sin_port);
    listen_fd_ = descriptor;
    thread_ = std::thread([this]() { serve(); });
  }

  void stop() {
    running_.store(false);
    if (listen_fd_ >= 0) ::shutdown(listen_fd_, SHUT_RDWR);
    if (thread_.joinable()) thread_.join();
    if (listen_fd_ >= 0) {
      ::close(listen_fd_);
      listen_fd_ = -1;
    }
  }

  void serve() {
    while (running_.load()) {
      const int client = ::accept(listen_fd_, nullptr, nullptr);
      if (client < 0) break;
      handle(client);
      ::close(client);
    }
  }

  void handle(int client) {
    std::string request;
    char buffer[4096];
    std::size_t terminator = std::string::npos;
    while (terminator == std::string::npos) {
      const ssize_t received = ::recv(client, buffer, sizeof(buffer), 0);
      if (received <= 0) return;
      request.append(buffer, static_cast<std::size_t>(received));
      terminator = request.find("\r\n\r\n");
    }
    const std::size_t body_start = terminator + 4;

    const auto first_line_end = request.find("\r\n");
    const std::string request_line = request.substr(0, first_line_end);
    const auto first_space = request_line.find(' ');
    const auto second_space = request_line.find(' ', first_space + 1);
    std::string method = request_line.substr(0, first_space);
    std::string path = request_line.substr(first_space + 1, second_space - first_space - 1);

    long long content_length = 0;
    std::string credential;
    std::size_t position = first_line_end + 2;
    while (position < terminator) {
      const auto next = request.find("\r\n", position);
      if (next == std::string::npos || next >= terminator) break;
      const std::string line = request.substr(position, next - position);
      const auto colon = line.find(':');
      if (colon != std::string::npos) {
        const std::string name = lower_ascii(trim(line.substr(0, colon)));
        const std::string value = trim(line.substr(colon + 1));
        if (name == "content-length") content_length = std::strtoll(value.c_str(), nullptr, 10);
        if (name == "x-test-api-key") credential = value;
      }
      position = next + 2;
    }

    std::string body = request.substr(body_start);
    while (static_cast<long long>(body.size()) < content_length) {
      const ssize_t received = ::recv(client, buffer, sizeof(buffer), 0);
      if (received <= 0) break;
      body.append(buffer, static_cast<std::size_t>(received));
    }

    {
      std::lock_guard<std::mutex> lock(mutex_);
      observations_.push_back(Observation{method, path, credential, body});
    }

    const std::string response_body =
        path == "/large" ? std::string(2048, 'x') : std::string("{\"accepted\":true}");
    std::string response = "HTTP/1.1 200 OK\r\n";
    response += "Content-Type: application/json\r\n";
    response += "X-Request-Id: request-1\r\n";
    response += "Set-Cookie: credential=" + kSecret + "\r\n";
    response += "Content-Length: " + std::to_string(response_body.size()) + "\r\n";
    response += "Connection: close\r\n\r\n";
    response += response_body;
    std::size_t sent = 0;
    while (sent < response.size()) {
      const ssize_t written = ::send(client, response.data() + sent, response.size() - sent, 0);
      if (written <= 0) break;
      sent += static_cast<std::size_t>(written);
    }
  }

  int listen_fd_ = -1;
  int port_ = 0;
  std::atomic<bool> running_{true};
  std::thread thread_;
  mutable std::mutex mutex_;
  std::vector<Observation> observations_;
};

GovernedEffectContext governed_context(const std::string& credential, bool loopback) {
  GovernedEffectContext context;
  context.credential_reader = [credential](const std::string&) { return credential; };
  context.random_id = []() { return std::string("fixed"); };
  context.now = []() { return std::chrono::system_clock::time_point{}; };
  context.allow_loopback_http_for_conformance = loopback;
  return context;
}

ExecutionContext execution(const std::string& cell_id) {
  ExecutionContext context{};
  context.graphId = "graph:governed-http-proof";
  context.cellId = cell_id;
  context.cellExecutionId = "execution:" + cell_id;
  context.rootExecutionId = "governed-http-proof.execution";
  return context;
}

JsonValue binding_request(const std::string& reference,
                          const std::string& capability = "execute-governed-model-invocation") {
  return parse_ordered_json(
      "{\"contractId\":\"bind-external-credential-reference-input.v1\",\"payload\":{"
      "\"credentialReference\":\"" +
      reference +
      "\",\"invocationIdentity\":\"invocation-proof-1\","
      "\"requestingCapabilityId\":\"" +
      capability +
      "\",\"endpointAuthorityDigest\":\"" +
      kDigest +
      "\",\"effectScope\":\"governed-model-invocation\"}}");
}

JsonValue credential_configuration() {
  return parse_ordered_json(
      "{\"credentialAuthorities\":[{\"referenceName\":\"TEST_GOVERNED_MODEL_KEY\","
      "\"source\":\"environment\","
      "\"requestingCapabilityIds\":[\"execute-governed-model-invocation\"],"
      "\"endpointAuthorityDigests\":[\"" +
      kDigest +
      "\"],\"effectScopes\":[\"governed-model-invocation\"],"
      "\"lifetimeMilliseconds\":60000,"
      "\"injectionRule\":{\"id\":\"test-header-key.v1\",\"headerName\":\"X-Test-Api-Key\"}}]}");
}

JsonValue http_configuration(const std::string& base_url) {
  return parse_ordered_json(
      "{\"endpointAuthorities\":[{\"endpointAuthorityDigest\":\"" + kDigest +
      "\",\"urlPrefixes\":[\"" + base_url +
      "/\"],\"methods\":[\"POST\"],"
      "\"allowedRequestHeaders\":[\"content-type\"],"
      "\"allowedResponseHeaders\":[\"content-type\",\"x-request-id\"]}],"
      "\"credentialInjectionRules\":[{\"id\":\"test-header-key.v1\","
      "\"headerName\":\"x-test-api-key\",\"valuePrefix\":\"Bearer \"}]}");
}

JsonValue exchange_request(const std::string& base_url, const std::string& binding_id,
                           const std::string& path = "/ok", int max_response_bytes = 4096,
                           const std::string& exchange_kind = "success") {
  return parse_ordered_json(
      "{\"contractId\":\"observe-governed-http-exchange-input.v1\",\"payload\":{"
      "\"exchangeKind\":\"" +
      exchange_kind +
      "\",\"invocationIdentity\":\"invocation-proof-1\","
      "\"endpointAuthorityDigest\":\"" +
      kDigest +
      "\",\"requestUrl\":\"" + base_url + path +
      "\",\"method\":\"POST\","
      "\"safeHeaders\":{\"content-type\":\"application/json\"},"
      "\"requestBodyText\":\"{\\\"prompt\\\":\\\"proof\\\"}\","
      "\"opaqueCredentialBinding\":{\"bindingId\":\"" +
      binding_id +
      "\",\"credentialInjectionRuleId\":\"test-header-key.v1\"},"
      "\"credentialInjectionRuleId\":\"test-header-key.v1\","
      "\"timeoutMilliseconds\":1000,\"maxResponseBytes\":" +
      std::to_string(max_response_bytes) +
      ",\"allowedResponseHeaders\":[\"content-type\",\"x-request-id\"],"
      "\"lineageId\":\"local-server-proof\"}}");
}

std::string bind_and_return_id(GovernedEffectContext& context) {
  JsonValue configuration = credential_configuration();
  JsonValue request = binding_request("TEST_GOVERNED_MODEL_KEY");
  const JsonObject evidence = bind_external_credential_reference(
      configuration.as_object(), request, execution("cell:credential"), context);
  check(field_string(evidence, "disposition") == "BOUND", "binding disposition is BOUND");
  return field_string(evidence, "opaqueBindingId");
}

void test_binding_mints_one_use_binding() {
  GovernedEffectContext context = governed_context(kSecret, false);
  JsonValue configuration = credential_configuration();
  JsonValue request = binding_request("TEST_GOVERNED_MODEL_KEY");
  const JsonObject evidence = bind_external_credential_reference(
      configuration.as_object(), request, execution("cell:credential"), context);

  check(field_string(evidence, "disposition") == "BOUND", "binding disposition");
  check(field_string(evidence, "credentialInjectionRuleId") == "test-header-key.v1", "binding rule id");
  const std::string binding_id = field_string(evidence, "opaqueBindingId");
  check(binding_id == "opaque-credential-binding:fixed", "binding id");
  check(context.credential_bindings.count(binding_id) == 1, "binding stored in context");
  if (context.credential_bindings.count(binding_id) == 1) {
    check(context.credential_bindings[binding_id].credential == kSecret, "binding credential");
  }
  check(stringify_ordered_json(JsonValue(evidence)).find(kSecret) == std::string::npos,
        "binding evidence must not disclose the credential");
}

void test_binding_rejects_identity_mismatch() {
  JsonValue configuration = credential_configuration();
  JsonValue request = binding_request("TEST_GOVERNED_MODEL_KEY", "some-other-capability");
  GovernedEffectContext context = governed_context(kSecret, false);
  const JsonObject evidence = bind_external_credential_reference(
      configuration.as_object(), request, execution("cell:credential"), context);
  check(field_string(evidence, "disposition") == "IDENTITY_MISMATCH", "identity mismatch disposition");
}

void test_binding_rejects_unauthorized_reference_without_reading() {
  int reads = 0;
  GovernedEffectContext context;
  context.credential_reader = [&reads](const std::string&) {
    reads += 1;
    return std::string(kSecret);
  };
  context.random_id = []() { return std::string("fixed"); };
  context.now = []() { return std::chrono::system_clock::time_point{}; };

  JsonValue configuration = credential_configuration();
  JsonValue request = binding_request("UNAUTHORIZED_KEY");
  const JsonObject evidence = bind_external_credential_reference(
      configuration.as_object(), request, execution("cell:credential"), context);
  check(field_string(evidence, "disposition") == "UNAUTHORIZED_REFERENCE", "unauthorized reference disposition");
  check(reads == 0, "an unauthorized reference must not be read");
}

void test_exchange_rejects_unadmitted_endpoint_without_network() {
  GovernedEffectContext context = governed_context(kSecret, true);
  JsonValue configuration = parse_ordered_json("{\"endpointAuthorities\":[]}");
  JsonValue payload = parse_ordered_json(
      "{\"requestUrl\":\"https://example.invalid/api\",\"method\":\"GET\","
      "\"endpointAuthorityDigest\":\"" +
      kDigest +
      "\",\"requestBodyText\":\"\",\"timeoutMilliseconds\":1000,\"maxResponseBytes\":1024,"
      "\"safeHeaders\":{},\"allowedResponseHeaders\":[]}");
  const JsonObject evidence = observe_governed_http_exchange(configuration.as_object(), payload,
                                                             execution("cell:exchange"), context);
  check(field_string(evidence, "disposition") == "rejected-endpoint", "unadmitted endpoint disposition");
  check(field_string(evidence, "reachedStage") == "endpoint-admission", "unadmitted endpoint stage");
  const JsonValue* count = evidence.find("exchangeCount");
  check(count != nullptr && count->is_number() && count->as_number() == 0.0,
        "unadmitted endpoint must not exchange");
}

void test_exchange_performs_one_bounded_loopback_exchange() {
  LoopbackHttpServer server;
  const std::string base_url = "http://127.0.0.1:" + std::to_string(server.port());
  GovernedEffectContext context = governed_context(kSecret, true);
  const std::string binding_id = bind_and_return_id(context);

  JsonValue configuration = http_configuration(base_url);
  JsonValue request = exchange_request(base_url, binding_id);
  const JsonObject evidence = observe_governed_http_exchange(configuration.as_object(), request,
                                                             execution("cell:exchange"), context);

  check(field_string(evidence, "disposition") == "completed", "exchange disposition");
  check(field_string(evidence, "transportDisposition") == "completed", "exchange transport disposition");
  const JsonValue* status = evidence.find("httpStatus");
  check(status != nullptr && status->is_number() && status->as_number() == 200.0, "exchange status");
  const JsonValue* count = evidence.find("exchangeCount");
  check(count != nullptr && count->is_number() && count->as_number() == 1.0, "exchange count");

  const auto observations = server.observations();
  check(observations.size() == 1, "server observed one request");
  if (observations.size() == 1) {
    check(observations[0].credential == "Bearer " + kSecret, "injected credential header");
    check(observations[0].body == "{\"prompt\":\"proof\"}", "request body");
  }

  const JsonValue* retained = evidence.find("allowedResponseHeaders");
  check(retained != nullptr && retained->is_object(), "retained headers object");
  if (retained != nullptr && retained->is_object()) {
    check(retained->as_object().contains("content-type"), "content-type retained");
    check(retained->as_object().contains("x-request-id"), "x-request-id retained");
    check(!retained->as_object().contains("set-cookie"), "disallowed header must not be retained");
  }
  check(field_string(evidence, "responseBodyBytes") == base64_encode("{\"accepted\":true}"),
        "response body bytes");
  check(stringify_ordered_json(JsonValue(evidence)).find(kSecret) == std::string::npos,
        "exchange evidence must not disclose the credential");
}

void test_exchange_rejects_oversized_response() {
  LoopbackHttpServer server;
  const std::string base_url = "http://127.0.0.1:" + std::to_string(server.port());
  GovernedEffectContext context = governed_context(kSecret, true);
  const std::string binding_id = bind_and_return_id(context);

  JsonValue configuration = http_configuration(base_url);
  JsonValue request = exchange_request(base_url, binding_id, "/large", 32, "oversized-response");
  const JsonObject evidence = observe_governed_http_exchange(configuration.as_object(), request,
                                                             execution("cell:exchange"), context);

  check(field_string(evidence, "disposition") == "oversized-response-rejected", "oversized disposition");
  check(field_string(evidence, "transportDisposition") == "oversized", "oversized transport disposition");
  check(field_is_null(evidence, "responseBodyBytes"), "oversized response must not retain a body");
}

void test_exchange_consumes_binding_once() {
  LoopbackHttpServer server;
  const std::string base_url = "http://127.0.0.1:" + std::to_string(server.port());
  GovernedEffectContext context = governed_context(kSecret, true);
  const std::string binding_id = bind_and_return_id(context);

  JsonValue configuration = http_configuration(base_url);
  JsonValue request = exchange_request(base_url, binding_id);
  const JsonObject first = observe_governed_http_exchange(configuration.as_object(), request,
                                                          execution("cell:exchange"), context);
  check(field_string(first, "disposition") == "completed", "first exchange disposition");

  const JsonObject replay = observe_governed_http_exchange(configuration.as_object(), request,
                                                           execution("cell:exchange"), context);
  check(field_string(replay, "disposition") == "rejected-credential", "replay disposition");
  const JsonValue* count = replay.find("exchangeCount");
  check(count != nullptr && count->is_number() && count->as_number() == 0.0,
        "replay must not exchange");
  check(server.observations().size() == 1, "server observed exactly one request");
}

}  // namespace

int main() {
  test_binding_mints_one_use_binding();
  test_binding_rejects_identity_mismatch();
  test_binding_rejects_unauthorized_reference_without_reading();
  test_exchange_rejects_unadmitted_endpoint_without_network();
  test_exchange_performs_one_bounded_loopback_exchange();
  test_exchange_rejects_oversized_response();
  test_exchange_consumes_binding_once();

  if (g_failures != 0) {
    std::cerr << "CPP GOVERNED EFFECT PORTS: failures " << g_failures << '\n';
    return 1;
  }
  std::cout << "CPP GOVERNED EFFECT PORTS: tests 7, pass 7, fail 0\n";
  return 0;
}
