#include "pch.h"

#include "authority_backed_winui3_application.hpp"

#include <algorithm>
#include <cstdint>
#include <stdexcept>
#include <string_view>
#include <variant>

namespace sda::ui::winui3 {
using namespace winrt::Microsoft::UI::Xaml;
using namespace winrt::Microsoft::UI::Xaml::Automation;
using namespace winrt::Microsoft::UI::Xaml::Controls;
using namespace winrt::Microsoft::UI::Xaml::Media;

namespace {

std::string text(const JsonValue& value, const std::string& member, std::string fallback = {}) {
  const auto* found = value.optional_member(member);
  return found ? found->as_string(member) : std::move(fallback);
}

double number(const JsonValue& value, const std::string& member, double fallback) {
  const auto* found = value.optional_member(member);
  return found ? found->as_number(member) : fallback;
}

winrt::hstring native_text(const std::string& value) {
  return winrt::to_hstring(value);
}

std::string display_value(const JsonValue& value) {
  if (const auto* string = std::get_if<std::string>(&value.value)) return *string;
  if (std::holds_alternative<std::nullptr_t>(value.value)) return {};
  return sda::platform::canonicalize_json(value);
}

winrt::Windows::UI::Color parse_color(const std::string& value) {
  if (value.size() != 7 || value.front() != '#') throw std::runtime_error("WinUI token color must use #RRGGBB");
  const auto component = [&](std::size_t offset) {
    return static_cast<std::uint8_t>(std::stoul(value.substr(offset, 2), nullptr, 16));
  };
  return winrt::Windows::UI::Color{255, component(1), component(3), component(5)};
}

SolidColorBrush brush(const JsonValue& colors, const std::string& name) {
  return SolidColorBrush(parse_color(colors.member(name).as_string(name)));
}

Thickness uniform(double value) {
  return Thickness{value, value, value, value};
}

Thickness bottom(double value) {
  return Thickness{0, 0, 0, value};
}

winrt::Windows::UI::Text::FontWeight font_weight(const JsonValue& typography) {
  return text(typography, "weight") == "strong"
      ? winrt::Windows::UI::Text::FontWeights::Bold()
      : winrt::Windows::UI::Text::FontWeights::Normal();
}

void accessible(FrameworkElement const& element, const JsonValue& definition) {
  if (const auto* accessibility = definition.optional_member("accessibility")) {
    const auto name = text(*accessibility, "name");
    if (!name.empty()) AutomationProperties::SetName(element, native_text(name));
    const auto live = text(*accessibility, "live", "off");
    if (live == "assertive") AutomationProperties::SetLiveSetting(
        element, winrt::Microsoft::UI::Xaml::Automation::Peers::AutomationLiveSetting::Assertive);
    else if (live == "polite") AutomationProperties::SetLiveSetting(
        element, winrt::Microsoft::UI::Xaml::Automation::Peers::AutomationLiveSetting::Polite);
  }
}

}  // namespace

AuthorityBackedWinUi3Application::AuthorityBackedWinUi3Application(
    Window window,
    Grid root,
    SemanticEventHandler event_handler)
    : window_(std::move(window)), root_(std::move(root)), event_handler_(std::move(event_handler)) {}

void AuthorityBackedWinUi3Application::materialize(const std::filesystem::path& presentation_ir_path) {
  ir_ = sda::platform::read_json(presentation_ir_path);
  if (ir_.member("presentationIrType").as_string() != "sda-ui-presentation-ir.v2") {
    throw std::runtime_error("C++ WinUI 3 provider requires sda-ui-presentation-ir.v2");
  }
  const auto& application = ir_.member("application");
  interaction_ = &application.member("interaction");
  presentation_ = &application.member("presentation");
  initialize_state(*interaction_);
  window_.Title(native_text(application.member("title").as_string()));
  realize_view(application);
  synchronize_availability();
}

void AuthorityBackedWinUi3Application::initialize_state(const JsonValue& interaction) {
  state_.clear();
  for (const auto& binding : interaction.member("stateBindings").as_array()) {
    state_.emplace(binding.member("stateId").as_string(), binding.member("initialValue"));
  }
}

void AuthorityBackedWinUi3Application::realize_view(const JsonValue& application) {
  const auto& tokens = presentation_->member("tokens");
  const auto& colors = tokens.member("colors");
  const auto& spacing = tokens.member("spacing");
  const auto& typography = tokens.member("typography");

  root_.Background(brush(colors, "pageSurface"));

  ScrollViewer scroller;
  scroller.VerticalScrollBarVisibility(ScrollBarVisibility::Auto);
  scroller.HorizontalScrollBarVisibility(ScrollBarVisibility::Disabled);

  StackPanel page;
  page.Padding(uniform(number(spacing, "xl", 28)));
  page.Spacing(number(spacing, "lg", 20));
  page.HorizontalAlignment(HorizontalAlignment::Stretch);
  page.MaxWidth(1160);

  const auto& display = typography.member("display");
  TextBlock page_title;
  page_title.Text(native_text(application.member("title").as_string()));
  page_title.FontSize(number(display, "size", 36));
  page_title.FontWeight(font_weight(display));
  page_title.Foreground(brush(colors, "textPrimary"));
  page_title.TextWrapping(TextWrapping::Wrap);
  page.Children().Append(page_title);

  const auto start_view_id = interaction_->member("startViewId").as_string();
  const JsonValue* active_view = nullptr;
  for (const auto& view : presentation_->member("views").as_array()) {
    if (view.member("viewId").as_string() == start_view_id) {
      active_view = &view;
      break;
    }
  }
  if (!active_view) throw std::runtime_error("presentation start view was not materialized");

  const auto& section = typography.member("section");
  for (const auto& region : active_view->member("regions").as_array()) {
    Border panel;
    panel.Background(brush(colors, "contentSurface"));
    panel.BorderBrush(brush(colors, "border"));
    panel.BorderThickness(uniform(1));
    panel.CornerRadius(CornerRadius{number(tokens.member("shape"), "panelRadius", 10)});
    panel.Padding(uniform(number(spacing, "lg", 20)));

    StackPanel region_content;
    region_content.Spacing(number(spacing, "sm", 8));

    TextBlock region_title;
    region_title.Text(native_text(region.member("title").as_string()));
    region_title.FontSize(number(section, "size", 19));
    region_title.FontWeight(font_weight(section));
    region_title.Foreground(brush(colors, "textPrimary"));
    region_title.Margin(bottom(number(spacing, "sm", 8)));
    region_content.Children().Append(region_title);

    for (const auto& element : region.member("elements").as_array()) {
      region_content.Children().Append(realize_element(
          element.member("semanticKind").as_string(),
          element.member("refId").as_string()));
    }
    panel.Child(region_content);
    page.Children().Append(panel);
  }

  scroller.Content(page);
  root_.Children().Clear();
  root_.Children().Append(scroller);
}

UIElement AuthorityBackedWinUi3Application::realize_element(
    const std::string& semantic_kind,
    const std::string& ref_id) {
  if (semantic_kind == "information") return realize_information(definition("information", "informationId", ref_id));
  if (semantic_kind == "input") return realize_input(definition("inputs", "inputId", ref_id));
  if (semantic_kind == "action") return realize_action(definition("actions", "actionId", ref_id));
  if (semantic_kind == "feedback") return realize_feedback(definition("feedback", "feedbackId", ref_id));
  if (semantic_kind == "collection") return realize_collection(definition("collections", "collectionId", ref_id));
  throw std::runtime_error("unsupported WinUI semantic kind: " + semantic_kind);
}

UIElement AuthorityBackedWinUi3Application::realize_information(const JsonValue& definition_value) {
  const auto& tokens = presentation_->member("tokens");
  const auto& supporting = tokens.member("typography").member("supporting");
  TextBlock control;
  control.Text(native_text(definition_value.member("content").as_string()));
  control.TextWrapping(TextWrapping::Wrap);
  control.FontSize(number(supporting, "size", 13));
  control.FontWeight(font_weight(supporting));
  control.Foreground(brush(tokens.member("colors"), "textSupporting"));
  control.Margin(bottom(number(tokens.member("spacing"), "md", 12)));
  accessible(control, definition_value);
  return control;
}

UIElement AuthorityBackedWinUi3Application::realize_input(const JsonValue& definition_value) {
  const auto& tokens = presentation_->member("tokens");
  const auto state_id = definition_value.member("stateId").as_string();
  StackPanel group;
  group.Spacing(number(tokens.member("spacing"), "xs", 4));
  group.Margin(bottom(number(tokens.member("spacing"), "md", 12)));

  const auto& label_type = tokens.member("typography").member("label");
  TextBlock label;
  label.Text(native_text(definition_value.member("label").as_string()));
  label.FontSize(number(label_type, "size", 13));
  label.FontWeight(font_weight(label_type));
  label.Foreground(brush(tokens.member("colors"), "textPrimary"));
  group.Children().Append(label);

  TextBox input;
  input.Text(native_text(display_value(state_.at(state_id))));
  input.AcceptsReturn(true);
  input.TextWrapping(TextWrapping::Wrap);
  input.MinHeight(116);
  input.Padding(uniform(number(tokens.member("spacing"), "sm", 8)));
  accessible(input, definition_value);
  input.TextChanged([this, state_id](winrt::Windows::Foundation::IInspectable const& sender, TextChangedEventArgs const&) {
    state_[state_id] = winrt::to_string(sender.as<TextBox>().Text());
    synchronize_availability();
  });
  group.Children().Append(input);
  return group;
}

UIElement AuthorityBackedWinUi3Application::realize_action(const JsonValue& definition_value) {
  const auto& tokens = presentation_->member("tokens");
  const auto& colors = tokens.member("colors");
  const auto importance = definition_value.member("importance").as_string();
  const auto action_id = definition_value.member("actionId").as_string();
  const auto event_id = definition_value.member("eventId").as_string();

  Button control;
  control.Content(box_value(native_text(definition_value.member("label").as_string())));
  control.HorizontalAlignment(HorizontalAlignment::Left);
  control.Padding(Thickness{16, 8, 16, 8});
  control.Margin(bottom(number(tokens.member("spacing"), "xs", 4)));
  control.CornerRadius(CornerRadius{number(tokens.member("shape"), "controlRadius", 7)});
  if (importance == "primary") {
    control.Background(brush(colors, "primaryAction"));
    control.Foreground(brush(colors, "primaryActionContent"));
  } else if (importance == "destructive") {
    control.Background(brush(colors, "destructiveAction"));
    control.Foreground(brush(colors, "destructiveActionContent"));
  } else {
    control.Background(brush(colors, "secondaryAction"));
    control.Foreground(brush(colors, "secondaryActionContent"));
  }
  accessible(control, definition_value);
  control.Click([this, event_id](winrt::Windows::Foundation::IInspectable const&, RoutedEventArgs const&) {
    if (event_handler_) event_handler_(event_id, state_);
  });
  action_controls_.emplace(action_id, control);
  return control;
}

UIElement AuthorityBackedWinUi3Application::realize_feedback(const JsonValue& definition_value) {
  const auto& tokens = presentation_->member("tokens");
  const auto& colors = tokens.member("colors");
  const auto state_id = definition_value.member("stateId").as_string();
  const auto intent = definition_value.member("feedbackIntent").as_string();

  Border surface;
  surface.Background(brush(colors, intent == "error" ? "errorSurface" : intent == "status" ? "statusSurface" : "supportingSurface"));
  surface.BorderBrush(brush(colors, intent == "error" ? "errorAccent" : intent == "status" ? "statusAccent" : "border"));
  surface.BorderThickness(Thickness{3, 0, 0, 0});
  surface.CornerRadius(CornerRadius{number(tokens.member("shape"), "controlRadius", 7)});
  surface.Padding(uniform(number(tokens.member("spacing"), "md", 12)));
  surface.Margin(bottom(number(tokens.member("spacing"), "xs", 4)));

  StackPanel content;
  content.Spacing(number(tokens.member("spacing"), "xs", 4));
  TextBlock label;
  label.Text(native_text(definition_value.member("label").as_string()));
  label.FontWeight(font_weight(tokens.member("typography").member("label")));
  label.Foreground(brush(colors, "textPrimary"));
  content.Children().Append(label);
  TextBlock value;
  value.Text(native_text(display_value(state_.at(state_id))));
  value.TextWrapping(TextWrapping::Wrap);
  value.Foreground(brush(colors, "textSupporting"));
  accessible(value, definition_value);
  content.Children().Append(value);
  surface.Child(content);
  return surface;
}

UIElement AuthorityBackedWinUi3Application::realize_collection(const JsonValue& definition_value) {
  const auto& tokens = presentation_->member("tokens");
  StackPanel group;
  group.Spacing(number(tokens.member("spacing"), "sm", 8));
  TextBlock label;
  label.Text(native_text(definition_value.member("label").as_string()));
  label.FontWeight(font_weight(tokens.member("typography").member("label")));
  group.Children().Append(label);
  ListView list;
  accessible(list, definition_value);
  group.Children().Append(list);
  return group;
}

const JsonValue& AuthorityBackedWinUi3Application::definition(
    const std::string& collection,
    const std::string& id_member,
    const std::string& ref_id) const {
  for (const auto& candidate : interaction_->member(collection).as_array()) {
    if (candidate.member(id_member).as_string() == ref_id) return candidate;
  }
  throw std::runtime_error("WinUI presentation references missing semantic element: " + collection + ":" + ref_id);
}

void AuthorityBackedWinUi3Application::synchronize_availability() {
  for (const auto& action : interaction_->member("actions").as_array()) {
    const auto action_id = action.member("actionId").as_string();
    if (const auto found = action_controls_.find(action_id); found != action_controls_.end()) {
      found->second.IsEnabled(action_available(action));
    }
  }
}

bool AuthorityBackedWinUi3Application::action_available(const JsonValue& action) const {
  const auto& availability = action.member("availability");
  if (availability.member("operator").as_string() != "equals") return false;
  const auto state_id = availability.member("stateId").as_string();
  const auto found = state_.find(state_id);
  return found != state_.end() &&
      sda::platform::canonicalize_json(found->second) ==
      sda::platform::canonicalize_json(availability.member("value"));
}

}  // namespace sda::ui::winui3
