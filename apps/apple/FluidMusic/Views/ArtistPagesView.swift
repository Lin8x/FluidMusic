import SwiftUI

// Artists' names, wherever they show up: tapping one opens the artist's page,
// never the song or card it's on. And the page of an artist you have no songs
// by. The same as Android's ui/ArtistPages.kt.

/// Somewhere to go from anywhere in the app. MainView goes there, and whatever is over it closes.
struct GoTo: Equatable {
    enum Place: Equatable { case dest(Dest), search(String) }
    let place: Place
    private let id = UUID()

    init(_ place: Place) { self.place = place }
}

extension AppModel {
    /// Opens an artist's page: yours if they're in your library, else the one by name.
    func openArtist(_ a: ArtistTarget) { goTo = GoTo(.dest(artistDest(a))) }

    func artistDest(_ a: ArtistTarget) -> Dest {
        let name = plainName(a.name)
        return (a.id ?? libraryArtist(name)?.id).map { .artist($0) } ?? .artistNamed(name)
    }

    func libraryArtist(_ name: String) -> Artist? {
        let key = artistNameKey(name)
        return visibleArtists.first { artistNameKey($0.name) == key }
    }

    /// Your artists' names, to tell "A & B" the band from A and B.
    var knownArtists: Set<String> { Set(visibleArtists.map { $0.name.lowercased() }) }
}

private struct OnArtistKey: EnvironmentKey { static let defaultValue: Dest? = nil }

extension EnvironmentValues {
    /// The artist whose page this is on: their own name doesn't open it again.
    var onArtist: Dest? {
        get { self[OnArtistKey.self] }
        set { self[OnArtistKey.self] = newValue }
    }
}

/// A line with artists' names to tap, with text around them.
struct ArtistLine: View {
    @Environment(AppModel.self) private var app
    @Environment(\.onArtist) private var onArtist
    let parts: [NamePart]
    var before = ""
    var rest = ""
    let color: Color

    private var text: AttributedString {
        var out = AttributedString(before)
        for (n, p) in parts.enumerated() {
            var a = AttributedString(p.text)
            if p.to != nil { a.link = URL(string: "fluidmusic-artist:\(n)") }
            out += a
        }
        return out + AttributedString(rest)
    }

    var body: some View {
        Text(text)
            .foregroundStyle(color)
            // Links take the tint, so the names look like the rest of the line.
            .tint(color)
            .environment(\.openURL, OpenURLAction { url in
                let n = Int(url.absoluteString.split(separator: ":").last ?? "") ?? -1
                if parts.indices.contains(n), let to = parts[n].to, app.artistDest(to) != onArtist { app.openArtist(to) }
                return .handled
            })
    }
}

/// Answers since the app started, so going back to an artist doesn't ask again.
@MainActor private var seenProfiles: [String: ArtistProfile] = [:]

/// An artist by name: their page in your library once they're there (after you save a song, say), else what's online.
struct NamedArtistView: View {
    @Environment(AppModel.self) private var app
    let name: String

    var body: some View {
        if let a = app.libraryArtist(name) { ArtistView(id: a.id) } else { ArtistOnlineView(name: name) }
    }
}

private struct ArtistOnlineView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    let name: String
    @State private var profile: ArtistProfile?
    @State private var hits: [ExternalHit] = []
    @State private var free: [Track] = []
    @State private var notes: [String] = []
    @State private var looking = true
    /// Their songs were found already, so coming back to the page doesn't ask again.
    @State private var found = false
    @State private var merging = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                ViewThatFits {
                    HStack(alignment: .bottom, spacing: 24) { photo(220); info }
                    VStack(alignment: .leading, spacing: 16) { photo(200); info }
                }
                if !app.inDecoy { songs }
                if let albums = profile?.albums, !albums.isEmpty { releases(albums) }
            }
            .padding()
        }
        .environment(\.onArtist, .artistNamed(name))
        .sheet(isPresented: $merging) { MergeArtistsView(name: name, id: nil) }
        .task(id: "\(name)-\(app.inDecoy)") { await loadProfile() }
        .task(id: "songs-\(name)-\(app.inDecoy)") { await loadSongs() }
        .task(id: app.canManage) { await app.checkDownloader() }
    }

    private func photo(_ size: CGFloat) -> some View {
        CoverView(trackId: nil, seed: name, size: size, round: true, picture: profile?.picture)
    }

    private var info: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("ARTIST").font(.caption.weight(.bold)).foregroundStyle(pal.ink2)
            Text(name).font(.largeTitle.bold())
            Text("No songs in your library").foregroundStyle(pal.muted)
            HStack {
                if !app.inDecoy { FMButton(title: "Search") { app.goTo = GoTo(.search(name)) } }
                // The same as an artist in your library, under another name or from another platform.
                if app.canManage { FMButton(title: "Merge artists") { merging = true } }
            }
        }
    }

    @ViewBuilder private var songs: some View {
        Text("Songs").font(.title2.bold())
        if looking {
            ProgressView("Looking for songs by \(name)…")
        } else if hits.isEmpty && free.isEmpty {
            Text(app.settings.externalRequest(name) == nil
                ? "Turn on YouTube, SoundCloud or Spotify in Settings › Services to see \(name)'s songs here. Only the artist's name is sent."
                : "No songs by \(name) found online.").foregroundStyle(pal.muted)
        }
        ForEach(free.indices, id: \.self) { i in PluginSongRow(list: free, i: i) }
        ForEach(hits) { h in ExternalSongRow(hit: h) }
        ForEach(notes, id: \.self) { Text($0).font(.footnote).foregroundStyle(pal.muted) }
    }

    @ViewBuilder private func releases(_ albums: [ArtistAlbum]) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Albums and singles").font(.title2.bold())
            Text("From Deezer. Tap one to search for it").font(.footnote).foregroundStyle(pal.muted)
        }
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 16)], spacing: 18) {
            ForEach(albums, id: \.url) { a in
                Button { app.goTo = GoTo(.search("\(name) \(a.title)")) } label: {
                    VStack(alignment: .leading, spacing: 4) {
                        CoverView(trackId: nil, seed: a.title, radius: 8, picture: a.image)
                        Text(a.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                        Text(a.sub).font(.footnote).foregroundStyle(pal.muted).lineLimit(1)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Search for \(a.title) by \(name)")
            }
        }
    }

    /// Their photo and releases, behind the same switches as looking for their songs.
    private func loadProfile() async {
        guard !app.inDecoy, app.settings.externalRequest(name) != nil, let api = app.api else { profile = nil; return }
        if let p = seenProfiles[name] { profile = p; return }
        // An older server, or Deezer is away: the page does without.
        guard let p = try? await api.externalArtist(name) else { return }
        app.logLookups(p.lookups)
        seenProfiles[name] = p
        profile = p
    }

    private func loadSongs() async {
        guard !app.inDecoy, let api = app.api else { looking = false; return }
        if found { return }
        looking = true
        if let req = app.settings.externalRequest(name) {
            do {
                let r = try await api.externalSearch(req)
                app.logLookups(r.lookups)
                hits = r.results.filter { foundIsBy(name, artist: $0.artist, title: $0.title) }
                notes = r.sources.compactMap { s in s.error.map { "\(externalNames[s.service] ?? s.service): \($0)" } }
            } catch {
                if Task.isCancelled { return }
                notes = [error.localizedDescription]
            }
        }
        // Free music sources from Settings › Plugins (an older server has none).
        if let r = try? await api.pluginSearch(name) {
            app.logLookups(r.lookups)
            free = r.suggestions.map(\.track).filter { foundIsBy(name, artist: $0.artist, title: $0.displayTitle) }
        }
        if Task.isCancelled { return }
        looking = false
        found = true
    }
}

/// A free song a plugin found: tap to play, or the artist to see their page.
struct PluginSongRow: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    @Environment(\.pal) private var pal
    let list: [Track]
    let i: Int

    var body: some View {
        let t = list[i]
        let rest = [t.external?.source ?? "", t.external?.license ?? ""].filter { !$0.isEmpty }.map { " · \($0)" }.joined()
        HStack(spacing: 12) {
            TrackCoverView(t: t, size: 48)
            VStack(alignment: .leading, spacing: 2) {
                Text(t.displayTitle).font(.subheadline.weight(.semibold)).lineLimit(1)
                ArtistLine(parts: t.nameParts(known: app.knownArtists), rest: rest, color: pal.muted).font(.caption).lineLimit(1)
            }
            Spacer()
            SongMenu(t: t)
        }
        .tapRow { player.play(list, start: i) }
    }
}

/// A song on another service: tap to play it here, or the artist to see their page.
struct ExternalSongRow: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    @Environment(Player.self) private var player
    let hit: ExternalHit
    @State private var playing: ExternalHit?

    /// The server's YouTube downloader is off (it's unknown when you can't manage the server).
    private var off: Bool { app.ytReady == false }

    var body: some View {
        HStack(spacing: 4) {
            ExternalRow(hit: hit)
                .tapRow(perform: play)
                .contextMenu { actions }
            Menu { actions } label: {
                Image(systemName: "ellipsis").foregroundStyle(pal.muted).frame(width: 28, height: 28)
            }
            .accessibilityLabel("More for \(hit.title)")
        }
        .sheet(item: $playing) { h in EmbedSheet(hit: h) { app.goTo = GoTo(.search($0)) } }
        .onChange(of: app.goTo) { playing = nil }
    }

    /// The menu behind the three dots, and a long press.
    @ViewBuilder private var actions: some View {
        Button("Play", action: play)
        Button { app.goTo = GoTo(.dest(.foundInfo(hit.infoTrack, image: hit.image))) } label: { Label("Song info", systemImage: "info.circle") }
        ForEach(nameParts(hit.artist, known: app.knownArtists).compactMap(\.to), id: \.self) { a in
            Button { app.openArtist(a) } label: { Label("Go to \(plainName(a.name))", systemImage: "person") }
        }
        if app.canManage && (hit.service == ServiceIds.youtube || hit.service == ServiceIds.soundcloud) {
            Button("Download song") { save(video: false) }.disabled(off)
            if hit.service == ServiceIds.youtube {
                Button("Download video") { save(video: true) }.disabled(off)
            }
            if off { Text("Turn on the YouTube downloader in Settings › Services on your computer to download") }
        }
        Button("Find a copy") { app.goTo = GoTo(.search(hit.copyQuery)) }
        if let u = URL(string: hit.url) { Button("Open in \(externalNames[hit.service] ?? "the app")") { UIApplication.shared.open(u) } }
    }

    private func play() {
        // YouTube plays in FluidMusic's player from a temporary download on your server.
        if hit.service == ServiceIds.youtube {
            if off {
                app.showToast("To listen to YouTube here, turn on the YouTube downloader on your server (Settings › Services on your computer).")
            } else {
                player.play([hit.youtubeTrack])
                app.showToast("Getting it from YouTube. This takes a few seconds.")
            }
        } else if hit.embed != nil {
            playing = hit
        } else if let u = URL(string: hit.url) {
            UIApplication.shared.open(u)
        }
    }

    private func save(video: Bool) {
        Task {
            do {
                try await app.api?.startSiteDownload(hit.url, video: video)
                app.showToast(video ? "Downloading the video…" : "Downloading the song…")
            } catch {
                app.showToast(error.localizedDescription)
            }
        }
    }
}

extension View {
    /// A row that acts like a button but leaves the artists' names in it their own taps.
    func tapRow(perform action: @escaping () -> Void) -> some View {
        contentShape(Rectangle()).onTapGesture(perform: action).accessibilityAddTraits(.isButton)
    }
}
