#include "pch.h"

#include "App.xaml.h"
#include "MainWindow.xaml.h"

namespace winrt::SdaCppWinUI3::implementation {

App::App() {
  InitializeComponent();
}

void App::OnLaunched(Microsoft::UI::Xaml::LaunchActivatedEventArgs const&) {
  window_ = winrt::make<MainWindow>();
  window_.Activate();
}

}  // namespace winrt::SdaCppWinUI3::implementation
