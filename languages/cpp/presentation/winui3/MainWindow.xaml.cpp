#include "pch.h"

#include "MainWindow.xaml.h"

#if __has_include("MainWindow.g.cpp")
#include "MainWindow.g.cpp"
#endif

#include <cstdlib>
#include <filesystem>

namespace winrt::SdaCppWinUI3::implementation {
namespace {

std::filesystem::path presentation_ir_path() {
  wchar_t* configured = nullptr;
  std::size_t configured_size = 0;
  if (_wdupenv_s(&configured, &configured_size, L"SDA_UI_PRESENTATION_IR") == 0 && configured) {
    const std::filesystem::path result(configured);
    std::free(configured);
    return result;
  }
  return std::filesystem::current_path() / "presentation-ir.json";
}

}  // namespace

MainWindow::MainWindow() {
  InitializeComponent();
  HWND window_handle = nullptr;
  winrt::Microsoft::UI::Xaml::Window window = *this;
  winrt::check_hresult(window.as<::IWindowNative>()->get_WindowHandle(&window_handle));
  const UINT dpi = GetDpiForWindow(window_handle);
  const double scale = static_cast<double>(dpi) / 96.0;
  const int width = static_cast<int>(1100 * scale);
  const int height = static_cast<int>(800 * scale);
  SetWindowPos(window_handle, nullptr, 0, 0, width, height, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
  application_ = std::make_unique<sda::ui::winui3::AuthorityBackedWinUi3Application>(*this, RootHost());
  application_->materialize(presentation_ir_path());
}

}  // namespace winrt::SdaCppWinUI3::implementation
