import BackgroundTasks
import FluidVault
import Foundation
import Observation
import UIKit
import UserNotifications

/// Update checks for the iPhone and iPad app. iOS apps can't install their own
/// updates, so FluidMusic checks GitHub for a newer release (daily by default,
/// in background refresh, at a time iOS picks) and hands off to whatever
/// installed it: AltStore or SideStore for the sideloaded .ipa, TestFlight, or
/// the App Store. The check sends a plain request and nothing about you.
@MainActor
@Observable
final class UpdateEngine {
    static let taskId = "io.github.lin8x.fluidmusic.refresh"
    static let repo = "Lin8x/FluidMusic"
    static let altStoreSource = "https://raw.githubusercontent.com/Lin8x/FluidMusic/main/packaging/altstore/source.json"

    enum Source: String { case appStore = "App Store", testFlight = "TestFlight", sideload = "Sideloaded (AltStore or SideStore)" }
    enum Status: Equatable { case idle, checking, upToDate, available, failed(String) }

    struct Release: Equatable {
        let version: String
        let notes: String
    }

    var status: Status = .idle
    var latest: Release?
    var interval: String { didSet { defaults.set(interval, forKey: "upd.interval"); schedule() } }
    var channel: String { didSet { defaults.set(channel, forKey: "upd.channel") } }
    var lastCheck: Date? { didSet { defaults.set(lastCheck, forKey: "upd.last") } }

    private let defaults = UserDefaults.standard

    init() {
        interval = defaults.string(forKey: "upd.interval") ?? "daily"
        channel = defaults.string(forKey: "upd.channel") ?? "stable"
        lastCheck = defaults.object(forKey: "upd.last") as? Date
    }

    var version: String { Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.0.0" }

    var source: Source {
        guard let receipt = Bundle.main.appStoreReceiptURL else { return .sideload }
        if receipt.lastPathComponent == "sandboxReceipt" { return .testFlight }
        return FileManager.default.fileExists(atPath: receipt.path) ? .appStore : .sideload
    }

    // MARK: Checking

    private struct GitHubRelease: Decodable {
        let tag_name: String
        let draft: Bool
        let prerelease: Bool
        let body: String?
    }

    /// The newest release on the channel that's newer than `current`.
    nonisolated static func pick(_ list: [(tag: String, draft: Bool, pre: Bool, notes: String)], current: String, beta: Bool) -> Release? {
        var best: Release?
        for r in list where !r.draft && (beta || !r.pre) {
            let v = r.tag.hasPrefix("v") ? String(r.tag.dropFirst()) : r.tag
            guard releaseIsNewer(current: best?.version ?? current, candidate: v) else { continue }
            best = Release(version: v, notes: r.notes)
        }
        return best
    }

    func check() async {
        status = .checking
        defer { lastCheck = Date() }
        do {
            var req = URLRequest(url: URL(string: "https://api.github.com/repos/\(Self.repo)/releases?per_page=20")!)
            req.setValue("FluidMusic-iOS", forHTTPHeaderField: "User-Agent")
            req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard (resp as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
            let list = try JSONDecoder().decode([GitHubRelease].self, from: data)
            latest = Self.pick(list.map { ($0.tag_name, $0.draft, $0.prerelease, $0.body ?? "") }, current: version, beta: channel == "beta")
            status = latest == nil ? .upToDate : .available
        } catch {
            status = .failed("Couldn't reach GitHub. Check your connection and try again.")
        }
    }

    // MARK: Updating

    /// Opens whatever installs the update.
    func openUpdate() {
        let enc = Self.altStoreSource.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
        let candidates: [String]
        switch source {
        case .testFlight: candidates = ["itms-beta://"]
        case .appStore: candidates = ["itms-apps://apps.apple.com/search?term=FluidMusic"]
        case .sideload: candidates = ["altstore://source?url=\(enc)", "sidestore://source?url=\(enc)"]
        }
        let fallback = URL(string: "https://github.com/\(Self.repo)/releases/latest")!
        for c in candidates {
            if let u = URL(string: c), UIApplication.shared.canOpenURL(u) {
                UIApplication.shared.open(u)
                return
            }
        }
        UIApplication.shared.open(fallback)
    }

    // MARK: Background checks

    func registerBackgroundTask() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: Self.taskId, using: nil) { task in
            Task { @MainActor in
                self.schedule()
                await self.check()
                if self.status == .available, let r = self.latest { await self.notify(r) }
                task.setTaskCompleted(success: true)
            }
        }
        schedule()
    }

    /// Asks iOS for the next background check: daily or weekly plus up to an
    /// hour of jitter. iOS decides the exact time.
    func schedule() {
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: Self.taskId)
        guard interval != "manual" else { return }
        let period: TimeInterval = interval == "weekly" ? 7 * 86_400 : 86_400
        let req = BGAppRefreshTaskRequest(identifier: Self.taskId)
        req.earliestBeginDate = Date(timeIntervalSinceNow: period + .random(in: 0...3600))
        try? BGTaskScheduler.shared.submit(req)
    }

    func askToNotify() async {
        _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])
    }

    private func notify(_ r: Release) async {
        let c = UNMutableNotificationContent()
        c.title = "FluidMusic \(r.version) is available"
        c.body = source == .sideload ? "Open AltStore or SideStore to update." : "Open FluidMusic to update."
        let req = UNNotificationRequest(identifier: "update-\(r.version)", content: c, trigger: nil)
        try? await UNUserNotificationCenter.current().add(req)
    }

    /// Version and settings for a bug report. No names, addresses, tokens or library.
    func diagnostics(connected: Bool) -> String {
        [
            "FluidMusic: \(version)",
            "Install: \(source.rawValue)",
            "iOS: \(UIDevice.current.systemVersion)",
            "Device: \(UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone")",
            "Updates: \(interval), \(channel)",
            "Can verify updates: \(releaseHasKey())",
            "Connected to a server: \(connected)",
        ].joined(separator: "\n")
    }
}
