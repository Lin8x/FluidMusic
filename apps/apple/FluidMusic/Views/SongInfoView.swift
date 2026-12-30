import SwiftUI

// Song info: Details (editable where you manage the library), File and
// History, like the Android and desktop apps. Opened from a song's menu and
// from the Info button on Now playing.

struct TagSaved: Codable { var track: Track?; var saved_in: String? }

struct FoundSong: Codable, Identifiable {
    var source: String
    var title: String
    var artist: String?
    var album: String?
    var album_artist: String?
    var year: Int?
    var track_no: Int?
    var disc_no: Int?
    var genre: String?
    var cover: String?
    /// The song's page on that service.
    var link: String?
    /// From the song's own source (the page it was downloaded from).
    var from_source: Bool?
    var id: String { [source, title, artist ?? "", album ?? "", year.map(String.init) ?? ""].joined(separator: "|") }
}

struct Refreshed: Codable { var track: Track?; var from: String?; var cover: Bool? }

struct LookupSource: Codable { var source: String; var found: Int?; var error: String? }
struct SongLookup: Codable { var query: String?; var results: [FoundSong]; var sources: [LookupSource]? }

extension Api {
    /// Saves a song's details. `fields` holds only what changed; NSNull removes a field.
    func editTags(_ id: Int64, _ fields: [String: Any]) async throws -> TagSaved {
        let body = try JSONSerialization.data(withJSONObject: fields)
        var req = URLRequest(url: URL(string: "\(conn.url)/api/tracks/\(id)/tags")!)
        req.httpMethod = "PUT"
        req.httpBody = body
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("Bearer \(conn.token)", forHTTPHeaderField: "Authorization")
        let (data, resp) = try await URLSession.shared.data(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else {
            let msg = ((try? JSONSerialization.jsonObject(with: data)) as? [String: Any])?["error"] as? String
            throw ApiError(status: code, message: msg ?? "Couldn't save (\(code))")
        }
        return try JSONDecoder().decode(TagSaved.self, from: data)
    }

    private func songCall(_ method: String, _ path: String, _ body: [String: Any]? = nil, timeout: TimeInterval = 60) async throws -> Data {
        var req = URLRequest(url: URL(string: "\(conn.url)\(path)")!)
        req.httpMethod = method
        req.timeoutInterval = timeout
        if let body {
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        req.setValue("Bearer \(conn.token)", forHTTPHeaderField: "Authorization")
        let (data, resp) = try await URLSession.shared.data(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else {
            let msg = ((try? JSONSerialization.jsonObject(with: data)) as? [String: Any])?["error"] as? String
            throw ApiError(status: code, message: msg ?? "That didn't work (\(code))")
        }
        return data
    }

    /// Fetches the song's details from its source (the page it was downloaded from) again and saves them, cover included.
    func refreshFromSource(_ id: Int64) async throws -> Refreshed {
        let data = try await songCall("POST", "/api/tracks/\(id)/refresh", timeout: 120)
        return try JSONDecoder().decode(Refreshed.self, from: data)
    }

    /// Saves a picture from a lookup (`FoundSong.cover`) into the song's file as its cover.
    func setPicture(_ id: Int64, _ image: String) async throws -> TagSaved {
        let data = try await songCall("PUT", "/api/tracks/\(id)/picture", ["image": image])
        return try JSONDecoder().decode(TagSaved.self, from: data)
    }

    /// Looks the song up on every music service the server can ask. Empty `q`: its own title and artist.
    func lookupSong(_ id: Int64, _ q: String?) async throws -> SongLookup {
        var path = "/api/tracks/\(id)/lookup"
        if let q, !q.trimmingCharacters(in: .whitespaces).isEmpty {
            path += "?q=" + (q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed.subtracting(CharacterSet(charactersIn: "&=+"))) ?? q)
        }
        var req = URLRequest(url: URL(string: "\(conn.url)\(path)")!)
        req.setValue("Bearer \(conn.token)", forHTTPHeaderField: "Authorization")
        req.timeoutInterval = 60
        let (data, resp) = try await URLSession.shared.data(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else { throw ApiError(status: code, message: "Lookup failed (\(code))") }
        return try JSONDecoder().decode(SongLookup.self, from: data)
    }
}

enum SongInfoRows {
    static func details(_ t: Track) -> [(String, String)] {
        if let r = t.radio {
            let rows: [(String, String)?] = [("Station", t.displayTitle), r.country.map { ("Country", $0) },
                                             r.tags.isEmpty ? nil : ("Genres", r.tags.prefix(5).joined(separator: ", ")), r.homepage.map { ("Website", $0) }]
            return rows.compactMap { $0 }
        }
        if let p = t.podcast {
            return [("Episode", t.displayTitle), ("Show", p.show)]
        }
        if t.external != nil { return online(t, nil) }
        let rows: [(String, String)?] = [
            ("Title", t.displayTitle), ("Artist", t.displayArtist), t.album.map { ("Album", $0) }, t.album_artist.map { ("Album artist", $0) },
            t.genre.map { ("Genre", $0) }, t.year.map { ("Year", String($0)) }, t.track_no.map { ("Track", String($0)) }, t.disc_no.map { ("Disc", String($0)) },
            t.source.map { ("Source", "\(sourceName($0)) · \($0)") },
        ]
        return rows.compactMap { $0 }
    }

    /// A song online: what the search found, and what its page says once that's in.
    static func online(_ t: Track, _ a: OnlineAbout?) -> [(String, String)] {
        let title = a?.title ?? t.displayTitle
        // The song's own artist, else who put it up.
        let artist = a?.artist ?? t.artist
        let ms = a?.duration_ms ?? t.duration_ms
        // A YouTube song that's playing says "Not saved" there.
        let license = t.external.flatMap { $0.id.hasPrefix("yt-") ? nil : $0.license }
        let rows: [(String, String?)] = [
            ("Title", title),
            ("Song", a?.track == title ? nil : a?.track),
            ("Artist", artist),
            ("Uploaded by", a?.channel == artist ? nil : a?.channel),
            ("Album", a?.album ?? t.album),
            ("Genre", a?.genre ?? t.genre),
            ("Length", ms > 0 ? formatTime(ms / 1000) : nil),
            ("Released", a?.released),
            ("Uploaded", a?.uploaded),
            ("Plays", a?.plays.map { $0.formatted() }),
            ("Found on", t.external?.source),
            ("License", license),
        ]
        return rows.compactMap { k, v in v.flatMap { $0.isEmpty ? nil : (k, $0) } }
    }

    static func file(_ t: Track) -> [(String, String)] {
        let gain = { (g: Double?) in g.map { String(format: "%.2f dB", $0 / 100) } }
        let format: String = t.radio != nil ? "Live stream" : t.external.map { "\($0.source) · \($0.license)" } ?? trackFormat(t)
        let rows: [(String, String)?] = [
            ("Format", format),
            t.codec.isEmpty ? nil : ("Codec", t.codec),
            t.sample_rate.map { ("Sample rate", "\(Double($0) / 1000) kHz") },
            t.bit_depth.map { ("Bit depth", "\($0)-bit") },
            t.bitrate.map { ("Bitrate", "\($0) kbps") },
            t.radio == nil && t.duration_ms > 0 ? ("Length", formatTime(t.duration_ms / 1000)) : nil,
            gain(t.gain_track).map { ("Volume (song)", $0) },
            gain(t.gain_album).map { ("Volume (album)", $0) },
        ]
        return rows.compactMap { $0 }
    }
}

/// The editable details of a song, as text in the form.
struct SongFields: Equatable {
    var title = "", artist = "", album = "", albumArtist = "", genre = "", year = "", trackNo = "", discNo = ""
    /// The page the song came from.
    var source = ""

    init() {}

    init(_ t: Track) {
        title = t.title ?? ""
        artist = t.artist ?? ""
        album = t.album ?? ""
        albumArtist = t.album_artist ?? ""
        genre = t.genre ?? ""
        year = t.year.map(String.init) ?? ""
        trackNo = t.track_no.map(String.init) ?? ""
        discNo = t.disc_no.map(String.init) ?? ""
        source = t.source ?? ""
    }

    /// Every value the services found for one field (read by `of`), each once with who
    /// found it, most found first, leaving out `current`.
    static func choices(_ found: [FoundSong], current: String, _ of: (FoundSong) -> String?) -> [(value: String, from: [String])] {
        var out: [(value: String, from: [String])] = []
        let cur = current.trimmingCharacters(in: .whitespaces).lowercased()
        for r in found {
            let v = (of(r) ?? "").trimmingCharacters(in: .whitespaces)
            if v.isEmpty || v.lowercased() == cur { continue }
            if let i = out.firstIndex(where: { $0.value.lowercased() == v.lowercased() }) {
                if !out[i].from.contains(r.source) { out[i].from.append(r.source) }
            } else {
                out.append((value: v, from: [r.source]))
            }
        }
        return Array(out.enumerated().sorted { a, b in
            a.element.from.count != b.element.from.count ? a.element.from.count > b.element.from.count : a.offset < b.offset
        }.map(\.element).prefix(6))
    }

    /// Fills in what `f` knows, keeping what it doesn't.
    func with(_ f: FoundSong) -> SongFields {
        var c = self
        c.title = f.title
        c.artist = f.artist ?? artist
        c.album = f.album ?? album
        c.albumArtist = f.album_artist ?? albumArtist
        c.genre = f.genre ?? genre
        c.year = f.year.map(String.init) ?? year
        c.trackNo = f.track_no.map(String.init) ?? trackNo
        c.discNo = f.disc_no.map(String.init) ?? discNo
        c.source = f.link ?? source
        return c
    }

    /// The fields that differ from `before`, for the API: blank text removes a field.
    func changes(_ before: SongFields) -> [String: Any] {
        var out: [String: Any] = [:]
        func text(_ k: String, _ now: String, _ was: String) {
            let n = now.trimmingCharacters(in: .whitespaces)
            if n != was.trimmingCharacters(in: .whitespaces) { out[k] = n.isEmpty ? NSNull() : n }
        }
        func number(_ k: String, _ now: String, _ was: String) {
            let n = now.trimmingCharacters(in: .whitespaces)
            if n != was.trimmingCharacters(in: .whitespaces) { out[k] = Int(n).map { $0 as Any } ?? NSNull() }
        }
        text("title", title, before.title)
        text("artist", artist, before.artist)
        text("album", album, before.album)
        text("album_artist", albumArtist, before.albumArtist)
        text("genre", genre, before.genre)
        number("year", year, before.year)
        number("track_no", trackNo, before.trackNo)
        number("disc_no", discNo, before.discNo)
        text("source", source, before.source)
        return out
    }
}

struct SongInfoView: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    let id: Int64
    /// The song itself, when it isn't in your library.
    var found: Track? = nil
    /// Its picture (server image id), when it isn't the song's own.
    var image: String? = nil
    @State private var tab = "Details"

    private var track: Track? { found ?? app.tracks.first { $0.id == id } ?? player.queue.first { $0.id == id } }
    private var canManage: Bool { !app.inDecoy && (app.conn?.local == true || app.me?.role == "admin") }

    var body: some View {
        if let t = track {
            Form {
                Section {
                    HStack(spacing: 14) {
                        if let image { CoverView(trackId: nil, seed: t.displayTitle, size: 64, picture: image) } else { TrackCoverView(t: t, size: 64) }
                        VStack(alignment: .leading, spacing: 2) {
                            Text(t.displayTitle).font(.headline)
                            SongLine(instrumental: t.instrumental) { ArtistLine(parts: t.nameParts(known: app.knownArtists), color: .secondary) }
                        }
                    }
                    // A song online has no file here yet, only details.
                    if t.external == nil {
                        Picker("Show", selection: $tab) {
                            ForEach(t.isLibrary ? ["Details", "File", "History"] : ["Details", "File"], id: \.self) { Text($0) }
                        }
                        .pickerStyle(.segmented)
                    }
                }
                switch tab {
                case "File":
                    Section { rows(SongInfoRows.file(t)) }
                case "History":
                    history(t)
                default:
                    if t.isLibrary && canManage {
                        SongEditorSections(track: t)
                    } else if t.external != nil {
                        OnlineSections(track: t)
                    } else {
                        Section { rows(SongInfoRows.details(t)) }
                    }
                }
            }
            .navigationTitle("Song info")
            .navigationBarTitleDisplayMode(.inline)
        } else {
            Text("This song isn't in the library any more.").padding()
        }
    }

    private func rows(_ list: [(String, String)]) -> some View { InfoRows(list: list) }

    @ViewBuilder
    private func history(_ t: Track) -> some View {
        if app.inDecoy {
            Section { Text("History isn't kept in this mode.").foregroundStyle(.secondary) }
        } else {
            let key = app.trackKey(t)
            let plays = (app.viewData.history ?? []).filter { $0.track_id == t.id }
            let lists = app.viewData.playlists.filter { $0.tracks.contains(key) }.map(\.name)
            Section {
                LabeledContent("Plays", value: String(max(app.viewData.plays?[key] ?? 0, plays.count)))
                LabeledContent("Liked", value: app.isLiked(t) ? "Yes" : "No")
                LabeledContent("In playlists", value: lists.isEmpty ? "None" : lists.joined(separator: ", "))
                if let last = plays.first {
                    LabeledContent("Last played", value: Date(timeIntervalSince1970: Double(last.at) / 1000).formatted(date: .abbreviated, time: .shortened))
                }
            } footer: { Text("Plays count on this device and on every device you sync with.") }
        }
    }
}

private struct InfoRows: View {
    let list: [(String, String)]

    var body: some View {
        ForEach(Array(list.enumerated()), id: \.offset) { _, r in
            LabeledContent(r.0) { Text(r.1).textSelection(.enabled).multilineTextAlignment(.trailing) }
        }
    }
}

/// Answers from this session, so opening a song again doesn't ask again.
@MainActor private var abouts: [String: OnlineAbout] = [:]

/// Everything known about a song found online, without playing or downloading it.
private struct OnlineSections: View {
    @Environment(AppModel.self) private var app
    let track: Track
    @State private var about: OnlineAbout?
    @State private var loading = false
    @State private var failed = false

    private var page: String? { track.external?.page }
    private var site: String { page.map(sourceName) ?? "" }

    var body: some View {
        Section {
            InfoRows(list: SongInfoRows.online(track, about))
            SaveButton(track: track)
            if let page, let u = URL(string: page) { Link("Open on \(track.external?.source ?? site)", destination: u) }
            if loading { ProgressView("Getting more details from \(site)…") }
        } footer: {
            Text(failed ? "Couldn't get more details from \(site). Looking at a song here doesn't play or download it." : "Looking at a song here doesn't play or download it.")
        }
        .task(id: page) { await load() }
        if let d = about?.description, !d.isEmpty {
            Section("Description") { Text(d).font(.subheadline).textSelection(.enabled) }
        }
    }

    private func load() async {
        guard let page, let api = app.api, !app.inDecoy, hasAbout(page) else { return }
        if let known = abouts[page] { about = known; return }
        loading = true
        failed = false
        defer { loading = false }
        do {
            let r = try await api.externalAbout(page)
            app.logLookups(r.lookups)
            abouts[page] = r.about
            about = r.about
        } catch {
            // The site is away, or an older server: what the search found still shows.
            if !Task.isCancelled { failed = true }
        }
    }
}

/// The song's details as a form you can save, with Find details online: pick
/// each field (and the cover) from what any service found, or use all of one.
private struct SongEditorSections: View {
    @Environment(AppModel.self) private var app
    let track: Track
    @State private var f = SongFields()
    @State private var original = SongFields()
    @State private var saving = false
    @State private var refreshing = false
    @State private var err = ""
    @State private var query = ""
    @State private var searching = false
    @State private var found: SongLookup?
    /// A picture from the search, saved as the cover with the details.
    @State private var cover: String?

    private var results: [FoundSong] { found?.results ?? [] }

    var body: some View {
        Group {
            if let src = track.source {
                let site = sourceName(src)
                Section {
                    if let u = URL(string: src) { Link(src, destination: u).font(.footnote).lineLimit(2) }
                    Button(refreshing ? "Refreshing…" : "Refresh from \(site)") { Task { await refresh() } }.disabled(refreshing)
                } header: { Text("Downloaded from \(site)") } footer: {
                    Text("Gets the title, artist, date and cover from there again.")
                }
            }
            Section {
                field("Title", $f.title, was: original.title) { $0.title }
                field("Artist", $f.artist, was: original.artist) { $0.artist }
                field("Album", $f.album, was: original.album) { $0.album }
                field("Album artist", $f.albumArtist, was: original.albumArtist) { $0.album_artist }
                field("Genre", $f.genre, was: original.genre) { $0.genre }
                field("Year", $f.year, was: original.year, digits: true) { $0.year.map(String.init) }
                field("Track", $f.trackNo, was: original.trackNo, digits: true) { $0.track_no.map(String.init) }
                field("Disc", $f.discNo, was: original.discNo, digits: true) { $0.disc_no.map(String.init) }
                field("Source link", $f.source, was: original.source, url: true) { $0.link }
                covers
            } header: { Text("Details and tags") } footer: {
                Text(err.isEmpty ? "Saved into the file's own tags when it can be, so other players see them too." : err)
                    .foregroundStyle(err.isEmpty ? Color.secondary : Color.red)
            }
            Section {
                Button(saving ? "Saving…" : "Save") { Task { await save() } }
                    .disabled(saving || (f == original && cover == nil))
                if f != original || cover != nil { Button("Undo changes") { f = original; cover = nil } }
            }
            if app.settings.usable(ServiceIds.details) {
                Section {
                    TextField("Artist and title", text: $query)
                    Button(searching ? "Searching…" : "Search") { Task { await lookUp() } }.disabled(searching)
                    if let r = found {
                        if r.results.isEmpty { Text("Nothing found. Try other words.").foregroundStyle(.secondary) }
                        ForEach(r.results.prefix(8)) { x in
                            Button {
                                f = f.with(x)
                                if let c = x.cover { cover = c }
                            } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(x.title).foregroundStyle(.primary)
                                    Text([x.artist, x.album, x.year.map(String.init), x.from_source == true ? "\(x.source), this song's source" : x.source].compactMap { $0 }.joined(separator: " · "))
                                        .font(.footnote).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                } header: { Text("Find details online") } footer: {
                    Text("Asks MusicBrainz, iTunes, Deezer and others through your server, using only the words above. Tap what was found under a field to use it, or a result to use all of it, then Save.")
                }
            }
        }
        .onAppear {
            let s = SongFields(track)
            if original != s { original = s; f = s }
            if query.isEmpty { query = [track.artist, track.title].compactMap { $0 }.joined(separator: " ") }
        }
    }

    /// The pictures the services found, to pick one as the cover.
    @ViewBuilder
    private var covers: some View {
        let list = results.filter { $0.cover != nil }.reduce(into: [FoundSong]()) { acc, r in
            if !acc.contains(where: { $0.cover == r.cover }) { acc.append(r) }
        }
        if !list.isEmpty, let api = app.api {
            VStack(alignment: .leading, spacing: 6) {
                Text("Cover").font(.footnote).foregroundStyle(.secondary)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 10) {
                        coverChoice(cover == nil, "current") { cover = nil } picture: { TrackCoverView(t: track, size: 64) }
                        ForEach(list) { r in
                            coverChoice(cover == r.cover, r.source) { cover = r.cover } picture: {
                                AsyncImage(url: api.mediaImageURL(r.cover!)) { img in img.resizable().scaledToFill() } placeholder: { Color.secondary.opacity(0.2) }
                                    .frame(width: 64, height: 64).clipShape(RoundedRectangle(cornerRadius: 8))
                            }
                        }
                    }
                }
            }
        }
    }

    private func coverChoice<P: View>(_ on: Bool, _ label: String, _ pick: @escaping () -> Void, @ViewBuilder picture: () -> P) -> some View {
        Button(action: pick) {
            VStack(spacing: 3) {
                picture()
                Text(label).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
            }
            .padding(3)
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(on ? Color.accentColor : Color.clear, lineWidth: 2))
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private func field(_ label: String, _ v: Binding<String>, was: String, digits: Bool = false, url: Bool = false, _ of: @escaping (FoundSong) -> String?) -> some View {
        LabeledContent(label) {
            TextField(label, text: v)
                .multilineTextAlignment(.trailing)
                .keyboardType(digits ? .numberPad : url ? .URL : .default)
                .textInputAutocapitalization(url ? .never : nil)
                .autocorrectionDisabled()
        }
        let choices = SongFields.choices(results, current: v.wrappedValue, of)
        let changed = v.wrappedValue.trimmingCharacters(in: .whitespaces) != was.trimmingCharacters(in: .whitespaces)
        if !choices.isEmpty || (changed && found != nil) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    if changed { chip(was.isEmpty ? "(empty)" : was, "current") { v.wrappedValue = was } }
                    ForEach(Array(choices.enumerated()), id: \.offset) { _, c in
                        chip(c.value, c.from.joined(separator: ", ")) { v.wrappedValue = c.value }
                    }
                }
            }
        }
    }

    private func chip(_ value: String, _ from: String, _ pick: @escaping () -> Void) -> some View {
        Button(action: pick) {
            (Text(value).foregroundStyle(.primary) + Text(" · \(from)").foregroundStyle(.secondary))
                .font(.caption).lineLimit(1)
                .padding(.horizontal, 10).padding(.vertical, 5)
                .background(Capsule().fill(Color.secondary.opacity(0.15)))
        }
        .buttonStyle(.plain)
    }

    private func refresh() async {
        guard let api = app.api else { return }
        refreshing = true
        err = ""
        defer { refreshing = false }
        do {
            let r = try await api.refreshFromSource(track.id)
            if let nt = r.track, let i = app.tracks.firstIndex(where: { $0.id == nt.id }) { app.tracks[i] = nt }
            if let nt = r.track { original = SongFields(nt); f = original }
            app.showToast("Updated from \(r.from ?? "its source")")
        } catch {
            err = (error as? ApiError)?.message ?? error.localizedDescription
        }
    }

    private func save() async {
        guard let api = app.api else { return }
        saving = true
        err = ""
        defer { saving = false }
        do {
            let changes = f.changes(original)
            var r = TagSaved(track: nil, saved_in: nil)
            if !changes.isEmpty { r = try await api.editTags(track.id, changes) }
            if let c = cover {
                let p = try await api.setPicture(track.id, c)
                if p.track != nil { r.track = p.track }
                cover = nil
            }
            if let nt = r.track, let i = app.tracks.firstIndex(where: { $0.id == nt.id }) { app.tracks[i] = nt }
            original = f
            app.showToast(r.saved_in == "file" || r.saved_in == nil ? "Saved into the file" : "Saved in the library")
        } catch {
            err = (error as? ApiError)?.message ?? error.localizedDescription
        }
    }

    private func lookUp() async {
        guard let api = app.api else { return }
        searching = true
        defer { searching = false }
        if let r = try? await api.lookupSong(track.id, query) {
            found = r
            app.logLookups((r.sources ?? []).map { Lookup(at: Int64(Date().timeIntervalSince1970), to: $0.source, what: query) }, via: "your server")
        } else {
            err = "Couldn't look this song up right now."
        }
    }
}
