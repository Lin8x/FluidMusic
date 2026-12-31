import SwiftUI

// "All songs" on an artist's page: everything they released, newest first,
// with the songs you have marked. Find words in it, sort it, and play or
// download any song. One you don't have is looked up on your services when you
// tap it. The same as Android's ui/ArtistSongs.kt.

/// Reads and keeps what the "All songs" part of a page shows.
@MainActor
@Observable
final class ArtistSongsModel {
    /// Read since the app started, so going back to an artist doesn't ask again. `next` is nil when that's all.
    private struct Catalogue {
        var songs: [CatalogueSong] = []
        var next: Int? = 0
    }
    private static var catalogues: [String: Catalogue] = [:]
    /// Where songs from a catalogue turned out to play, by their page there.
    private static var places: [String: ExternalHit] = [:]

    private(set) var list: [ArtistSong] = []
    private(set) var notes: [String] = []
    private(set) var looking = true
    private(set) var failed = false
    var filter = SongFilter() { didSet { if filter != oldValue { rows = Self.first } } }
    var rows = ArtistSongsModel.first
    static let first = 50

    @ObservationIgnored private var hits: [ExternalHit] = []
    @ObservationIgnored private var free: [Track] = []
    /// The services were asked already, so coming back to the page doesn't ask again.
    @ObservationIgnored private var searched = false

    func load(_ name: String, owned: [Track], app: AppModel) async {
        guard !app.inDecoy, let api = app.api else { looking = false; return }
        looking = true
        failed = false
        show(name, owned)
        if !searched { await search(name, api, app) }
        if Task.isCancelled { return }
        show(name, owned)
        // The same switches as looking for their songs: the services in Settings.
        if app.settings.externalRequest(name) != nil {
            do {
                while let from = Self.catalogues[name, default: Catalogue()].next {
                    let r = try await api.externalArtistSongs(name, from: from)
                    app.logLookups(r.lookups)
                    Self.catalogues[name, default: Catalogue()].songs += r.songs
                    Self.catalogues[name, default: Catalogue()].next = r.next
                    if Task.isCancelled { return }
                    show(name, owned)
                }
            } catch {
                if Task.isCancelled { return }
                // An older server doesn't know the question: the page does with what the services find.
                if let e = error as? ApiError, e.status == 404 || e.status == 405 {
                    Self.catalogues[name, default: Catalogue()].next = nil
                } else {
                    failed = true
                }
            }
        }
        looking = false
    }

    private func show(_ name: String, _ owned: [Track]) {
        list = artistSongs(Self.catalogues[name]?.songs ?? [], owned: owned, hits: hits, free: free)
    }

    private func search(_ name: String, _ api: Api, _ app: AppModel) async {
        var why: [String] = []
        if let req = app.settings.externalRequest(name) {
            do {
                let r = try await api.externalSearch(req)
                app.logLookups(r.lookups)
                hits = r.results.filter { foundIsBy(name, artist: $0.artist, title: $0.title) }
                why = r.sources.compactMap { s in s.error.map { "\(externalNames[s.service] ?? s.service): \($0)" } }
            } catch {
                if Task.isCancelled { return }
                why = [error.localizedDescription]
            }
        }
        // Free music sources from Settings › Plugins (an older server has none).
        if let r = try? await api.pluginSearch(name) {
            app.logLookups(r.lookups)
            free = r.suggestions.map(\.track).filter { foundIsBy(name, artist: $0.artist, title: $0.displayTitle) }
        }
        if Task.isCancelled { return }
        notes = why
        searched = true
    }

    static func place(_ s: CatalogueSong) -> ExternalHit? { places[s.url] }

    /// Finds a song from the catalogue on your services, or says it isn't there.
    static func find(_ s: CatalogueSong, _ app: AppModel) async -> ExternalHit? {
        if let h = places[s.url] { return h }
        guard let api = app.api, let req = app.settings.externalRequest("\(s.artist) \(withoutGuests(s.title))") else { return nil }
        do {
            let r = try await api.externalSearch(req)
            app.logLookups(r.lookups)
            if let h = matchHit(s, r.results) {
                places[s.url] = h
                return h
            }
            app.showToast("Couldn't find “\(s.title)” on your services")
        } catch {
            app.showToast("Couldn't look for “\(s.title)”. Check your connection and try again.")
        }
        return nil
    }
}

/// The heading, the filters and the songs. Goes in a lazy or plain stack.
struct ArtistSongsView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    let name: String
    let owned: [Track]
    /// The songs being picked to download; the page shows its bar.
    let pick: SongPicker
    @State private var model = ArtistSongsModel()
    @State private var asking = false
    @State private var again = 0

    var body: some View {
        let shown = pickSongs(model.list, model.filter)
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text("All songs").font(.title2.bold())
                Text(status(shown.count)).font(.footnote).foregroundStyle(pal.muted)
            }
            if app.canDownload && model.list.contains(where: { $0.toGet != nil }) {
                HStack(spacing: 10) {
                    FMButton(title: "Download all songs") { if app.downloaderOn() { asking = true } }
                    if !pick.on { FMButton(title: "Select songs") { select() } }
                }
            }
            if !model.list.isEmpty { filters }
            ForEach(model.notes, id: \.self) { Text($0).font(.footnote).foregroundStyle(pal.muted) }
            if model.failed {
                Text("Some of \(name)'s songs couldn't be loaded.").font(.footnote).foregroundStyle(pal.muted)
                FMButton(title: "Try again") { again += 1 }
            }
            if !model.list.isEmpty && shown.isEmpty && !model.looking {
                Text("No songs match.").foregroundStyle(pal.muted)
                FMButton(title: "Clear filters") { model.filter = SongFilter(sort: model.filter.sort) }
            }
            LazyVStack(alignment: .leading, spacing: 12) {
                ForEach(shown.prefix(model.rows)) { x in
                    if pick.on, let s = x.toGet {
                        PickRow(pick: pick, key: x.id, song: s, image: x.image, detail: x.date.isEmpty ? nil : cameOut(x.date))
                    } else {
                        ArtistSongRow(x: x)
                    }
                }
            }
            if shown.count > model.rows {
                Button("Show more (\(shown.count - model.rows) left)") { model.rows += 2 * ArtistSongsModel.first }
                    .font(.subheadline.weight(.semibold)).foregroundStyle(pal.accentInk)
            }
        }
        .task(id: "\(name)-\(app.inDecoy)-\(owned.count)-\(again)") { await model.load(name, owned: owned, app: app) }
        .task(id: app.canManage) { await app.checkDownloader() }
        .sheet(isPresented: $asking) { DownloadArtistSheet(name: name, model: model) }
    }

    private func select() {
        guard app.downloaderOn() else { return }
        let model = self.model
        pick.start { pickSongs(model.list, model.filter).compactMap { x in x.toGet.map { SongPick(key: x.id, song: $0) } } }
    }

    private func status(_ shown: Int) -> String {
        let total = model.list.count
        if total == 0 {
            if model.looking { return "Looking for songs by \(name)…" }
            return app.settings.externalRequest(name) == nil
                ? "Turn on YouTube, SoundCloud or Spotify in Settings › Services to see \(name)'s songs here. Only the artist's name is sent."
                : "No songs by \(name) found online."
        }
        let f = model.filter
        let filtered = !f.words.trimmingCharacters(in: .whitespaces).isEmpty || f.show != .all || f.originals || f.vocals != .all
        let count = filtered ? "\(shown) of \(total) songs" : "\(total) \(total == 1 ? "song" : "songs")"
        return model.looking ? "\(count) so far. Looking for more…" : count
    }

    private var filters: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").foregroundStyle(pal.muted)
                TextField("Find a song, album or year", text: $model.filter.words)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
            }
            .padding(.horizontal, 14).frame(height: 40)
            .background(pal.ctl, in: Capsule())
            HStack(spacing: 10) {
                Menu {
                    Picker("Sort songs", selection: $model.filter.sort) {
                        ForEach(SongSort.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                    }
                } label: { pill(model.filter.sort.rawValue, icon: "arrow.up.arrow.down", on: false) }
                    .accessibilityLabel("Sort songs: \(model.filter.sort.rawValue)")
                Menu {
                    Picker("Show", selection: $model.filter.show) {
                        ForEach(SongShow.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                    }
                    Toggle("Hide remixes and live", isOn: $model.filter.originals)
                    Picker("Instrumentals", selection: $model.filter.vocals) {
                        Text("With and without vocals").tag(Vocals.all)
                        Text(Vocals.only.rawValue).tag(Vocals.only)
                        Text(Vocals.without.rawValue).tag(Vocals.without)
                    }
                } label: {
                    pill(model.filter.vocals == .all ? model.filter.show.rawValue : model.filter.vocals.rawValue, icon: "line.3.horizontal.decrease",
                         on: model.filter.show != .all || model.filter.originals || model.filter.vocals != .all)
                }
                .accessibilityLabel("Filter songs: \(model.filter.show.rawValue)")
            }
        }
    }

    private func pill(_ text: String, icon: String, on: Bool) -> some View {
        Label(text, systemImage: icon)
            .font(.subheadline.weight(.semibold)).lineLimit(1)
            .padding(.horizontal, 14).frame(height: 34)
            .background(on ? pal.accent : pal.ctl, in: Capsule())
            .foregroundStyle(on ? Color.white : pal.ink)
    }
}

private struct ArtistSongRow: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    let x: ArtistSong
    @State private var found: ExternalHit?
    @State private var busy = false
    /// Tapped while it wasn't found yet: the row it turns into starts playing.
    @State private var start = false

    private var date: String? { x.date.isEmpty ? nil : cameOut(x.date) }

    var body: some View {
        if let t = x.mine {
            TrackRow(list: [t], i: 0, detail: [date, "In your library"].compactMap { $0 }.joined(separator: " · "))
        } else if let t = x.free {
            PluginSongRow(list: [t], i: 0)
        } else if let h = x.hit ?? found ?? x.song.flatMap({ ArtistSongsModel.place($0) }) {
            ExternalSongRow(hit: h, detail: date, start: $start)
        } else if let s = x.song {
            pending(s)
        }
    }

    /// A song that hasn't been looked up on your services yet.
    private func pending(_ s: CatalogueSong) -> some View {
        HStack(spacing: 12) {
            CoverView(trackId: nil, seed: x.title, size: 48, picture: x.image)
            VStack(alignment: .leading, spacing: 2) {
                Text(x.title).lineLimit(1)
                if busy {
                    Text("Finding it…").font(.footnote).foregroundStyle(.secondary)
                } else {
                    SongLine(instrumental: x.instrumental) {
                        ArtistLine(parts: nameParts(x.artist, known: app.knownArtists), rest: date.map { " · \($0)" } ?? "", color: .secondary)
                            .font(.footnote).lineLimit(1)
                    }
                }
            }
            Spacer()
            if let ms = x.duration_ms { Text(formatTime(ms / 1000)).font(.footnote).foregroundStyle(pal.muted).monospacedDigit() }
            Menu {
                Button("Play") { find(s) { _ in start = true } }
                Button { find(s) { h in app.goTo = GoTo(.dest(.foundInfo(h.infoTrack, image: h.image))) } } label: { Label("Song info", systemImage: "info.circle") }
                if app.canManage && app.ytReady == true { Button("Download song") { find(s) { save($0) } } }
                ForEach(nameParts(x.artist, known: app.knownArtists).compactMap(\.to), id: \.self) { a in
                    Button { app.openArtist(a) } label: { Label("Go to \(plainName(a.name))", systemImage: "person") }
                }
                if let u = URL(string: s.url) { Link("Open on Deezer", destination: u) }
            } label: {
                Image(systemName: "ellipsis").foregroundStyle(pal.muted).frame(width: 28, height: 28)
            }
            .accessibilityLabel("More for \(x.title)")
        }
        .tapRow { find(s) { _ in start = true } }
    }

    private func find(_ s: CatalogueSong, then: @escaping (ExternalHit) -> Void) {
        guard !busy else { return }
        busy = true
        Task {
            let h = await ArtistSongsModel.find(s, app)
            busy = false
            guard let h else { return }
            then(h)
            found = h
        }
    }

    private func save(_ h: ExternalHit) {
        guard h.service == ServiceIds.youtube || h.service == ServiceIds.soundcloud else {
            app.showToast("Songs from \(externalNames[h.service] ?? "there") can't be downloaded")
            return
        }
        Task {
            do {
                try await app.api?.startSiteDownload(h.url, video: false)
                app.showToast("Downloading the song…")
            } catch {
                app.showToast(error.localizedDescription)
            }
        }
    }
}
