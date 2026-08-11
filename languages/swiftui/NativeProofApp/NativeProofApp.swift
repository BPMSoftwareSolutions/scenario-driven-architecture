import ScenarioKernelSwiftUI
import SwiftUI

@main struct NativeProofApp: App {
  private let environment = ProcessInfo.processInfo.environment
  var body: some Scene {
    WindowGroup {
      AuthorityBackedApplication(
        authorityURL: URL(fileURLWithPath: required("SDA_UI_AUTHORITY")),
        platformOrigin: URL(string: required("SDA_UI_PLATFORM_ORIGIN"))!
      )
    }
    .defaultSize(
      width: environment["SDA_UI_VIEWPORT"] == "compact" ? 640 : 1500,
      height: environment["SDA_UI_VIEWPORT"] == "compact" ? 860 : 960
    )
  }
  private func required(_ name: String) -> String { guard let value = environment[name], !value.isEmpty else { fatalError("Missing \(name)") }; return value }
}
