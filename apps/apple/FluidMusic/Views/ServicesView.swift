import AVKit
import SafariServices
import SwiftUI
import WebKit

// Settings › Services, and playing YouTube, Spotify and SoundCloud results.
// YouTube videos stream through your server (yt-dlp finds the stream, server
// watch.rs) into the system video player; YouTube's own embedded player is
// offered when that fails, and plays songs from YouTube while the downloader
// is off. Same rules as the desktop and Android apps.

private struct ServiceTile: View {
    let s: Service
    var size: CGFloat = 29

    var body: some View {
        Text(String(s.name.prefix(1)))
            .font(.system(size: size * 0.5, weight: .bold))
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(Color(hex: s.color), in: RoundedRectangle(cornerRadius: size * 0.24, style: .continuous))
    }
}

private func status(_ settings: Settings, _ s: Service) -> String {
    let p = settings.prefs(s.id)
    if !p.on { return "Off" }
    if s.keyHelp != nil && !p.hasKey { return "Needs its client ID and secret" }
    return "On"
}

struct ServicesSettings: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        Form {
            if app.inDecoy {
                Text("Nothing is looked up in this mode.").foregroundStyle(.secondary)
            } else {
                Section {
                    ForEach(app.settings.addedServices) { s in
                        NavigationLink { ServicePage(id: s.id) } label: {
                            HStack(spacing: 12) {
                                ServiceTile(s: s)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(s.name)
                                    Text(s.line).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                                }
                                Spacer()
                                Text(status(app.settings, s)).font(.footnote).foregroundStyle(.secondary)
                            }
                        }
                    }
                } footer: {
                    Text("Every service goes through your server, and every lookup is listed under Privacy. Only the words you type, or genre and artist names, are sent. Never what you play or who you are.")
                }
                let more = app.settings.servicesToAdd
                if !more.isEmpty {
                    Section("Add a service") {
                        ForEach(more) { s in
                            HStack(spacing: 12) {
                                ServiceTile(s: s)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(s.name)
                                    Text(s.line).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                                }
                                Spacer()
                                Button("Add") {
                                    app.updateSettings { $0.setService(s.id) { p in p.added = true; p.on = true } }
                                }
                                .buttonStyle(.borderless)
                            }
                        }
                    }
                }
            }
        }
        .navigationTitle("Services")
    }
}

struct ServicePage: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let id: String
    @State private var clientId = ""
    @State private var secret = ""

    private func bind(_ get: @escaping (ServicePrefs) -> Bool, _ set: @escaping (inout ServicePrefs, Bool) -> Void) -> Binding<Bool> {
        Binding(get: { get(app.settings.prefs(id)) }, set: { v in app.updateSettings { $0.setService(id) { p in set(&p, v) } } })
    }

    var body: some View {
        if let s = serviceOf(id) {
            let p = app.settings.prefs(id)
            Form {
                Section {
                    HStack(spacing: 14) {
                        ServiceTile(s: s, size: 52)
                        VStack(alignment: .leading, spacing: 4) {
                            Text(s.name).font(.title3.bold())
                            Text(s.caps.joined(separator: " · ")).font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                    Text(s.what).font(.subheadline)
                }
                Section {
                    Toggle("On", isOn: bind({ $0.on }, { $0.on = $1 }))
                    if s.searchable { Toggle("Use in search", isOn: bind({ $0.search }, { $0.search = $1 })).disabled(!p.on) }
                    if s.homeShelves { Toggle("Suggestions on Home", isOn: bind({ $0.home }, { $0.home = $1 })).disabled(!p.on) }
                }
                if let help = s.keyHelp {
                    Section {
                        TextField("Client ID", text: $clientId).textInputAutocapitalization(.never).autocorrectionDisabled()
                        SecureField("Client secret", text: $secret)
                        Button("Save") {
                            app.updateSettings { $0.setService(id) { q in
                                q.clientId = clientId.trimmingCharacters(in: .whitespaces)
                                q.clientSecret = secret.trimmingCharacters(in: .whitespaces)
                            } }
                        }
                        .disabled(clientId == p.clientId && secret == p.clientSecret)
                        if p.hasKey {
                            Button("Clear", role: .destructive) {
                                clientId = ""
                                secret = ""
                                app.updateSettings { $0.setService(id) { q in q.clientId = ""; q.clientSecret = "" } }
                            }
                        }
                    } header: { Text("Client ID and secret") } footer: {
                        Text(help + " Kept in your profile, encrypted, and synced to your other devices. Sent only to your server, which uses it to search.")
                    }
                }
                Section {
                    Text(s.sends)
                } header: { Text("What it sends") }
                Section {
                    Button("Remove", role: .destructive) {
                        app.updateSettings { $0.setService(id) { q in q.added = false; q.on = false } }
                        dismiss()
                    }
                } footer: { Text("You can add it back under Add a service.") }
            }
            .navigationTitle(s.name)
            .onAppear {
                clientId = p.clientId
                secret = p.clientSecret
            }
        }
    }
}

// MARK: playing results in each service's own player

/// Spotify's, SoundCloud's or YouTube's own player, in a page with an address of its own (their players need one).
struct EmbedWeb: UIViewRepresentable {
    let src: String

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let c = WKWebViewConfiguration()
        c.allowsInlineMediaPlayback = true
        c.mediaTypesRequiringUserActionForPlayback = []
        let w = WKWebView(frame: .zero, configuration: c)
        w.navigationDelegate = context.coordinator
        w.isOpaque = false
        w.backgroundColor = .black
        let safe = src.replacingOccurrences(of: "\"", with: "%22").replacingOccurrences(of: "<", with: "%3C")
        let html = """
        <!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
        <style>html,body{margin:0;height:100%;background:#000}iframe{border:0;width:100%;height:100%}</style></head>
        <body><iframe src="\(safe)" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></body></html>
        """
        w.loadHTMLString(html, baseURL: URL(string: "https://io.github.lin8x.fluidmusic/"))
        return w
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    final class Coordinator: NSObject, WKNavigationDelegate {
        /// Links inside the player (the service's logo, "Watch on YouTube") open in the browser instead.
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            if action.navigationType == .linkActivated, let u = action.request.url {
                UIApplication.shared.open(u)
                decisionHandler(.cancel)
            } else {
                decisionHandler(.allow)
            }
        }
    }
}

/// What the YouTube area shows.
private enum WatchState: Equatable {
    case loading
    case stream(URL)
    case failed(String)
    case embed
}

struct EmbedSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(AppModel.self) private var app
    let hit: ExternalHit
    var findCopy: (String) -> Void
    @State private var watch: WatchState = .loading
    @State private var tries = 0
    @State private var player: AVPlayer?

    private var isYouTube: Bool { hit.service == ServiceIds.youtube }

    private func resolve() async {
        guard isYouTube, let api = app.api else { watch = .embed; return }
        watch = .loading
        do {
            let s = try await api.watchYoutube(hit.id)
            guard let u = api.watchStreamURL(s.id) else { watch = .failed("the stream's address didn't work"); return }
            let p = AVPlayer(url: u)
            player = p
            watch = .stream(u)
            p.play()
        } catch {
            let why = (error as? ApiError)?.message ?? error.localizedDescription
            watch = .failed(why.trimmingCharacters(in: CharacterSet(charactersIn: ".")))
        }
    }

    @ViewBuilder private var youtubeArea: some View {
        switch watch {
        case .loading:
            ZStack(alignment: .bottomLeading) {
                Color.black
                if let img = hit.image, let u = app.api?.mediaImageURL(img) {
                    AsyncImage(url: u) { i in i.resizable().scaledToFill() } placeholder: { Color.clear }
                }
                Text("Getting it from YouTube, this takes a few seconds…").font(.caption).foregroundStyle(.white)
                    .padding(.horizontal, 10).padding(.vertical, 4)
                    .background(.black.opacity(0.6), in: Capsule()).padding(10)
            }
        case .stream:
            VideoPlayer(player: player)
        case .failed(let why):
            VStack(spacing: 10) {
                Text("Can't play this here: \(why).").font(.footnote).multilineTextAlignment(.center).foregroundStyle(.white)
                HStack {
                    Button("Try again") { tries += 1 }.buttonStyle(.borderedProminent)
                    Button("Use YouTube's player") { watch = .embed }.buttonStyle(.bordered)
                }
            }
            .padding()
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.black)
        case .embed:
            if let e = hit.embed { EmbedWeb(src: e) }
        }
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 14) {
                if isYouTube {
                    youtubeArea
                        .frame(maxWidth: .infinity)
                        .frame(height: 230)
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                        .task(id: tries) { await resolve() }
                        .onDisappear { player?.pause() }
                } else if let e = hit.embed {
                    EmbedWeb(src: e)
                        .frame(maxWidth: .infinity)
                        .frame(height: 352)
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text(hit.title).font(.headline)
                    if let a = hit.artist { ArtistLine(parts: nameParts(a, known: app.knownArtists), color: .secondary) }
                    Text(isYouTube ? "Streams through your server. Nothing is saved." : "Plays in \(externalNames[hit.service] ?? hit.service)'s own player. Nothing is saved.").font(.footnote).foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                HStack {
                    Button("Find a copy") {
                        dismiss()
                        findCopy(hit.copyQuery)
                    }
                    .buttonStyle(.bordered)
                    if let u = URL(string: hit.url) {
                        Link("Open in \(externalNames[hit.service] ?? "the app")", destination: u).buttonStyle(.bordered)
                    }
                }
                Spacer()
            }
            .padding()
            .navigationTitle(externalNames[hit.service] ?? "Player")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }
}

/// One result from another service in Search.
/// A playlist found online: tap to open it, or download every song.
struct ExternalPlaylistRow: View {
    @Environment(AppModel.self) private var app
    let list: ExternalPlaylist

    var body: some View {
        HStack(spacing: 12) {
            NavigationLink(value: Dest.onlinePlaylist(list)) {
                HStack(spacing: 12) {
                    ZStack {
                        Color.gray.opacity(0.25)
                        if let img = list.image, let u = app.api?.mediaImageURL(img) {
                            AsyncImage(url: u) { i in i.resizable().scaledToFill() } placeholder: { Color.clear }
                        } else {
                            Image(systemName: "music.note.list").foregroundStyle(.secondary)
                        }
                    }
                    .frame(width: 48, height: 48)
                    .clipShape(RoundedRectangle(cornerRadius: 6))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(list.title).lineLimit(1)
                        Text(list.line).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
                    }
                    Spacer()
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Shows its songs")
            DownloadPlaylistButton(list: list, label: "Download")
        }
        .task { if app.ytReady == nil { await app.checkDownloader() } }
    }
}

/// Downloads every song of a playlist and makes it a playlist of yours, then says how it's going.
struct DownloadPlaylistButton: View {
    @Environment(AppModel.self) private var app
    let list: ExternalPlaylist
    let label: String
    /// On the playlist's own page, the album you made from it is there too.
    var page = false
    @State private var busy = false
    @State private var album: PlaylistAlbum?

    var body: some View {
        if app.canManage && app.ytReady != nil && (list.service == ServiceIds.youtube || list.service == ServiceIds.soundcloud) {
            let mine = app.downloadedList(list.url)
            let at = mine.flatMap { listProgress($0, server: app.serverKey, jobs: app.saves.jobs) }
            if let mine, let at, at.live || at.have == at.total {
                NavigationLink(value: Dest.playlist(mine.id)) { Text(at.live ? "\(at.have) of \(at.total)…" : "In your library") }
                    .buttonStyle(.bordered)
            } else {
                let mine = album?.album_id
                HStack(spacing: 10) {
                    if let mine { NavigationLink(value: Dest.album(mine)) { Text("Open your album") }.buttonStyle(.bordered) }
                    Button(busy ? "Reading…" : mine != nil ? "Add new songs" : label, action: start).buttonStyle(.bordered).disabled(busy)
                }
                // An older server has none.
                .task(id: list.url) { album = page ? (try? await app.api?.playlistAlbum(list.url)) ?? nil : nil }
            }
        }
    }

    private func start() {
        guard app.ytReady == true else {
            app.showToast("To download playlists, turn on the YouTube downloader on your server (Settings › Services on your computer).")
            return
        }
        busy = true
        Task {
            // The songs' names find the ones you already have from somewhere else.
            let hits = try? await app.readPlaylist(list).songs
            await app.downloadPlaylist(list.url, title: list.title, hits: hits ?? [])
            busy = false
        }
    }
}

/// On a playlist downloaded from online, the songs that aren't here yet.
struct StillComing: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    let list: Playlist
    @State private var busy = false

    private var brought: Bool {
        guard let o = list.online else { return false }
        return o.url.hasPrefix("import:") || o.songs.contains { $0.waiting || $0.missing }
    }

    var body: some View {
        // One brought over from another app: its songs play from YouTube, and can be saved once they're found.
        let brought = self.brought
        let songs = brought ? toSave(list) : []
        if app.active?.preview != true, !app.inDecoy, !brought || !songs.isEmpty,
           let at = listProgress(list, server: app.serverKey, jobs: app.saves.jobs), at.have < at.total {
            let left = at.total - at.have
            let total = brought ? at.have + songs.count : at.total
            let paused = app.saves.paused
            VStack(alignment: .leading, spacing: 8) {
                if at.live {
                    Text("\(paused == true ? "Downloads are stopped" : "Downloading"): \(at.have) of \(total) songs are here.").foregroundStyle(pal.muted)
                    if app.canManage, let paused {
                        HStack(spacing: 10) {
                            FMButton(title: paused ? "Continue" : "Stop", primary: paused) { Task { await app.saves.pause(app, !paused) } }
                            if paused { FMButton(title: "Cancel the rest", danger: true) { Task { await app.saves.cancelRest(app) } } }
                        }
                    }
                } else if !brought {
                    Text(at.have > 0 ? "\(left) \(left == 1 ? "song" : "songs") didn't download." : "These songs play from YouTube.")
                        .foregroundStyle(pal.muted)
                }
                if !at.live, app.canManage, app.ytReady == true, let url = list.online?.url {
                    FMButton(title: brought ? "Download \(songCount(songs.count))" : busy ? "Reading…" : at.have > 0 ? "Try again" : "Download them", enabled: !busy) {
                        busy = true
                        Task {
                            if brought { _ = await app.downloadSongs(songs) } else { await app.downloadPlaylist(url) }
                            busy = false
                        }
                    }
                }
            }
            .task {
                if app.ytReady == nil { await app.checkDownloader() }
                if app.canManage { app.saves.watch(app) }
            }
        }
    }
}

struct ExternalRow: View {
    @Environment(AppModel.self) private var app
    let hit: ExternalHit
    /// Shown before the service's name.
    var detail: String? = nil

    var body: some View {
        HStack(spacing: 12) {
            ZStack {
                Color.gray.opacity(0.25)
                if let img = hit.image, let u = app.api?.mediaImageURL(img) {
                    AsyncImage(url: u) { i in i.resizable().scaledToFill() } placeholder: { Color.clear }
                }
            }
            .frame(width: 48, height: 48)
            .clipShape(RoundedRectangle(cornerRadius: 6))
            VStack(alignment: .leading, spacing: 2) {
                Text(hit.title).lineLimit(1)
                let len = hit.duration_ms.map { ms in String(format: "%d:%02d", Int(ms / 60000), Int(ms / 1000 % 60)) }
                let rest = [detail, externalNames[hit.service], len].compactMap { $0 }.joined(separator: " · ")
                SongLine(instrumental: hit.instrumental) {
                    ArtistLine(parts: nameParts(hit.artist, known: app.knownArtists), rest: (hit.artist ?? "").isEmpty ? rest : " · \(rest)", color: .secondary)
                        .font(.footnote).lineLimit(1)
                }
            }
            Spacer()
        }
        .contentShape(Rectangle())
    }
}
