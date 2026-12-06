// swift-tools-version:5.10
// The Rust vault (profiles, locks, decoy mode, sync and backup crypto) for the
// iPhone and iPad app. Run ../scripts/build-rust.sh on a Mac first: it builds
// ../build/FluidVaultFFI.xcframework and Sources/FluidVault/FluidVault.swift.
import PackageDescription

let package = Package(
    name: "FluidVault",
    platforms: [.iOS(.v17)],
    products: [
        .library(name: "FluidVault", targets: ["FluidVault"]),
    ],
    targets: [
        .binaryTarget(name: "FluidVaultFFI", path: "../build/FluidVaultFFI.xcframework"),
        .target(name: "FluidVault", dependencies: ["FluidVaultFFI"], path: "Sources/FluidVault"),
    ]
)
