import Photos
import SwiftUI
import UIKit
import WebKit

// Rewind: the card on Home, and the show. The show is the same page as on the
// desktop and the web (apps/rewind/rewind.html, made from apps/desktop/src/rewind),
// opened over everything else. It gets your history and songs from here, plays
// clips from your own server, and nothing it's given leaves the phone.

private let ink = Color(red: 0x17 / 255, green: 0x12 / 255, blue: 0x0E / 255)
private let cream = Color(red: 1, green: 0xF1 / 255, blue: 0xD6 / 255)
private let tape: [Color] = [
    Color(red: 1, green: 0x4B / 255, blue: 0x1F / 255),
    Color(red: 1, green: 0xCB / 255, blue: 0x2E / 255),
    Color(red: 1, green: 0x9B / 255, blue: 0xD2 / 255),
    Color(red: 0x8F / 255, green: 0xCB / 255, blue: 1),
    Color(red: 0xC6 / 255, green: 0xF6 / 255, blue: 0x2E / 255),
    cream,
]

private func plural(_ x: Int, _ word: String) -> String { "\(x.formatted()) \(word)\(x == 1 ? "" : "s")" }

extension AppModel {
    /// The year's Rewind, or nil with no history (and always in decoy mode).
    func rewind(year: Int? = nil) -> Rewind? {
        if inDecoy { return nil }
        let h = viewData.history ?? []
        guard let y = year ?? rewindYears(h).first else { return nil }
        let genres = Dictionary(visibleTracks.map { ($0.id, $0.genre) }, uniquingKeysWith: { a, _ in a })
        let artists = Dictionary(visibleTracks.map { ($0.id, ($0.artists ?? []).map(\.name)) }, uniquingKeysWith: { a, _ in a })
        return buildRewind(h, year: y, genreOf: { genres[$0] ?? nil }, artistsOf: { artists[$0] ?? [] })
    }
}

/// "Your year in music" on Home.
struct RewindCard: View {
    @Environment(AppModel.self) private var app
    @State private var open = false

    var body: some View {
        if let r = app.rewind(), r.plays > 0 {
            let top = r.topSongs.first
            let times = top.map { $0.plays == 1 ? "once" : plural($0.plays, "time") } ?? ""
            let minutes = r.minutes == 0 ? "Under a minute" : plural(r.minutes, "minute")
            VStack(alignment: .leading, spacing: 8) {
                Text("Your \(String(r.year)), played back").font(.system(.title, weight: .black))
                Text("\(minutes), \(plural(r.artists, "artist")) and one song you played \(times): \(top?.title ?? "").")
                    .font(.subheadline)
                Button { open = true } label: {
                    Label("Play my Rewind", systemImage: "play.fill").font(.subheadline.bold()).foregroundStyle(ink)
                        .padding(.horizontal, 18).padding(.vertical, 12)
                        .background(cream)
                }
                .buttonStyle(.plain)
                .padding(.top, 4)
                Reels()
                    .aspectRatio(2, contentMode: .fit)
                    .frame(maxWidth: 320)
                    .frame(maxWidth: .infinity)
                    .padding(.top, 14)
                    .accessibilityHidden(true)
            }
            .foregroundStyle(cream)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(20)
            .background(ink, in: RoundedRectangle(cornerRadius: 12))
            .fullScreenCover(isPresented: $open) { RewindStories() }
        }
    }
}

/// Tape wound round two reels, which wind on for a moment when they come into view.
private struct Reels: View {
    @Environment(AppModel.self) private var app
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var turn = 0.0

    var body: some View {
        GeometryReader { box in
            let h = box.size.height
            let band = h / 2 * 0.115
            let hole = h / 2 - CGFloat(tape.count) * band
            ZStack {
                ForEach(Array(tape.reversed().enumerated()), id: \.offset) { i, c in
                    Capsule().fill(c).padding(CGFloat(i) * band)
                }
                Capsule().fill(ink).padding(CGFloat(tape.count) * band)
                reel(hole * 0.86).position(x: h / 2, y: h / 2)
                reel(hole * 0.86).position(x: box.size.width - h / 2, y: h / 2)
            }
        }
        .onAppear {
            guard !reduceMotion, !app.settings.calm else { return }
            withAnimation(.timingCurve(0.16, 1, 0.3, 1, duration: 2.6)) { turn -= 540 }
        }
    }

    private func reel(_ r: CGFloat) -> some View {
        ZStack {
            Circle().fill(cream)
            Circle().fill(ink).scaleEffect(0.33)
            ForEach(0..<6, id: \.self) { k in
                Rectangle().fill(ink)
                    .frame(width: r * 0.22, height: r * 0.48)
                    .offset(y: -r * 0.8)
                    .rotationEffect(.degrees(Double(k) * 60))
            }
        }
        .frame(width: r * 2, height: r * 2)
        .rotationEffect(.degrees(turn))
    }
}

/// The show, over everything else.
struct RewindStories: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var page: String?
    @State private var wasPlaying = false

    var body: some View {
        ZStack {
            ink.ignoresSafeArea()
            if let page, let url = app.api?.conn.url {
                RewindPage(html: page, url: url, app: app, close: { dismiss() }).ignoresSafeArea()
            }
        }
        .statusBarHidden()
        .persistentSystemOverlays(.hidden)
        .onAppear {
            // Your own music waits while the show plays, and carries on after.
            wasPlaying = player.playing
            if wasPlaying { player.toggle() }
        }
        .onDisappear { if wasPlaying && !player.playing { player.toggle() } }
        .task {
            // Put together once, so a sync in the middle of the show doesn't start it over.
            guard page == nil else { return }
            guard !app.inDecoy, let api = app.api, !(app.viewData.history ?? []).isEmpty else { return dismiss() }
            let given = RewindGiven(app: app, conn: api.conn, still: reduceMotion || app.settings.calm)
            page = await Task.detached { rewindPage(given) }.value
            if page == nil { dismiss() }
        }
    }
}

/// What the page is given (phone.tsx, `Given`).
struct RewindGiven: Encodable, Sendable {
    var history: [HistoryEntry]
    var tracks: [Track]
    var url: String
    var token: String
    var files: [String: String]
    var transcoding: Bool
    var format = "aac"
    var normalize: Bool
    var calm: Bool
    var lyricsOnline: Bool
    var playlists: [String]

    @MainActor
    init(app: AppModel, conn: ServerConn, still: Bool) {
        history = app.viewData.history ?? []
        tracks = app.visibleTracks
        url = conn.url
        token = conn.token
        // Songs kept on this phone: the page asks for each one when it needs it.
        let kept = tracks.filter { app.downloads.has(app.downloadServer, $0) }
        files = Dictionary(kept.map { (String($0.id), "") }, uniquingKeysWith: { a, _ in a })
        transcoding = app.health?.transcoding ?? false
        normalize = app.settings.normalize
        calm = still
        lyricsOnline = app.settings.lyricsOnline
        playlists = app.viewData.playlists.map(\.name)
    }
}

/// The page with its data in it, or nil if it's missing from the app.
func rewindPage<Given: Encodable>(_ given: Given) -> String? {
    guard let file = Bundle.main.url(forResource: "rewind", withExtension: "html"),
          let html = try? String(contentsOf: file, encoding: .utf8),
          let json = try? JSONEncoder().encode(given) else { return nil }
    // No "<" in the data, so nothing in a song's name can end the script it's in.
    let data = String(decoding: json, as: UTF8.self).replacingOccurrences(of: "<", with: "\\u003c")
    return html.replacingOccurrences(of: "\"__REWIND__\"", with: data)
}

/// What the page says back (phone.tsx, `Message`).
private struct RewindSays: Decodable {
    var `do`: String
    var id: Int64?
    var name: String?
    var ids: [Int64]?
    var data: String?
}

private struct RewindPage: UIViewRepresentable {
    let html: String
    let url: String
    let app: AppModel
    let close: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(app: app, close: close) }

    func makeUIView(context: Context) -> WKWebView {
        let c = WKWebViewConfiguration()
        c.allowsInlineMediaPlayback = true
        c.mediaTypesRequiringUserActionForPlayback = []
        c.websiteDataStore = .nonPersistent()
        c.userContentController.add(context.coordinator, name: "rewind")
        let w = WKWebView(frame: .zero, configuration: c)
        w.navigationDelegate = context.coordinator
        w.isOpaque = false
        w.backgroundColor = .clear
        w.scrollView.isScrollEnabled = false
        w.scrollView.contentInsetAdjustmentBehavior = .never
        context.coordinator.web = w
        w.loadHTMLString(html, baseURL: URL(string: url + "/"))
        return w
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    static func dismantleUIView(_ uiView: WKWebView, coordinator: Coordinator) {
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: "rewind")
        uiView.stopLoading()
        uiView.loadHTMLString("", baseURL: nil)
    }

    @MainActor
    final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
        let app: AppModel
        let close: () -> Void
        weak var web: WKWebView?

        init(app: AppModel, close: @escaping () -> Void) {
            self.app = app
            self.close = close
        }

        /// The show has no links; nothing else opens in here.
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            decisionHandler(action.navigationType == .other ? .allow : .cancel)
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard let text = message.body as? String, let m = try? JSONDecoder().decode(RewindSays.self, from: Data(text.utf8)) else { return }
            switch m.do {
            case "close":
                close()
            case "playlist":
                let byId = Dictionary(app.visibleTracks.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
                app.createPlaylist(m.name ?? "", adding: (m.ids ?? []).compactMap { byId[$0] })
            case "image":
                let png = m.data.flatMap { Data(base64Encoded: $0) }
                Task { reply("image", await Self.addToPhotos(png) ? "true" : "false") }
            case "song":
                guard let id = m.id else { return }
                let file = app.visibleTracks.first { $0.id == id }.flatMap { app.downloads.file(app.downloadServer, $0) }
                Task {
                    let sound = await Task.detached { file.flatMap { try? Data(contentsOf: $0) }?.base64EncodedString() }.value
                    reply("song:\(id)", sound.map { "\"\($0)\"" } ?? "null")
                }
            default:
                break
            }
        }

        /// `answer` is JavaScript: true, false, null or a base64 string.
        private func reply(_ to: String, _ answer: String) {
            web?.evaluateJavaScript("REWIND_REPLY('\(to)', \(answer)); null", completionHandler: nil)
        }

        /// Asks to add to your photos the first time, and only ever adds.
        private nonisolated static func addToPhotos(_ png: Data?) async -> Bool {
            guard let png else { return false }
            let allowed = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
            guard allowed == .authorized || allowed == .limited else { return false }
            do {
                try await PHPhotoLibrary.shared().performChanges {
                    PHAssetCreationRequest.forAsset().addResource(with: .photo, data: png, options: nil)
                }
                return true
            } catch {
                return false
            }
        }
    }
}
