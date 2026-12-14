import SwiftUI
import UniformTypeIdentifiers

/// Imports playlists and likes from another service's export. Your server
/// reads the file and matches each song to your library (nothing is stored
/// there); the playlists and likes are saved in this profile. Not in decoy mode.
struct ImportView: View {
    @Environment(AppModel.self) private var app
    @State private var picking = false
    @State private var busy = false
    @State private var err = ""
    @State private var fileName = ""
    @State private var result: ImportResult?
    @State private var chosen: Set<Int> = []
    @State private var likes = true
    @State private var link = ""

    var body: some View {
        Form {
            if app.inDecoy {
                Text("Importing isn’t available in this mode.").foregroundStyle(.secondary)
            } else {
                Section {
                    Button(busy ? "Reading…" : "Choose a file") { picking = true }.disabled(busy)
                    if !err.isEmpty { Text(err).foregroundStyle(.red) }
                } footer: {
                    Text("Spotify account data (JSON), Exportify, TuneMyMusic or YouTube Music (CSV), Apple Music Library.xml, M3U or XSPF. Your server matches each song to your library; nothing is stored there.")
                }
                Section {
                    TextField("https://", text: $link)
                        .textContentType(.URL)
                        .autocorrectionDisabled()
                        #if os(iOS)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        #endif
                    Button(busy ? "Reading…" : "Read link") { fromLink() }.disabled(busy || !isLink(link))
                } header: { Text("Or paste a playlist link") } footer: {
                    Text("YouTube, Deezer, Apple Music, Spotify and SoundCloud playlist and album links, read by the Playlist links plugin on your server. Spotify and SoundCloud need their keys in Settings › Services.")
                }
                if let r = result { preview(r) }
            }
        }
        .navigationTitle("Import")
        .fileImporter(isPresented: $picking, allowedContentTypes: [.item], allowsMultipleSelection: false) { res in
            switch res {
            case let .success(urls):
                if let u = urls.first { read(u) }
            case .failure:
                err = "That file couldn’t be opened."
            }
        }
    }

    @ViewBuilder private func preview(_ r: ImportResult) -> some View {
        Section {
            ForEach(Array(r.playlists.enumerated()), id: \.offset) { i, p in
                let found = p.items.filter { $0.track_id != nil }.count
                Toggle(isOn: Binding(get: { chosen.contains(i) }, set: { on in if on { chosen.insert(i) } else { chosen.remove(i) } })) {
                    VStack(alignment: .leading) {
                        Text(p.name)
                        Text("\(found) of \(p.items.count) songs found in your library").font(.caption).foregroundStyle(.secondary)
                    }
                }
                .disabled(found == 0)
            }
            if !r.likes.isEmpty {
                let found = r.likes.filter { $0.track_id != nil }.count
                Toggle(isOn: $likes) {
                    VStack(alignment: .leading) {
                        Text("Liked songs")
                        Text("\(found) of \(r.likes.count) songs found in your library").font(.caption).foregroundStyle(.secondary)
                    }
                }
                .disabled(found == 0)
            }
        } header: { Text("\(fileName) · \(r.format)") } footer: {
            Text("Songs that aren’t in your library are skipped. Nothing you already have is changed.")
        }
        let missing = (r.playlists.flatMap(\.items) + r.likes).filter { $0.track_id == nil }
        if !missing.isEmpty {
            Section {
                ForEach(Array(missing.prefix(30).enumerated()), id: \.offset) { _, it in
                    VStack(alignment: .leading) {
                        Text(it.title)
                        Text([it.artist, it.album].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
                    }
                }
                if missing.count > 30 { Text("And \(missing.count - 30) more").foregroundStyle(.secondary) }
            } header: { Text("Not in your library") }
        }
        Section {
            Button("Import") { apply(r) }
                .disabled(chosen.isEmpty && !(likes && r.likes.contains { $0.track_id != nil }))
            Button("Cancel", role: .cancel) { result = nil }
        }
    }

    private func read(_ u: URL) {
        err = ""
        result = nil
        let scoped = u.startAccessingSecurityScopedResource()
        defer { if scoped { u.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: u) else { err = "That file couldn’t be opened."; return }
        if data.count > 60 * 1024 * 1024 { err = "That file is too big to import."; return }
        guard let text = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .utf16) ?? String(data: data, encoding: .isoLatin1) else {
            err = "That file isn’t text FluidMusic can read."
            return
        }
        let name = u.lastPathComponent
        guard let a = app.api else { return }
        busy = true
        Task {
            defer { busy = false }
            do {
                let r = try await a.importFile(name: name, text: text)
                fileName = name
                result = r
                chosen = Set(r.playlists.indices.filter { i in r.playlists[i].items.contains { $0.track_id != nil } })
                likes = true
                if r.playlists.isEmpty && r.likes.isEmpty { err = "There are no playlists or likes in that file." }
            } catch {
                err = (error as? ApiError)?.message ?? "Your server couldn’t read that file."
            }
        }
    }

    /// A playlist or album link, read by the Playlist links plugin on your server.
    private func fromLink() {
        guard let a = app.api else { return }
        err = ""
        result = nil
        busy = true
        let req = app.settings.importRequest(link)
        Task {
            defer { busy = false }
            do {
                let (r, lookups) = try await a.pluginImport(req)
                app.logLookups(lookups)
                fileName = r.playlists.first?.name ?? req.url
                result = r
                chosen = Set(r.playlists.indices.filter { i in r.playlists[i].items.contains { $0.track_id != nil } })
                likes = false
            } catch {
                err = (error as? ApiError)?.message ?? "Your server couldn’t read that link."
            }
        }
    }

    private func apply(_ r: ImportResult) {
        guard !app.inDecoy else { return }
        let plan = importPlan(r, serverKey: app.serverKey, existingLikes: app.data.likes, playlists: chosen, likes: likes)
        app.update { d in
            var c = d
            for (name, keys) in plan.playlists {
                let id = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased().prefix(16)
                c.playlists.append(Playlist(id: String(id), name: name, tracks: keys))
            }
            c.likes = plan.likes + c.likes
            return c
        }
        let n = plan.playlists.count, l = plan.likes.count
        app.showToast("Imported \(n) playlist\(n == 1 ? "" : "s") and \(l) like\(l == 1 ? "" : "s")")
        result = nil
    }
}
