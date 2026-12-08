import SwiftUI
import UIKit

struct AboutUpdatesView: View {
    @Environment(AppModel.self) private var app
    @Environment(UpdateEngine.self) private var updates
    @State private var intro = false

    var body: some View {
        @Bindable var u = updates
        Form {
            Section {
                Text("FluidMusic \(updates.version)")
                Text("Installed: \(updates.source.rawValue)").font(.footnote).foregroundStyle(.secondary)
                Text("A local-first, self-hostable music app. Free software under the Apache License 2.0. Your library, your servers, no accounts with us.")
                    .font(.footnote).foregroundStyle(.secondary)
                Button("Watch the intro again") { intro = true }
            }
            Section("Updates") {
                HStack {
                    VStack(alignment: .leading) {
                        Text(statusText)
                        Text(lastChecked).font(.footnote).foregroundStyle(.secondary)
                    }
                    Spacer()
                    if updates.status == .available {
                        Button("Update now") { updates.openUpdate() }.buttonStyle(.borderedProminent)
                    } else {
                        Button("Check") {
                            Task {
                                await updates.askToNotify()
                                await updates.check()
                            }
                        }
                        .disabled(updates.status == .checking)
                    }
                }
                if case let .failed(msg) = updates.status {
                    Text(msg).font(.footnote).foregroundStyle(.red)
                }
                if updates.status == .available, let r = updates.latest, !r.notes.isEmpty {
                    DisclosureGroup("What’s new") { Text(r.notes).font(.footnote) }
                }
                Picker("Check automatically", selection: $u.interval) {
                    Text("Every day").tag("daily")
                    Text("Every week").tag("weekly")
                    Text("Only when I check").tag("manual")
                }
                Picker("Channel", selection: $u.channel) {
                    Text("Stable").tag("stable")
                    Text("Beta").tag("beta")
                }
                Text(howText).font(.footnote).foregroundStyle(.secondary)
            }
            Section("Verification") {
                Text(updates.source == .sideload ? "Sideloaded" : "Signed by Apple")
                Text(updates.source == .sideload
                    ? "AltStore or SideStore re-signs the app with your own Apple ID. Check the .ipa against the signed SHA256SUMS before installing it (see docs/verify.md)."
                    : "Installed and checked by Apple.")
                    .font(.footnote).foregroundStyle(.secondary)
            }
            Section("Privacy") {
                LabeledContent("Analytics and tracking", value: "None")
                Text("FluidMusic never sends usage data anywhere. Update checks send a plain request to GitHub and nothing about you.")
                    .font(.footnote).foregroundStyle(.secondary)
                LabeledContent("Language", value: "English")
                Text("More languages are coming").font(.footnote).foregroundStyle(.secondary)
                Button("Copy diagnostics") {
                    UIPasteboard.general.string = updates.diagnostics(connected: app.conn != nil)
                    app.showToast("Copied")
                }
            }
        }
        .scrollContentBackground(.hidden)
        .navigationTitle("About and updates")
        .fullScreenCover(isPresented: $intro) { IntroView { intro = false } }
    }

    private var statusText: String {
        switch updates.status {
        case .idle: return "Check for updates"
        case .checking: return "Checking"
        case .upToDate: return "Up to date"
        case .available: return "FluidMusic \(updates.latest?.version ?? "") is ready"
        case .failed: return "Check for updates"
        }
    }

    private var lastChecked: String {
        guard let d = updates.lastCheck else { return "Not checked yet" }
        return "Last checked " + d.formatted(.relative(presentation: .named))
    }

    private var howText: String {
        switch updates.source {
        case .sideload: return "iOS doesn’t let apps install their own updates. Update now opens AltStore or SideStore with the FluidMusic source, which installs the new version. iOS decides when background checks run."
        case .testFlight: return "Update now opens TestFlight."
        case .appStore: return "Updates come from the App Store."
        }
    }
}
