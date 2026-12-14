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
    var id: String { [source, title, artist ?? "", album ?? "", year.map(String.init) ?? ""].joined(separator: "|") }
}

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
        let rows: [(String, String)?] = [
            ("Title", t.displayTitle), ("Artist", t.displayArtist), t.album.map { ("Album", $0) }, t.album_artist.map { ("Album artist", $0) },
            t.genre.map { ("Genre", $0) }, t.year.map { ("Year", String($0)) }, t.track_no.map { ("Track", String($0)) }, t.disc_no.map { ("Disc", String($0)) },
            t.external.map { ("From", $0.source) }, t.external.map { ("License", $0.license) },
        ]
        return rows.compactMap { $0 }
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
        return out
    }
}

struct SongInfoView: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    let id: Int64
    @State private var tab = "Details"

    private var track: Track? { app.tracks.first { $0.id == id } ?? player.queue.first { $0.id == id } }
    private var canManage: Bool { !app.inDecoy && (app.conn?.local == true || app.me?.role == "admin") }

    var body: some View {
        if let t = track {
            Form {
                Section {
                    HStack(spacing: 14) {
                        TrackCoverView(t: t, size: 64)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(t.displayTitle).font(.headline)
                            Text(t.displayArtist).foregroundStyle(.secondary)
                        }
                    }
                    Picker("Show", selection: $tab) {
                        ForEach(t.isLibrary ? ["Details", "File", "History"] : ["Details", "File"], id: \.self) { Text($0) }
                    }
                    .pickerStyle(.segmented)
                }
                switch tab {
                case "File":
                    Section { rows(SongInfoRows.file(t)) }
                case "History":
                    history(t)
                default:
                    if t.isLibrary && canManage {
                        SongEditorSections(track: t)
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

    @ViewBuilder
    private func rows(_ list: [(String, String)]) -> some View {
        ForEach(Array(list.enumerated()), id: \.offset) { _, r in
            LabeledContent(r.0) { Text(r.1).textSelection(.enabled).multilineTextAlignment(.trailing) }
        }
    }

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

/// The song's details as a form you can save, with Find details online.
private struct SongEditorSections: View {
    @Environment(AppModel.self) private var app
    let track: Track
    @State private var f = SongFields()
    @State private var original = SongFields()
    @State private var saving = false
    @State private var err = ""
    @State private var query = ""
    @State private var searching = false
    @State private var found: SongLookup?

    var body: some View {
        Group {
            Section {
                field("Title", $f.title)
                field("Artist", $f.artist)
                field("Album", $f.album)
                field("Album artist", $f.albumArtist)
                field("Genre", $f.genre)
                field("Year", $f.year, digits: true)
                field("Track", $f.trackNo, digits: true)
                field("Disc", $f.discNo, digits: true)
            } header: { Text("Details and tags") } footer: {
                Text(err.isEmpty ? "Saved into the file's own tags when it can be, so other players see them too." : err)
                    .foregroundStyle(err.isEmpty ? Color.secondary : Color.red)
            }
            Section {
                Button(saving ? "Saving…" : "Save") { Task { await save() } }
                    .disabled(saving || f == original)
                if f != original { Button("Undo changes") { f = original } }
            }
            if app.settings.usable(ServiceIds.details) {
                Section {
                    TextField("Artist and title", text: $query)
                    Button(searching ? "Searching…" : "Search") { Task { await lookUp() } }.disabled(searching)
                    if let r = found {
                        if r.results.isEmpty { Text("Nothing found. Try other words.").foregroundStyle(.secondary) }
                        ForEach(r.results.prefix(8)) { x in
                            Button { f = f.with(x) } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(x.title).foregroundStyle(.primary)
                                    Text([x.artist, x.album, x.year.map(String.init), x.source].compactMap { $0 }.joined(separator: " · "))
                                        .font(.footnote).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                } header: { Text("Find details online") } footer: {
                    Text("Asks MusicBrainz, iTunes, Deezer and others through your server, using only the words above. Tap a result to fill in the form, then Save.")
                }
            }
        }
        .onAppear {
            let s = SongFields(track)
            if original != s { original = s; f = s }
            if query.isEmpty { query = [track.artist, track.title].compactMap { $0 }.joined(separator: " ") }
        }
    }

    private func field(_ label: String, _ v: Binding<String>, digits: Bool = false) -> some View {
        LabeledContent(label) {
            TextField(label, text: v)
                .multilineTextAlignment(.trailing)
                .keyboardType(digits ? .numberPad : .default)
                .autocorrectionDisabled()
        }
    }

    private func save() async {
        guard let api = app.api else { return }
        saving = true
        err = ""
        defer { saving = false }
        do {
            let r = try await api.editTags(track.id, f.changes(original))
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
