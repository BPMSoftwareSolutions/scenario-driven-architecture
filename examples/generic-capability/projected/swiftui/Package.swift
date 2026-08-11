// swift-tools-version: 5.10
// GENERATED PURE UI PROJECTION. Do not hand-edit.
import PackageDescription
let package = Package(name: "ProjectedSwiftUiConsumer", platforms: [.macOS(.v14)], dependencies: [.package(name: "ScenarioKernelSwiftUI", path: "C:/lab/repos/scenario-driven-architecture/languages/swift/presentation/swiftui")], targets: [.executableTarget(name: "ProjectedConsumer", dependencies: [.product(name: "ScenarioKernelSwiftUI", package: "ScenarioKernelSwiftUI")], resources: [.copy("authority")])])
