// swift-tools-version: 5.10
import PackageDescription

let package = Package(
  name: "ScenarioKernelSwiftUI",
  platforms: [.macOS(.v14), .iOS(.v17)],
  products: [.library(name: "ScenarioKernelSwiftUI", targets: ["ScenarioKernelSwiftUI"])],
  targets: [
    .target(name: "ScenarioKernelSwiftUI"),
    .testTarget(name: "ScenarioKernelSwiftUITests", dependencies: ["ScenarioKernelSwiftUI"])
  ]
)
