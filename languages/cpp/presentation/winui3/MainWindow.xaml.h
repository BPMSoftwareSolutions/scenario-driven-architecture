#pragma once

#include "MainWindow.g.h"

#include "authority_backed_winui3_application.hpp"

#include <memory>

namespace winrt::SdaCppWinUI3::implementation {

struct MainWindow : MainWindowT<MainWindow> {
  MainWindow();

 private:
  std::unique_ptr<sda::ui::winui3::AuthorityBackedWinUi3Application> application_;
};

}  // namespace winrt::SdaCppWinUI3::implementation

namespace winrt::SdaCppWinUI3::factory_implementation {

struct MainWindow : MainWindowT<MainWindow, implementation::MainWindow> {};

}  // namespace winrt::SdaCppWinUI3::factory_implementation
