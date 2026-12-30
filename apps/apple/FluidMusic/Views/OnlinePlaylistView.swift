import SwiftUI

/// What Search found and how its page was left. AppModel holds it, so going
/// to a playlist, another tab or another layout and back shows it again
/// without asking anyone twice. Only in memory, and gone with the profile.
@MainActor
@Observable
final class SearchKept {
    var res: SearchResults?
    var ext: ExternalResult?
    var plug: [Track] = []
    /// Show only playlists. Stays as you set it while you type.
    var onlyLists = false
    var allLists = false
    /// Only instrumentals, none of them, or both. Stays as you set it while you type.
    var vocals = Vocals.all
    /// The searches `ext` and `plug` answer.
    @ObservationIgnored var extFor: String?
    @ObservationIgnored var plugFor: String?
    /// Online playlists opened, by library and playlist.
    var opened: [String: OnlinePlaylist] = [:]

    func clear() {
        res = nil
        ext = nil
        plug = []
        onlyLists = false
        allLists = false
        vocals = .all
        extFor = nil
        plugFor = nil
        opened = [:]
    }
}

extension AppModel {
    func openedKey(_ list: ExternalPlaylist) -> String { "\(api?.conn.url ?? "") \(list.service):\(list.id)" }

    /// The songs of an online playlist, asked for once.
    func readPlaylist(_ list: ExternalPlaylist) async throws -> OnlinePlaylist {
        let key = openedKey(list)
        if let got = search.opened[key] { return got }
        guard let api else { throw URLError(.notConnectedToInternet) }
        let r = try await api.externalPlaylist(settings.playlistRequest(list))
        search.opened[key] = r
        logLookups(r.lookups ?? [])
        return r
    }
}

/// A playlist found online (YouTube, Spotify, SoundCloud), opened to see its
/// songs. YouTube's play one after the other in FluidMusic's own player.
struct OnlinePlaylistView: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    @Environment(\.pal) private var pal
    let list: ExternalPlaylist
    @State private var error: String?
    @State private var tries = 0
    /// Spotify's or SoundCloud's own player, for the whole playlist.
    @State private var playing: ExternalHit?

    private var name: String { externalNames[list.service] ?? list.service }
    private var youtube: Bool { list.service == ServiceIds.youtube }
    private var key: String { app.openedKey(list) }
    private var got: OnlinePlaylist? { app.search.opened[key] }
    private var songs: [ExternalHit] { got?.songs ?? [] }

    private var meta: String {
        let n = got?.count ?? list.count ?? got?.songs.count
        return [got?.owner ?? list.owner, n.map { $0 == 1 ? "1 song" : "\($0) songs" }].compactMap { $0 }.joined(separator: " · ")
    }

    var body: some View {
        let songs = self.songs
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                cover.frame(width: 200, height: 200).clipShape(RoundedRectangle(cornerRadius: 10))
                VStack(alignment: .leading, spacing: 6) {
                    Text("Playlist on \(name)".uppercased()).font(.caption.weight(.bold)).foregroundStyle(pal.ink2)
                    Text(got?.title ?? list.title).font(.largeTitle.bold())
                    Text(meta).foregroundStyle(pal.muted)
                }
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 10) {
                        if youtube {
                            FMButton(title: "Play", primary: true, enabled: !songs.isEmpty) { play(songs, at: 0) }
                            FMButton(title: "Shuffle", enabled: !songs.isEmpty) { play(songs, at: nil) }
                        } else if list.embed != nil {
                            FMButton(title: "Play in \(name)'s player", primary: true) { playing = whole }
                        }
                        DownloadPlaylistButton(list: list, label: "Download playlist", page: true)
                        FMButton(title: "Open on \(name)") {
                            if let u = URL(string: list.url) { UIApplication.shared.open(u) }
                        }
                    }
                }
                if let error {
                    Text(error).foregroundStyle(pal.muted)
                    FMButton(title: "Try again") { tries += 1 }
                } else if got == nil {
                    ProgressView("Getting the songs…")
                } else if songs.isEmpty {
                    Text("There are no songs in this playlist that can be played.").foregroundStyle(pal.muted)
                }
                LazyVStack(alignment: .leading, spacing: 12) {
                    // By place: a song can be in it twice.
                    ForEach(songs.indices, id: \.self) { i in
                        ExternalSongRow(hit: songs[i], playFrom: { player.play(songs.map(\.youtubeTrack), start: i) })
                    }
                }
                if got?.more == true {
                    Text("These are the first \(songs.count) songs. The rest are on \(name).").font(.footnote).foregroundStyle(pal.muted)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding()
        }
        .navigationTitle(list.title)
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $playing) { h in EmbedSheet(hit: h) { app.goTo = GoTo(.search($0)) } }
        .onChange(of: app.goTo) { playing = nil }
        .task(id: "\(key) \(tries)") { await load() }
    }

    private var whole: ExternalHit {
        ExternalHit(service: list.service, id: list.id, title: list.title, artist: list.owner, duration_ms: nil, image: list.image, url: list.url, embed: list.embed)
    }

    private var cover: some View {
        ZStack {
            Color.gray.opacity(0.25)
            if let img = list.image, let u = app.api?.mediaImageURL(img) {
                AsyncImage(url: u) { i in i.resizable().scaledToFill() } placeholder: { Color.clear }
            } else {
                Image(systemName: "music.note.list").font(.system(size: 48)).foregroundStyle(.secondary)
            }
        }
    }

    /// From this song on, or shuffled.
    private func play(_ songs: [ExternalHit], at: Int?) {
        if app.ytReady == false {
            app.showToast("To listen to YouTube here, turn on the YouTube downloader on your server (Settings › Services on your computer).")
            return
        }
        let tracks = songs.map(\.youtubeTrack)
        if let at { player.play(tracks, start: at) } else { player.shufflePlay(tracks) }
        app.showToast("Getting it from YouTube. This takes a few seconds.")
    }

    private func load() async {
        if app.ytReady == nil { await app.checkDownloader() }
        if app.canManage, app.downloadedList(list.url) != nil { app.saves.watch(app) }
        guard got == nil, app.api != nil else { return }
        error = nil
        do {
            _ = try await app.readPlaylist(list)
        } catch {
            // Left the page: it's asked again on the way back.
            if !Task.isCancelled { self.error = whyNoSongs(error) }
        }
    }
}
