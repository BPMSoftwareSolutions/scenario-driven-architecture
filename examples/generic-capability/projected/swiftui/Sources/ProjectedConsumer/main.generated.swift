// GENERATED PURE UI PROJECTION SEAM. Do not hand-edit.
import SwiftUI
import ScenarioKernelSwiftUI

@main struct ProjectedConsumerApplication: App {
  var body: some Scene {
    WindowGroup { AuthorityBackedApplication(authorityURL: Bundle.module.url(forResource: "ui-authority.swiftui", withExtension: "json", subdirectory: "authority")!, platformOrigin: URL(string: ProcessInfo.processInfo.environment["SDA_UI_PLATFORM_ORIGIN"] ?? "http://127.0.0.1:43137")!) }
  }
}
