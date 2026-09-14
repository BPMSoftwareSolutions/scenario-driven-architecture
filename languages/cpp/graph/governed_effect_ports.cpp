#include "governed_effect_ports.hpp"

#include <arpa/inet.h>
#include <fcntl.h>
#include <netdb.h>
#include <netinet/in.h>
#include <poll.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

#include <algorithm>
#include <cerrno>
#include <cctype>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <map>
#include <optional>
#include <random>
#include <set>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "platform/sha256.hpp"

namespace sda::graph {
namespace {

using TimePoint = std::chrono::system_clock::time_point;

constexpr long long kDefaultCredentialLifetimeMilliseconds = 120000;
constexpr const char* kBindInputContract = "bind-external-credential-reference-input.v1";
constexpr const char* kObserveInputContract = "observe-governed-http-exchange-input.v1";
constexpr const char* kBindingEvidenceContract = "external-credential-binding-evidence.v1";
constexpr const char* kExchangeEvidenceContract = "governed-http-exchange-evidence.v1";
constexpr const char* kDefaultRootExecutionId = "platform-effect.execution";

std::string effect_error_code(const std::string& contract_id) {
  std::string result = contract_id;
  std::transform(result.begin(), result.end(), result.begin(),
                 [](unsigned char character) { return static_cast<char>(std::toupper(character)); });
  std::replace(result.begin(), result.end(), '-', '_');
  return result;
}

std::string lower_ascii(std::string value) {
  std::transform(value.begin(), value.end(), value.begin(),
                 [](unsigned char character) { return static_cast<char>(std::tolower(character)); });
  return value;
}

bool has_line_break(const std::string& value) {
  return value.find('\r') != std::string::npos || value.find('\n') != std::string::npos;
}

std::string trim(const std::string& value) {
  const auto first = value.find_first_not_of(" \t");
  if (first == std::string::npos) return "";
  const auto last = value.find_last_not_of(" \t");
  return value.substr(first, last - first + 1);
}

const std::string* string_member(const JsonObject& object, std::string_view key) {
  const JsonValue* value = object.find(key);
  if (value == nullptr || !value->is_string()) return nullptr;
  return &value->as_string();
}

std::string string_or(const JsonObject& object, std::string_view key, const std::string& fallback) {
  const std::string* value = string_member(object, key);
  return value == nullptr ? fallback : *value;
}

std::optional<long long> integer_member(const JsonObject& object, std::string_view key) {
  const JsonValue* value = object.find(key);
  if (value == nullptr || !value->is_number()) return std::nullopt;
  const double number = value->as_number();
  if (std::isnan(number) || std::isinf(number)) return std::nullopt;
  if (number != std::trunc(number)) return std::nullopt;
  if (number < -9.2233720368547758e18 || number > 9.2233720368547758e18) return std::nullopt;
  return static_cast<long long>(number);
}

bool array_contains_text(const JsonValue* value, const std::string& target) {
  if (value == nullptr || !value->is_array()) return false;
  for (const JsonValue& item : value->as_array()) {
    if (item.is_string() && item.as_string() == target) return true;
  }
  return false;
}

std::set<std::string> lower_text_set(const JsonValue* value) {
  std::set<std::string> result;
  if (value == nullptr || !value->is_array()) return result;
  for (const JsonValue& item : value->as_array()) {
    result.insert(lower_ascii(item.is_string() ? item.as_string() : std::string()));
  }
  return result;
}

long long now_milliseconds(const GovernedEffectContext& context) {
  const TimePoint moment = context.now ? context.now() : std::chrono::system_clock::now();
  return std::chrono::duration_cast<std::chrono::milliseconds>(moment.time_since_epoch()).count();
}

std::string format_timestamp(TimePoint moment) {
  const long long milliseconds =
      std::chrono::duration_cast<std::chrono::milliseconds>(moment.time_since_epoch()).count();
  long long seconds = milliseconds / 1000;
  long long remainder = milliseconds % 1000;
  if (remainder < 0) {
    remainder += 1000;
    seconds -= 1;
  }
  std::time_t clock = static_cast<std::time_t>(seconds);
  std::tm broken_down{};
  gmtime_r(&clock, &broken_down);
  char buffer[128];
  std::snprintf(buffer, sizeof(buffer), "%04d-%02d-%02dT%02d:%02d:%02d.%03lldZ",
                broken_down.tm_year + 1900, broken_down.tm_mon + 1, broken_down.tm_mday,
                broken_down.tm_hour, broken_down.tm_min, broken_down.tm_sec, remainder);
  return buffer;
}

std::string base64_encode(const std::string& input) {
  static constexpr char kTable[] =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string output;
  output.reserve((input.size() + 2) / 3 * 4);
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

std::string default_random_id() {
  std::random_device device;
  std::mt19937_64 generator(device() ^
                            static_cast<std::uint64_t>(
                                std::chrono::steady_clock::now().time_since_epoch().count()));
  std::uniform_int_distribution<int> distribution(0, 255);
  unsigned char bytes[16];
  for (unsigned char& byte : bytes) byte = static_cast<unsigned char>(distribution(generator));
  bytes[6] = static_cast<unsigned char>((bytes[6] & 0x0f) | 0x40);
  bytes[8] = static_cast<unsigned char>((bytes[8] & 0x3f) | 0x80);
  char buffer[40];
  std::snprintf(buffer, sizeof(buffer),
                "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
                bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
                bytes[8], bytes[9], bytes[10], bytes[11], bytes[12], bytes[13], bytes[14],
                bytes[15]);
  return buffer;
}

const JsonObject& unwrap_effect_payload(const JsonValue& input, const std::string& contract_id) {
  if (!input.is_object()) throw std::runtime_error(effect_error_code(contract_id) + "_REQUEST_REQUIRED");
  const JsonObject& object = input.as_object();
  const std::string* declared = string_member(object, "contractId");
  if (declared != nullptr && *declared == contract_id) {
    const JsonValue* payload = object.find("payload");
    if (payload == nullptr || !payload->is_object()) {
      throw std::runtime_error(effect_error_code(contract_id) + "_PAYLOAD_REQUIRED");
    }
    return payload->as_object();
  }
  return object;
}

std::string root_execution_id(const ExecutionContext& context) {
  return context.rootExecutionId.empty() ? std::string(kDefaultRootExecutionId)
                                         : context.rootExecutionId;
}

JsonValue effect_lineage(const JsonObject& payload, const ExecutionContext& context) {
  JsonValue::Array lineage;
  const JsonValue* declared = payload.find("effectLineage");
  if (declared != nullptr && declared->is_array()) lineage = declared->as_array();
  lineage.emplace_back(root_execution_id(context));
  return JsonValue(std::move(lineage));
}

JsonObject credential_binding_evidence(const JsonObject& payload, const ExecutionContext& context,
                                       const std::string& disposition,
                                       const std::string& opaque_binding_id = "none",
                                       const std::string& credential_injection_rule_id = "none",
                                       const std::string& detail = "") {
  JsonObject evidence;
  evidence.set("contractId", kBindingEvidenceContract);
  evidence.set("disposition", disposition);
  evidence.set("opaqueBindingId", opaque_binding_id);
  evidence.set("referenceName", string_or(payload, "credentialReference", "unavailable"));
  evidence.set("invocationIdentity", string_or(payload, "invocationIdentity", "unavailable"));
  evidence.set("requestingCapabilityId", string_or(payload, "requestingCapabilityId", "unavailable"));
  const JsonValue* digest = payload.find("endpointAuthorityDigest");
  evidence.set("endpointAuthorityDigest", digest == nullptr ? JsonValue() : *digest);
  evidence.set("credentialInjectionRuleId", credential_injection_rule_id);
  evidence.set("nonDisclosureVerified", true);
  evidence.set("detail", detail.empty() ? disposition : detail);
  evidence.set("effectLineage", effect_lineage(payload, context));
  return evidence;
}

struct ExchangeEvidenceValues {
  std::string disposition = "transport-failed";
  std::string transport_disposition = "denied";
  int http_status = 0;
  JsonValue allowed_response_headers = JsonValue(JsonObject{});
  long long bounded_bytes = 0;
  JsonValue request_body_hash;
  JsonValue response_body_hash;
  JsonValue response_body_bytes;
  std::string reached_stage = "admission";
  int exchange_count = 0;
};

JsonObject http_exchange_evidence(const JsonObject& payload, const ExecutionContext& context,
                                  TimePoint started_at, const GovernedEffectContext& effect_context,
                                  const ExchangeEvidenceValues& values) {
  const TimePoint completed_at =
      effect_context.now ? effect_context.now() : std::chrono::system_clock::now();
  long long duration =
      std::chrono::duration_cast<std::chrono::milliseconds>(completed_at - started_at).count();
  if (duration < 0) duration = 0;

  JsonObject timing;
  timing.set("startedAt", format_timestamp(started_at));
  timing.set("completedAt", format_timestamp(completed_at));
  timing.set("durationMilliseconds", JsonValue(duration));

  JsonObject evidence;
  evidence.set("contractId", kExchangeEvidenceContract);
  evidence.set("disposition", values.disposition);
  evidence.set("exchangeKind", string_or(payload, "exchangeKind", "transport-failure"));
  evidence.set("transportDisposition", values.transport_disposition);
  evidence.set("httpStatus", JsonValue(values.http_status));
  evidence.set("allowedResponseHeaders", values.allowed_response_headers);
  evidence.set("boundedBytes", JsonValue(values.bounded_bytes));
  evidence.set("requestBodyHash", values.request_body_hash);
  evidence.set("responseBodyHash", values.response_body_hash);
  evidence.set("responseBodyBytes", values.response_body_bytes);
  evidence.set("reachedStage", values.reached_stage);
  evidence.set("exchangeCount", JsonValue(values.exchange_count));
  evidence.set("timing", std::move(timing));
  evidence.set("redactionVerified", true);
  evidence.set("lineageId", string_or(payload, "lineageId", "unavailable"));
  evidence.set("effectLineage", effect_lineage(payload, context));
  return evidence;
}

std::optional<CredentialBinding> consume_credential_binding(GovernedEffectContext& effect_context,
                                                            const JsonObject& payload,
                                                            const JsonObject& rule) {
  const JsonValue* carrier_value = payload.find("opaqueCredentialBinding");
  const JsonObject* carrier =
      carrier_value != nullptr && carrier_value->is_object() ? &carrier_value->as_object() : nullptr;
  const std::string* binding_id = carrier == nullptr ? nullptr : string_member(*carrier, "bindingId");
  if (binding_id == nullptr || binding_id->empty()) return std::nullopt;
  const auto found = effect_context.credential_bindings.find(*binding_id);
  if (found == effect_context.credential_bindings.end()) return std::nullopt;
  CredentialBinding binding = found->second;
  effect_context.credential_bindings.erase(found);

  const std::string* payload_rule_id = string_member(payload, "credentialInjectionRuleId");
  const std::string* carrier_rule_id = string_member(*carrier, "credentialInjectionRuleId");
  const std::string* header_name = string_member(rule, "headerName");
  const std::string expected_header = header_name == nullptr ? "" : lower_ascii(*header_name);
  const std::string expected_rule = payload_rule_id == nullptr ? "" : *payload_rule_id;
  if (binding.expires_at_milliseconds < now_milliseconds(effect_context) ||
      binding.invocation_identity != string_or(payload, "invocationIdentity", "") ||
      binding.endpoint_authority_digest != string_or(payload, "endpointAuthorityDigest", "") ||
      binding.credential_injection_rule_id != expected_rule ||
      (carrier_rule_id == nullptr ? std::string() : *carrier_rule_id) != expected_rule ||
      binding.header_name != expected_header) {
    return std::nullopt;
  }
  return binding;
}

struct ParsedUrl {
  bool valid = false;
  std::string scheme;
  std::string host;
  int port = 0;
  std::string target;
};

bool parse_port(const std::string& text, int& port) {
  if (text.empty()) return false;
  long value = 0;
  for (char character : text) {
    if (character < '0' || character > '9') return false;
    value = value * 10 + (character - '0');
    if (value > 65535) return false;
  }
  port = static_cast<int>(value);
  return true;
}

ParsedUrl parse_url(const std::string& text) {
  ParsedUrl result;
  const auto scheme_end = text.find("://");
  if (scheme_end == std::string::npos || scheme_end == 0) return result;
  const std::string scheme = lower_ascii(text.substr(0, scheme_end));
  for (char character : scheme) {
    if (!std::isalnum(static_cast<unsigned char>(character)) && character != '+' &&
        character != '-' && character != '.') {
      return result;
    }
  }
  const std::string remainder = text.substr(scheme_end + 3);
  const auto authority_end = remainder.find_first_of("/?#");
  const std::string authority =
      authority_end == std::string::npos ? remainder : remainder.substr(0, authority_end);
  std::string target = authority_end == std::string::npos ? "" : remainder.substr(authority_end);
  const auto fragment = target.find('#');
  if (fragment != std::string::npos) target = target.substr(0, fragment);
  if (target.empty()) target = "/";
  else if (target[0] == '?') target = "/" + target;

  std::string host;
  int port = 0;
  if (!authority.empty() && authority[0] == '[') {
    const auto close = authority.find(']');
    if (close == std::string::npos) return result;
    host = authority.substr(1, close - 1);
    if (close + 1 < authority.size()) {
      if (authority[close + 1] != ':') return result;
      if (!parse_port(authority.substr(close + 2), port)) return result;
    }
  } else {
    const auto colon = authority.rfind(':');
    if (colon != std::string::npos && authority.find(':') == colon) {
      host = authority.substr(0, colon);
      if (!parse_port(authority.substr(colon + 1), port)) return result;
    } else {
      host = authority;
    }
  }
  if (host.empty()) return result;
  if (port == 0) port = scheme == "https" ? 443 : 80;
  result.valid = true;
  result.scheme = scheme;
  result.host = lower_ascii(host);
  result.port = port;
  result.target = target;
  return result;
}

struct ExchangeFailure {
  std::string transport_disposition;
  std::string reached_stage;
};

int connect_socket(const ParsedUrl& url, int timeout_ms) {
  addrinfo hints{};
  hints.ai_family = AF_UNSPEC;
  hints.ai_socktype = SOCK_STREAM;
  hints.ai_protocol = IPPROTO_TCP;
  const std::string port_text = std::to_string(url.port);
  addrinfo* results = nullptr;
  if (getaddrinfo(url.host.c_str(), port_text.c_str(), &hints, &results) != 0 || results == nullptr) {
    ExchangeFailure failure;
    failure.transport_disposition = "dns-failed";
    failure.reached_stage = "request-transmission";
    throw failure;
  }
  bool saw_timeout = false;
  for (addrinfo* entry = results; entry != nullptr; entry = entry->ai_next) {
    const int descriptor = ::socket(entry->ai_family, entry->ai_socktype, entry->ai_protocol);
    if (descriptor < 0) continue;
    const int flags = fcntl(descriptor, F_GETFL, 0);
    fcntl(descriptor, F_SETFL, flags | O_NONBLOCK);
    const int status = ::connect(descriptor, entry->ai_addr, entry->ai_addrlen);
    bool connected = status == 0;
    if (!connected && errno == EINPROGRESS) {
      pollfd pending{descriptor, POLLOUT, 0};
      const int ready = ::poll(&pending, 1, timeout_ms);
      if (ready == 0) {
        saw_timeout = true;
        ::close(descriptor);
        continue;
      }
      if (ready > 0) {
        int socket_error = 0;
        socklen_t length = sizeof(socket_error);
        ::getsockopt(descriptor, SOL_SOCKET, SO_ERROR, &socket_error, &length);
        connected = socket_error == 0;
      }
    }
    if (!connected) {
      ::close(descriptor);
      continue;
    }
    fcntl(descriptor, F_SETFL, flags);
    timeval limit{timeout_ms / 1000, (timeout_ms % 1000) * 1000};
    ::setsockopt(descriptor, SOL_SOCKET, SO_RCVTIMEO, &limit, sizeof(limit));
    ::setsockopt(descriptor, SOL_SOCKET, SO_SNDTIMEO, &limit, sizeof(limit));
    freeaddrinfo(results);
    return descriptor;
  }
  freeaddrinfo(results);
  ExchangeFailure failure;
  failure.transport_disposition = saw_timeout ? "timed-out" : "connect-failed";
  failure.reached_stage = "request-transmission";
  throw failure;
}

void send_exactly(int descriptor, const std::string& data) {
  std::size_t sent = 0;
  while (sent < data.size()) {
    const ssize_t written = ::send(descriptor, data.data() + sent, data.size() - sent, 0);
    if (written > 0) {
      sent += static_cast<std::size_t>(written);
      continue;
    }
    if (written < 0 && errno == EINTR) continue;
    ExchangeFailure failure;
    failure.transport_disposition =
        (written < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) ? "timed-out" : "transmission-failed";
    failure.reached_stage = "request-transmission";
    throw failure;
  }
}

ssize_t receive_some(int descriptor, char* buffer, std::size_t length, const std::string& stage) {
  while (true) {
    const ssize_t received = ::recv(descriptor, buffer, length, 0);
    if (received < 0 && errno == EINTR) continue;
    if (received < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) {
      ExchangeFailure failure;
      failure.transport_disposition = "timed-out";
      failure.reached_stage = stage;
      throw failure;
    }
    if (received < 0) {
      ExchangeFailure failure;
      failure.transport_disposition = stage == "reading-response" ? "read-failed" : "transmission-failed";
      failure.reached_stage = stage;
      throw failure;
    }
    return received;
  }
}

struct HttpResponse {
  int status = 0;
  std::map<std::string, std::string> headers;
  std::string body;
  bool oversized = false;
};

void parse_head(const std::string& head, int& status, std::map<std::string, std::string>& headers,
                long long& content_length, bool& chunked) {
  const auto line_end = head.find("\r\n");
  const std::string status_line = line_end == std::string::npos ? head : head.substr(0, line_end);
  const auto first_space = status_line.find(' ');
  if (first_space != std::string::npos) {
    const auto second_space = status_line.find(' ', first_space + 1);
    const std::string code = status_line.substr(
        first_space + 1,
        second_space == std::string::npos ? std::string::npos : second_space - first_space - 1);
    status = std::atoi(code.c_str());
  }
  std::size_t position = line_end == std::string::npos ? head.size() : line_end + 2;
  while (position < head.size()) {
    const auto next = head.find("\r\n", position);
    const std::string line =
        next == std::string::npos ? head.substr(position) : head.substr(position, next - position);
    if (line.empty()) break;
    const auto colon = line.find(':');
    if (colon != std::string::npos) {
      const std::string name = lower_ascii(trim(line.substr(0, colon)));
      const std::string value = trim(line.substr(colon + 1));
      const auto existing = headers.find(name);
      if (existing == headers.end()) {
        headers.emplace(name, value);
      } else {
        existing->second += ", " + value;
      }
    }
    if (next == std::string::npos) break;
    position = next + 2;
  }
  const auto transfer_encoding = headers.find("transfer-encoding");
  if (transfer_encoding != headers.end() &&
      transfer_encoding->second.find("chunked") != std::string::npos) {
    chunked = true;
  }
  const auto declared_length = headers.find("content-length");
  if (declared_length != headers.end()) {
    content_length = std::strtoll(declared_length->second.c_str(), nullptr, 10);
  }
}

std::string decode_chunked(const std::string& raw, long long limit, bool& oversized) {
  std::string output;
  std::size_t position = 0;
  while (position < raw.size()) {
    const auto line_end = raw.find("\r\n", position);
    if (line_end == std::string::npos) break;
    std::string size_text = raw.substr(position, line_end - position);
    const auto extension = size_text.find(';');
    if (extension != std::string::npos) size_text = size_text.substr(0, extension);
    const long long size = std::strtoll(size_text.c_str(), nullptr, 16);
    position = line_end + 2;
    if (size <= 0) break;
    if (position + static_cast<std::size_t>(size) > raw.size()) {
      output.append(raw, position, raw.size() - position);
      break;
    }
    output.append(raw, position, static_cast<std::size_t>(size));
    position += static_cast<std::size_t>(size) + 2;
    if (static_cast<long long>(output.size()) > limit) {
      oversized = true;
      break;
    }
  }
  return output;
}

HttpResponse read_response(int descriptor, long long max_bytes) {
  HttpResponse response;
  std::string raw;
  char buffer[8192];
  std::size_t header_end = std::string::npos;
  long long content_length = -1;
  bool chunked = false;
  while (header_end == std::string::npos) {
    const ssize_t received = receive_some(descriptor, buffer, sizeof(buffer), "reading-response");
    if (received == 0) {
      ExchangeFailure failure;
      failure.transport_disposition = "read-failed";
      failure.reached_stage = "reading-response";
      throw failure;
    }
    raw.append(buffer, static_cast<std::size_t>(received));
    const auto found = raw.find("\r\n\r\n");
    if (found != std::string::npos) {
      header_end = found + 4;
      parse_head(raw.substr(0, header_end), response.status, response.headers, content_length, chunked);
    } else if (raw.size() > (1u << 20)) {
      ExchangeFailure failure;
      failure.transport_disposition = "read-failed";
      failure.reached_stage = "reading-response";
      throw failure;
    }
  }
  std::string body_raw = raw.substr(header_end);
  if (chunked) {
    while (true) {
      const ssize_t received = receive_some(descriptor, buffer, sizeof(buffer), "reading-response");
      if (received == 0) break;
      body_raw.append(buffer, static_cast<std::size_t>(received));
      if (static_cast<long long>(body_raw.size()) > max_bytes + (1 << 16)) break;
    }
    const std::string decoded = decode_chunked(body_raw, max_bytes + 1, response.oversized);
    if (static_cast<long long>(decoded.size()) > max_bytes) response.oversized = true;
    else response.body = decoded;
  } else if (content_length >= 0) {
    if (content_length > max_bytes) {
      response.oversized = true;
    } else {
      while (static_cast<long long>(body_raw.size()) < content_length) {
        const ssize_t received = receive_some(descriptor, buffer, sizeof(buffer), "reading-response");
        if (received == 0) break;
        body_raw.append(buffer, static_cast<std::size_t>(received));
      }
      response.body = body_raw.substr(0, static_cast<std::size_t>(content_length));
    }
  } else {
    while (true) {
      const ssize_t received = receive_some(descriptor, buffer, sizeof(buffer), "reading-response");
      if (received == 0) break;
      body_raw.append(buffer, static_cast<std::size_t>(received));
      if (static_cast<long long>(body_raw.size()) > max_bytes) {
        response.oversized = true;
        break;
      }
    }
    if (!response.oversized) response.body = body_raw;
  }
  return response;
}

HttpResponse perform_exchange(const ParsedUrl& url, const std::string& method,
                              const std::vector<std::pair<std::string, std::string>>& headers,
                              const std::string& body, int timeout_ms, long long max_bytes) {
  std::string host_header = url.host;
  if (url.host.find(':') != std::string::npos && !host_header.empty() && host_header[0] != '[') {
    host_header = "[" + url.host + "]";
  }
  const bool default_port = (url.scheme == "https" && url.port == 443) ||
                            (url.scheme != "https" && url.port == 80);
  if (!default_port) host_header += ":" + std::to_string(url.port);

  std::string request;
  request += method + " " + url.target + " HTTP/1.1\r\n";
  request += "Host: " + host_header + "\r\n";
  for (const auto& [name, value] : headers) request += name + ": " + value + "\r\n";
  if (!body.empty()) request += "Content-Length: " + std::to_string(body.size()) + "\r\n";
  request += "Connection: close\r\n\r\n";
  request += body;

  const int descriptor = connect_socket(url, timeout_ms);
  if (url.scheme == "https") {
    ::close(descriptor);
    ExchangeFailure failure;
    failure.transport_disposition = "tls-failed";
    failure.reached_stage = "request-transmission";
    throw failure;
  }
  try {
    send_exactly(descriptor, request);
    HttpResponse response = read_response(descriptor, max_bytes);
    ::close(descriptor);
    return response;
  } catch (...) {
    ::close(descriptor);
    throw;
  }
}

bool url_prefix_match(const JsonObject& endpoint, const std::string& url) {
  const JsonValue* prefixes = endpoint.find("urlPrefixes");
  if (prefixes == nullptr || !prefixes->is_array()) return false;
  for (const JsonValue& prefix : prefixes->as_array()) {
    if (prefix.is_string() && url.rfind(prefix.as_string(), 0) == 0) return true;
  }
  return false;
}

}  // namespace

GovernedEffectContext::GovernedEffectContext() {
  credential_reader = [](const std::string& name) -> std::string {
    const char* value = std::getenv(name.c_str());
    return value == nullptr ? std::string() : std::string(value);
  };
  random_id = []() { return default_random_id(); };
  now = []() { return std::chrono::system_clock::now(); };
}

JsonObject bind_external_credential_reference(const JsonObject& configuration,
                                              const JsonValue& input,
                                              const ExecutionContext& context,
                                              GovernedEffectContext& effect_context) {
  const JsonObject& payload = unwrap_effect_payload(input, kBindInputContract);
  static const char* const kRequired[] = {"credentialReference", "invocationIdentity",
                                          "requestingCapabilityId", "endpointAuthorityDigest",
                                          "effectScope"};
  for (const char* field : kRequired) {
    const std::string* value = string_member(payload, field);
    if (value == nullptr || value->empty()) {
      return credential_binding_evidence(payload, context, "CREDENTIAL_NOT_AVAILABLE", "none", "none",
                                         "required binding authority is absent");
    }
  }
  const std::string reference_name = *string_member(payload, "credentialReference");
  const JsonValue* authorities = configuration.find("credentialAuthorities");
  const JsonObject* authority = nullptr;
  if (authorities != nullptr && authorities->is_array()) {
    for (const JsonValue& entry : authorities->as_array()) {
      if (!entry.is_object()) continue;
      const std::string* name = string_member(entry.as_object(), "referenceName");
      if (name != nullptr && *name == reference_name) {
        authority = &entry.as_object();
        break;
      }
    }
  }
  if (authority == nullptr) {
    return credential_binding_evidence(payload, context, "UNAUTHORIZED_REFERENCE");
  }
  if (!array_contains_text(authority->find("requestingCapabilityIds"),
                           *string_member(payload, "requestingCapabilityId")) ||
      !array_contains_text(authority->find("endpointAuthorityDigests"),
                           *string_member(payload, "endpointAuthorityDigest")) ||
      !array_contains_text(authority->find("effectScopes"), *string_member(payload, "effectScope"))) {
    return credential_binding_evidence(payload, context, "IDENTITY_MISMATCH");
  }
  const std::string* source = string_member(*authority, "source");
  const JsonValue* rule_value = authority->find("injectionRule");
  if (source == nullptr || *source != "environment" || rule_value == nullptr ||
      !rule_value->is_object()) {
    return credential_binding_evidence(payload, context, "UNAUTHORIZED_REFERENCE");
  }
  const JsonObject& rule = rule_value->as_object();
  const std::string* rule_id = string_member(rule, "id");
  const std::string* rule_header = string_member(rule, "headerName");
  if (rule_id == nullptr || rule_header == nullptr) {
    return credential_binding_evidence(payload, context, "UNAUTHORIZED_REFERENCE");
  }
  const std::string credential =
      effect_context.credential_reader ? effect_context.credential_reader(reference_name) : std::string();
  if (credential.empty()) {
    return credential_binding_evidence(payload, context, "CREDENTIAL_NOT_AVAILABLE");
  }
  const std::string opaque_binding_id =
      "opaque-credential-binding:" + (effect_context.random_id ? effect_context.random_id() : std::string());
  long long lifetime = kDefaultCredentialLifetimeMilliseconds;
  if (const std::optional<long long> declared = integer_member(*authority, "lifetimeMilliseconds");
      declared.has_value() && *declared > 0) {
    lifetime = *declared;
  }
  const long long created_at = now_milliseconds(effect_context);
  CredentialBinding binding;
  binding.credential = credential;
  binding.invocation_identity = *string_member(payload, "invocationIdentity");
  binding.requesting_capability_id = *string_member(payload, "requestingCapabilityId");
  binding.endpoint_authority_digest = *string_member(payload, "endpointAuthorityDigest");
  binding.effect_scope = *string_member(payload, "effectScope");
  binding.credential_injection_rule_id = *rule_id;
  binding.header_name = lower_ascii(*rule_header);
  binding.expires_at_milliseconds = created_at + lifetime;
  effect_context.credential_bindings[opaque_binding_id] = std::move(binding);
  return credential_binding_evidence(payload, context, "BOUND", opaque_binding_id, *rule_id,
                                     "one-use external credential reference bound");
}

JsonObject observe_governed_http_exchange(const JsonObject& configuration,
                                          const JsonValue& input,
                                          const ExecutionContext& context,
                                          GovernedEffectContext& effect_context) {
  const JsonObject& payload = unwrap_effect_payload(input, kObserveInputContract);
  const TimePoint started_at =
      effect_context.now ? effect_context.now() : std::chrono::system_clock::now();

  auto rejected_endpoint = [&]() {
    ExchangeEvidenceValues values;
    values.disposition = "rejected-endpoint";
    values.reached_stage = "endpoint-admission";
    return http_exchange_evidence(payload, context, started_at, effect_context, values);
  };

  const std::string* request_url = string_member(payload, "requestUrl");
  const ParsedUrl parsed = request_url == nullptr ? ParsedUrl{} : parse_url(*request_url);
  if (!parsed.valid) return rejected_endpoint();

  const bool loopback = effect_context.allow_loopback_http_for_conformance && parsed.scheme == "http" &&
                        (parsed.host == "127.0.0.1" || parsed.host == "localhost" || parsed.host == "::1");
  if (parsed.scheme != "https" && !loopback) return rejected_endpoint();

  const JsonValue* endpoints = configuration.find("endpointAuthorities");
  const JsonObject* endpoint = nullptr;
  const std::string* payload_digest = string_member(payload, "endpointAuthorityDigest");
  const std::string* method = string_member(payload, "method");
  if (endpoints != nullptr && endpoints->is_array() && payload_digest != nullptr && method != nullptr) {
    for (const JsonValue& entry : endpoints->as_array()) {
      if (!entry.is_object()) continue;
      const JsonObject& candidate = entry.as_object();
      const std::string* digest = string_member(candidate, "endpointAuthorityDigest");
      if (digest == nullptr || *digest != *payload_digest) continue;
      if (!url_prefix_match(candidate, *request_url)) continue;
      if (!array_contains_text(candidate.find("methods"), *method)) continue;
      endpoint = &candidate;
      break;
    }
  }
  if (endpoint == nullptr) return rejected_endpoint();

  const std::string* request_body_text = string_member(payload, "requestBodyText");
  const std::optional<long long> timeout = integer_member(payload, "timeoutMilliseconds");
  const std::optional<long long> max_response_bytes = integer_member(payload, "maxResponseBytes");
  if (request_body_text == nullptr || !timeout.has_value() || *timeout < 1 ||
      !max_response_bytes.has_value() || *max_response_bytes < 1) {
    ExchangeEvidenceValues values;
    values.disposition = "transport-failed";
    values.reached_stage = "request-admission";
    return http_exchange_evidence(payload, context, started_at, effect_context, values);
  }

  const JsonValue* safe_headers_value = payload.find("safeHeaders");
  const JsonObject* safe_headers =
      safe_headers_value != nullptr && safe_headers_value->is_object() ? &safe_headers_value->as_object()
                                                                      : nullptr;
  static const std::set<std::string> kCredentialHeaderNames = {"authorization", "proxy-authorization",
                                                               "x-api-key", "x-goog-api-key"};
  const std::set<std::string> allowed_request_headers =
      lower_text_set(endpoint->find("allowedRequestHeaders"));
  if (safe_headers != nullptr) {
    for (const auto& [name, value] : safe_headers->entries()) {
      const std::string normalized = lower_ascii(name);
      if (allowed_request_headers.count(normalized) == 0 ||
          kCredentialHeaderNames.count(normalized) != 0 || !value.is_string() ||
          has_line_break(value.as_string())) {
        ExchangeEvidenceValues values;
        values.disposition = "rejected-credential";
        values.reached_stage = "request-header-admission";
        return http_exchange_evidence(payload, context, started_at, effect_context, values);
      }
    }
  }

  const std::set<std::string> allowed_response_headers =
      lower_text_set(endpoint->find("allowedResponseHeaders"));
  const JsonValue* declared_value = payload.find("allowedResponseHeaders");
  std::vector<std::string> declared_response_headers;
  bool response_headers_admitted = declared_value != nullptr && declared_value->is_array();
  if (response_headers_admitted) {
    for (const JsonValue& item : declared_value->as_array()) {
      if (!item.is_string() || allowed_response_headers.count(lower_ascii(item.as_string())) == 0) {
        response_headers_admitted = false;
        break;
      }
      declared_response_headers.push_back(item.as_string());
    }
  }
  if (!response_headers_admitted) {
    ExchangeEvidenceValues values;
    values.disposition = "transport-failed";
    values.reached_stage = "response-header-admission";
    return http_exchange_evidence(payload, context, started_at, effect_context, values);
  }

  const std::string* payload_rule_id = string_member(payload, "credentialInjectionRuleId");
  const JsonValue* rules = configuration.find("credentialInjectionRules");
  const JsonObject* rule = nullptr;
  if (rules != nullptr && rules->is_array() && payload_rule_id != nullptr) {
    for (const JsonValue& entry : rules->as_array()) {
      if (!entry.is_object()) continue;
      const std::string* id = string_member(entry.as_object(), "id");
      if (id != nullptr && *id == *payload_rule_id) {
        rule = &entry.as_object();
        break;
      }
    }
  }
  std::string value_prefix;
  if (rule != nullptr) {
    const JsonValue* prefix = rule->find("valuePrefix");
    if (prefix != nullptr && !prefix->is_null()) {
      if (!prefix->is_string() || has_line_break(prefix->as_string())) {
        ExchangeEvidenceValues values;
        values.disposition = "rejected-credential";
        values.reached_stage = "credential-rule-admission";
        return http_exchange_evidence(payload, context, started_at, effect_context, values);
      }
      value_prefix = prefix->as_string();
    }
  }

  std::optional<CredentialBinding> binding;
  if (rule != nullptr) binding = consume_credential_binding(effect_context, payload, *rule);
  if (!binding.has_value()) {
    ExchangeEvidenceValues values;
    values.disposition = "rejected-credential";
    values.reached_stage = "credential-binding";
    return http_exchange_evidence(payload, context, started_at, effect_context, values);
  }

  const std::string request_body = *request_body_text;
  const std::string request_body_hash = "sha256:" + sda::platform::sha256_hex(request_body);
  std::vector<std::pair<std::string, std::string>> request_headers;
  if (safe_headers != nullptr) {
    for (const auto& [name, value] : safe_headers->entries()) {
      request_headers.emplace_back(name, value.as_string());
    }
  }
  const std::string header_name =
      rule == nullptr ? std::string() : lower_ascii(string_or(*rule, "headerName", ""));
  request_headers.emplace_back(header_name, value_prefix + binding->credential);

  HttpResponse response;
  try {
    response = perform_exchange(parsed, method == nullptr ? std::string("GET") : *method, request_headers,
                                request_body, static_cast<int>(*timeout), *max_response_bytes);
  } catch (const ExchangeFailure& failure) {
    ExchangeEvidenceValues values;
    values.transport_disposition = failure.transport_disposition;
    values.disposition = failure.transport_disposition == "timed-out" ? "timed-out" : "transport-failed";
    values.request_body_hash = JsonValue(request_body_hash);
    values.reached_stage = failure.reached_stage.empty() ? "request-transmission" : failure.reached_stage;
    values.exchange_count = 1;
    return http_exchange_evidence(payload, context, started_at, effect_context, values);
  }

  if (response.oversized) {
    ExchangeEvidenceValues values;
    values.disposition = "oversized-response-rejected";
    values.transport_disposition = "oversized";
    values.http_status = response.status;
    values.bounded_bytes = *max_response_bytes;
    values.request_body_hash = JsonValue(request_body_hash);
    values.reached_stage = "response-bound";
    values.exchange_count = 1;
    return http_exchange_evidence(payload, context, started_at, effect_context, values);
  }

  JsonObject retained;
  for (const std::string& name : declared_response_headers) {
    const std::string normalized = lower_ascii(name);
    const auto value = response.headers.find(normalized);
    if (value != response.headers.end()) retained.set(normalized, value->second);
  }
  const bool redirected = response.status >= 300 && response.status < 400;
  ExchangeEvidenceValues values;
  values.disposition = redirected ? "transport-failed"
                                  : (response.status >= 200 && response.status < 300
                                         ? "completed"
                                         : "retained-non-success");
  values.transport_disposition = redirected ? "redirection-limited" : "completed";
  values.http_status = response.status;
  values.allowed_response_headers = JsonValue(std::move(retained));
  values.bounded_bytes = static_cast<long long>(response.body.size());
  values.request_body_hash = JsonValue(request_body_hash);
  values.response_body_hash = JsonValue("sha256:" + sda::platform::sha256_hex(response.body));
  values.response_body_bytes = JsonValue(base64_encode(response.body));
  values.reached_stage = redirected ? "redirect-policy" : "response-complete";
  values.exchange_count = 1;
  return http_exchange_evidence(payload, context, started_at, effect_context, values);
}

}  // namespace sda::graph
