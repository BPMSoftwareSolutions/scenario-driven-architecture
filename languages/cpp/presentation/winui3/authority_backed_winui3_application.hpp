#pragma once

#include "json_value.hpp"

#include <filesystem>
#include <functional>
#include <map>
#include <string>

namespace sda::ui::winui3 {

using JsonValue = sda::platform::JsonValue;
using SemanticEventHandler = std::function<void(const std::string&, const std::map<std::string, JsonValue>&)>;

class AuthorityBackedWinUi3Application {
 public:
  AuthorityBackedWinUi3Application(
      winrt::Microsoft::UI::Xaml::Window window,
      winrt::Microsoft::UI::Xaml::Controls::Grid root,
      SemanticEventHandler event_handler = {});

  void materialize(const std::filesystem::path& presentation_ir_path);

 private:
  void initialize_state(const JsonValue& interaction);
  void realize_view(const JsonValue& application);
  winrt::Microsoft::UI::Xaml::UIElement realize_element(const std::string& semantic_kind, const std::string& ref_id);
  winrt::Microsoft::UI::Xaml::UIElement realize_information(const JsonValue& definition);
  winrt::Microsoft::UI::Xaml::UIElement realize_input(const JsonValue& definition);
  winrt::Microsoft::UI::Xaml::UIElement realize_action(const JsonValue& definition);
  winrt::Microsoft::UI::Xaml::UIElement realize_feedback(const JsonValue& definition);
  winrt::Microsoft::UI::Xaml::UIElement realize_collection(const JsonValue& definition);
  const JsonValue& definition(const std::string& collection, const std::string& id_member, const std::string& ref_id) const;
  void synchronize_availability();
  bool action_available(const JsonValue& action) const;

  winrt::Microsoft::UI::Xaml::Window window_{nullptr};
  winrt::Microsoft::UI::Xaml::Controls::Grid root_{nullptr};
  SemanticEventHandler event_handler_;
  JsonValue ir_;
  const JsonValue* interaction_ = nullptr;
  const JsonValue* presentation_ = nullptr;
  std::map<std::string, JsonValue> state_;
  std::map<std::string, winrt::Microsoft::UI::Xaml::Controls::Button> action_controls_;
};

}  // namespace sda::ui::winui3
