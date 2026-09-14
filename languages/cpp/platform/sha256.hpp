#pragma once

#include <string>
#include <string_view>

namespace sda::platform {

// Lower-case hexadecimal SHA-256 digest of the UTF-8 bytes of `data`. Portable
// implementation with no platform cryptography dependency.
std::string sha256_hex(std::string_view data);

}  // namespace sda::platform
