import SwiftUI
import UIKit
import UniformTypeIdentifiers

// Where the library's music comes from: the folders it reads, whether each
// one has music, is still being read, is empty or can't be opened, and how to
// add music. On iPhone and iPad the library reads FluidMusic's own folder in
// the Files app (On My iPhone › FluidMusic), so no permission is needed.

enum FolderState { case scanning, songs, empty, missing, blocked }

func folderState(_ f: LibraryFolder, scanning: Bool) -> FolderState {
    if !f.exists { return .missing }
    if f.readable == false { return .blocked }
    if f.songs > 0 { return .songs }
    return scanning ? .scanning : .empty
}

/// The app's own Documents folder, which the Files app shows as On My iPhone › FluidMusic.
private var documentsURL: URL? {
    FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
}

/// How a folder is named to people: the app's own folder as the Files app shows it.
func folderTitle(_ path: String) -> (name: String, place: String) {
    if let docs = documentsURL?.standardizedFileURL.path,
       URL(fileURLWithPath: path).standardizedFileURL.path == docs {
        let device = UIDevice.current.userInterfaceIdiom == .pad ? "On My iPad" : "On My iPhone"
        return ("FluidMusic", "Files › \(device) › FluidMusic")
    }
    return (URL(fileURLWithPath: path).lastPathComponent, path)
}

struct MusicSourcesView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    @Environment(\.openURL) private var openURL
    @State private var folders: [LibraryFolder] = []
    @State private var scanning = false
    @State private var loaded = false
    @State private var err = ""

    private var local: Bool { app.conn?.local == true }
    private var manages: Bool { local || app.me?.role == "admin" }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if !manages {
                Label("Music comes from \(app.health?.name ?? "your server")", systemImage: "server.rack").font(.subheadline.bold())
                Text("The server's owner chooses which folders it reads. Ask them to add music, or sign in with an admin token.")
                    .font(.footnote).foregroundStyle(pal.muted)
            } else {
                Text(summary).font(.footnote.weight(.semibold)).foregroundStyle(pal.ink2)
                if !folders.isEmpty {
                    VStack(spacing: 0) {
                        ForEach(Array(folders.enumerated()), id: \.element.id) { i, f in
                            if i > 0 { Divider().padding(.leading, 56) }
                            row(f)
                        }
                    }
                    .background(pal.card, in: RoundedRectangle(cornerRadius: 14))
                }
                if local {
                    Text("Add music with the Files app: copy songs into On My iPhone › FluidMusic. From a computer, drag them into FluidMusic in Finder (Mac) or Apple Devices (Windows). New songs show up on their own.")
                        .font(.footnote).foregroundStyle(pal.muted)
                }
                if !err.isEmpty { Text(err).font(.footnote).foregroundStyle(.red) }
                HStack(spacing: 10) {
                    if local, let docs = documentsURL, let url = URL(string: "shareddocuments://" + docs.path) {
                        FMButton(title: "Open in Files") { openURL(url) }
                    }
                    FMButton(title: scanning ? "Reading…" : "Rescan", enabled: !scanning) { rescan() }
                    NavigationLink { MusicFoldersView() } label: { Text("Manage folders").font(.subheadline.bold()) }
                }
            }
        }
        .task(id: "\(app.conn?.url ?? "")-\(app.synced)") { await follow() }
    }

    private var summary: String {
        if !loaded { return "Looking at your folders…" }
        if folders.isEmpty { return "No music folders yet." }
        let songs = folders.reduce(0) { $0 + $1.songs }
        let n = folders.count == 1 ? "1 folder" : "\(folders.count) folders"
        if scanning && songs == 0 { return "Reading \(n)…" }
        if songs == 0 { return folders.count == 1 ? "No music found in this folder yet." : "No music found in these folders yet." }
        return "\(songs) \(songs == 1 ? "song" : "songs") from \(n)"
    }

    @ViewBuilder private func row(_ f: LibraryFolder) -> some View {
        let st = folderState(f, scanning: scanning)
        let t = folderTitle(f.path)
        let (label, tint): (String, Color) = {
            switch st {
            case .songs: return ("\(f.songs) \(f.songs == 1 ? "song" : "songs")", .green)
            case .scanning: return ("Reading…", pal.muted)
            case .empty: return ("Empty", .yellow)
            case .missing: return ("Not found", .red)
            case .blocked: return ("No access", .red)
            }
        }()
        HStack(alignment: .center, spacing: 12) {
            Image(systemName: st == .missing || st == .blocked ? "folder.badge.questionmark" : "folder.fill")
                .foregroundStyle(st == .songs || st == .scanning ? pal.accentInk : tint)
                .frame(width: 32, height: 32)
                .background((st == .songs || st == .scanning ? pal.accent : tint).opacity(0.16), in: RoundedRectangle(cornerRadius: 9))
            VStack(alignment: .leading, spacing: 2) {
                Text(t.name).font(.subheadline.bold()).lineLimit(1)
                Text(t.place).font(.caption).foregroundStyle(pal.muted).lineLimit(2)
                if st == .empty {
                    Text("No music found yet. Copy songs (MP3, FLAC, M4A, ALAC) into this folder.").font(.caption).foregroundStyle(pal.muted)
                }
            }
            Spacer(minLength: 8)
            if st == .scanning { ProgressView().controlSize(.small) }
            Text(label).font(.caption.bold()).foregroundStyle(tint)
        }
        .padding(12)
    }

    private func load() async -> Bool {
        guard manages, let a = app.api else { return false }
        do {
            let r = try await a.libraries()
            folders = r.libraries
            scanning = r.scanning ?? false
            err = ""
        } catch {
            err = (error as? ApiError)?.message ?? "Couldn’t load the music folders."
            scanning = false
        }
        loaded = true
        return scanning
    }

    /// Load, and keep loading while the library reads its folders; then refresh it once.
    private func follow() async {
        var waited = false
        for _ in 0..<80 {
            guard await load() else { break }
            waited = true
            try? await Task.sleep(nanoseconds: 1_500_000_000)
        }
        if waited { app.refreshLibrary() }
    }

    private func rescan() {
        guard let a = app.api else { return }
        scanning = true
        Task {
            do { _ = try await a.scan() } catch { err = (error as? ApiError)?.message ?? "Couldn’t read the folders." }
            app.refreshLibrary()
            await follow()
        }
    }
}

/// An empty Home: says why there are no songs, with one main button that
/// always leads to music.
struct NoSongsView: View {
    @Environment(AppModel.self) private var app
    @Environment(RadioEngine.self) private var radio
    @Environment(\.pal) private var pal
    @State private var looking = true
    @State private var importing = false
    @State private var picking = false
    @State private var station: Station?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(looking ? "Looking for your songs…" : app.viewData.playlists.contains(where: { $0.online != nil }) ? "Bring more music" : "No songs here yet").font(.title2.bold())
            Text(looking ? "They show up here on their own." : "Bring your music over from Spotify, YouTube Music and other apps.")
                .foregroundStyle(pal.muted)
            if !looking {
                BigButton(title: "Bring my music") { importing = true }
                if app.conn?.local == true { QuietLink(title: "Add songs from this device") { picking = true } }
                if let s = station { QuietLink(title: "Play the radio") { Task { await radio.play(s) } } }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(20)
        .background(pal.card, in: RoundedRectangle(cornerRadius: 20))
        .sheet(isPresented: $importing) { BringMusicSheet() }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.audio], allowsMultipleSelection: true) { res in
            if case let .success(urls) = res { add(urls) }
        }
        .task(id: app.conn?.url) { await follow() }
        .task(id: app.synced) { station = try? await radio.search(q: nil, tag: nil).first }
    }

    /// Waits while the library reads its folders, then shows what it found.
    private func follow() async {
        for i in 0..<200 {
            guard let r = try? await app.api?.libraries(), r.scanning == true else {
                if i > 0 { app.refreshLibrary() }
                break
            }
            looking = true
            try? await Task.sleep(nanoseconds: 1_500_000_000)
        }
        looking = false
    }

    /// Copies the picked songs into the app's own folder; a song that's there already is left alone.
    private func add(_ urls: [URL]) {
        looking = true
        Task {
            let failed = await Task.detached { copySongs(urls, to: documentsURL) }.value
            if failed > 0 { app.showToast("Couldn’t add \(failed) \(failed == 1 ? "song" : "songs")") }
            _ = try? await app.api?.scan()
            app.refreshLibrary()
            await follow()
        }
    }
}

/// Copies picked files into `folder`. Returns how many couldn't be copied.
func copySongs(_ urls: [URL], to folder: URL?) -> Int {
    guard let folder else { return urls.count }
    var failed = 0
    for u in urls {
        let open = u.startAccessingSecurityScopedResource()
        defer { if open { u.stopAccessingSecurityScopedResource() } }
        let to = folder.appendingPathComponent(u.lastPathComponent)
        if FileManager.default.fileExists(atPath: to.path) { continue }
        do { try FileManager.default.copyItem(at: u, to: to) } catch { failed += 1 }
    }
    return failed
}
