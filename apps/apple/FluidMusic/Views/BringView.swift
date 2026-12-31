import SwiftUI
import UniformTypeIdentifiers

// "Bring your music": where someone's music is now, then the two steps that
// bring it here. The first time, a short page says what they're accepting. The
// words and the order are the ones in the computer app (Bring.tsx).

private enum Source: String, CaseIterable, Identifiable {
    case spotify = "Spotify", youtube = "YouTube Music", soundcloud = "SoundCloud", other = "Another app"
    var id: String { rawValue }
    var tint: Color {
        switch self {
        case .spotify: Color(hex: "#1DB954")
        case .youtube: Color(hex: "#FF453A")
        case .soundcloud: Color(hex: "#FF7700")
        case .other: Color(hex: "#5E5CE6")
        }
    }
}

struct BringView: View {
    @Environment(AppModel.self) private var app
    /// Closes the sheet this is in, if it's in one.
    let done: () -> Void

    var body: some View {
        if app.inDecoy || app.active?.preview == true {
            Text("Importing isn’t available in this mode.").foregroundStyle(.secondary).padding()
        } else if !app.settings.risksAccepted {
            Risks(done: done)
        } else {
            List {
                Section {
                    ForEach(Source.allCases) { s in
                        NavigationLink { BringFrom(from: s, done: done) } label: {
                            HStack(spacing: 14) {
                                ZStack {
                                    Circle().fill(s.tint)
                                    if s == .other { Image(systemName: "plus") } else { Text(s.rawValue.prefix(1)) }
                                }
                                .font(.headline).foregroundStyle(.white).frame(width: 40, height: 40).accessibilityHidden(true)
                                Text(s.rawValue).font(.headline)
                            }
                            .padding(.vertical, 6)
                        }
                    }
                } header: { Text("Where is your music now?").font(.subheadline).textCase(nil) }
            }
            .navigationTitle("Bring your music")
        }
    }
}

private struct Risks: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let done: () -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Text("FluidMusic isn’t part of Spotify, YouTube or SoundCloud.")
                Text("Their rules may not allow bringing music here. If they object, they could limit your account with them.")
                Text("Only bring music you’re allowed to use. What you bring and play is your choice and your responsibility.")
                BigButton(title: "I understand and accept") {
                    app.updateSettings { $0.importAccepted = RisksAccepted(v: risksVersion, at: Int64(Date().timeIntervalSince1970 * 1000)) }
                }
                .padding(.top, 8)
                QuietLink(title: "Not now") {
                    done()
                    dismiss()
                }
            }
            .font(.body)
            .frame(maxWidth: 560, alignment: .leading)
            .padding()
        }
        .navigationTitle("Before you start")
    }
}

/// A numbered step.
struct Step: View {
    let n: Int
    let text: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text("\(n)").font(.footnote.bold()).frame(width: 26, height: 26).background(.quaternary, in: Circle())
            Text(text)
        }
        .accessibilityElement(children: .combine)
    }
}

private struct BringFrom: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    let from: Source
    let done: () -> Void
    @State private var link = ""
    @State private var busy = false
    @State private var err = ""
    @State private var picking = false
    /// What a file has in it, before it's brought over.
    @State private var ready: ReadyFile?

    var body: some View {
        Form {
            if !err.isEmpty { Section { Text(err).foregroundStyle(.red) } }
            if busy {
                Section {
                    HStack(spacing: 10) {
                        ProgressView()
                        Text("Bringing your music over…")
                    }
                }
            }
            switch from {
            case .spotify:
                Section {
                    Step(n: 1, text: "Open Exportify, sign in with Spotify and press Export All.")
                    site("Open Exportify", "https://exportify.app/")
                    Step(n: 2, text: "Choose the file it saved.")
                    file
                } header: { Text("All your playlists") } footer: {
                    Text("Exportify is a free website that isn’t ours. It copies your song lists into one file.")
                }
                Section { DisclosureGroup("Just one playlist") { linkSteps } } footer: { Text("It plays here in Spotify’s own player.") }
            case .youtube:
                Section { linkSteps } footer: { Text("A private playlist has to be set to Unlisted first.") }
                Section {
                    DisclosureGroup("Liked songs, or everything at once") {
                        Step(n: 1, text: "Open Google Takeout, choose only YouTube and YouTube Music, and download the file as a zip.")
                        site("Open Google Takeout", "https://takeout.google.com/")
                        Step(n: 2, text: "Choose the file it saved.")
                        file
                    }
                }
            case .soundcloud:
                Section { linkSteps } footer: { Text("It plays here in SoundCloud’s own player. The playlist has to be public.") }
            case .other:
                Section {
                    Text("Paste a link from Apple Music or Deezer, or choose a playlist file (CSV, XML, M3U or zip).")
                    linkBox
                    file
                }
            }
        }
        .navigationTitle(from.rawValue)
        .navigationDestination(item: $ready) { f in ChooseMusicView(r: f.result) { _ = bring($0, from: nil) } }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.item], allowsMultipleSelection: false) { res in
            switch res {
            case let .success(urls): if let u = urls.first { read(u) }
            case .failure: err = "That didn’t work. Try again."
            }
        }
    }

    @ViewBuilder private var linkSteps: some View {
        Step(n: 1, text: "In \(from.rawValue), open the playlist and press Share, then Copy link.")
        Step(n: 2, text: "Paste it here.")
        linkBox
    }

    @ViewBuilder private var linkBox: some View {
        TextField("https://", text: $link)
            .textContentType(.URL)
            .keyboardType(.URL)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.go)
            .onSubmit { use(link) }
            .accessibilityLabel("Link to the playlist")
        if link.isEmpty {
            Button("Paste") {
                let p = UIPasteboard.general
                let s = p.string ?? p.url?.absoluteString ?? ""
                if s.isEmpty { err = "Press the box and paste the link there." } else { use(s) }
            }
            .bold().disabled(busy)
        } else {
            Button("Bring my music") { use(link) }.bold().disabled(busy)
        }
    }

    private var file: some View { Button("Choose the file") { picking = true }.bold().disabled(busy) }

    private func site(_ label: String, _ url: String) -> some View {
        Button(label) { if let u = URL(string: url) { openURL(u) } }
    }

    private func use(_ s: String) {
        let url = s.trimmingCharacters(in: .whitespacesAndNewlines)
        link = url
        guard isLink(url) else {
            if !url.isEmpty { err = "That isn’t a playlist link. In the app, press Share, then Copy link." }
            return
        }
        let req = app.settings.importRequest(url)
        run({ bring($0, from: url) }) { a in
            let (r, lookups) = try await a.pluginImport(req)
            app.logLookups(lookups)
            return r
        }
    }

    private func read(_ u: URL) {
        let scoped = u.startAccessingSecurityScopedResource()
        defer { if scoped { u.stopAccessingSecurityScopedResource() } }
        guard let bytes = try? Data(contentsOf: u, options: .mappedIfSafe) else {
            err = "That didn’t work. Try again."
            return
        }
        // The server takes up to 64 MB.
        guard bytes.count <= 60 * 1024 * 1024 else {
            err = "That file is too big (more than 60 MB)."
            return
        }
        let name = u.lastPathComponent
        run({ r in
            guard countSongs(r) > 0 else { return false }
            ready = ReadyFile(result: r)
            return true
        }) { try await $0.importFile(name: name, bytes) }
    }

    /// Puts what was read into the profile and opens it. False when there's nothing in it.
    private func bring(_ r: ImportResult, from url: String?) -> Bool {
        let before = app.data
        let got = addImport(before, r, server: app.serverKey, from: url, likesName: "Liked songs from another app") {
            String(UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased().prefix(16))
        }
        guard got.playlists > 0 else { return false }
        app.update { _ in got.data }
        done()
        app.goTo = GoTo(got.open.map { GoTo.Place.dest(.playlist($0)) } ?? .home)
        app.showToast(got.playlists == 1 ? "Added 1 playlist" : "Added \(got.playlists) playlists") {
            app.update { undoImport($0, before: before, liked: !r.likes.isEmpty) }
            app.goTo = GoTo(.home)
        }
        return true
    }

    /// Reads the music, then does something with it: `then` is false when there's nothing in it.
    private func run(_ then: @escaping (ImportResult) -> Bool, _ get: @escaping (Api) async throws -> ImportResult) {
        guard !busy, let a = app.api else { return }
        busy = true
        err = ""
        Task {
            defer { busy = false }
            do {
                let r = try await get(a)
                if !then(r) { err = "There are no playlists in that." }
            } catch {
                err = (error as? ApiError)?.message ?? "That didn’t work. Try again."
            }
        }
    }
}

// MARK: - On the playlist

/// How finding its songs on YouTube goes.
struct ImportedSongs: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    let list: Playlist
    @State private var stopped = false
    @State private var again = 0

    var body: some View {
        let songs = list.online?.songs ?? []
        let left = songs.filter(\.waiting).count
        let found = songs.count - left
        let paused = list.online?.paused == true
        let youtube = app.settings.usable(ServiceIds.youtube)
        VStack(alignment: .leading, spacing: 10) {
            if left > 0 {
                if !youtube {
                    Text("YouTube is off in Settings › Services, so songs you don’t own can’t play.").foregroundStyle(pal.muted)
                } else if paused {
                    Text("Stopped at \(found) of \(songs.count) songs. It keeps its place.").foregroundStyle(pal.muted)
                    bar(found, songs.count)
                    HStack(spacing: 10) {
                        FMButton(title: "Continue", primary: true) { app.pauseFinding(list.id, false) }
                        cancelRest(songs)
                    }
                } else if stopped {
                    Text("YouTube didn’t answer, so \(count(left)) are left to find.").foregroundStyle(pal.muted)
                    bar(found, songs.count)
                    HStack(spacing: 10) {
                        FMButton(title: "Try again", primary: true) { again += 1 }
                        cancelRest(songs)
                    }
                } else {
                    Text("Finding your songs: \(found) of \(songs.count)").foregroundStyle(pal.muted)
                    bar(found, songs.count)
                    FMButton(title: "Stop") { app.pauseFinding(list.id, true) }
                }
            }
        }
        .task(id: "\(list.id) \(again) \(left > 0) \(youtube) \(paused)") {
            guard left > 0, !paused else { return }
            stopped = false
            let ok = await app.findSongs(list.id)
            if !Task.isCancelled { stopped = !ok }
        }
    }

    /// Keeps the songs it found, and leaves out the others.
    private func cancelRest(_ songs: [OnlineSong]) -> some View {
        FMButton(title: "Cancel the rest", danger: true) {
            let rest = songs.filter(\.waiting)
            let undo = app.dropSongs(list.id, rest)
            app.showToast("Kept the songs it found. \(count(rest.count)) left out", undo: undo)
        }
    }

    private func bar(_ n: Int, _ total: Int) -> some View {
        ProgressLine(part: Double(n) / Double(max(total, 1)), label: "Finding your songs")
    }

    private func count(_ n: Int) -> String { n == 1 ? "1 song" : "\(n) songs" }
}

struct PickedSong: Identifiable {
    let id = UUID()
    let song: OnlineSong
}

/// Looks for a song on YouTube and puts the chosen one in its place.
struct PickSong: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let id: String
    let song: OnlineSong
    @State private var q = ""
    @State private var hits: [ExternalHit]?
    @State private var err = ""
    @State private var looking = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    TextField("Song and artist", text: $q).submitLabel(.search).onSubmit { Task { await look() } }
                    Button("Search") { Task { await look() } }.disabled(looking)
                    if !err.isEmpty { Text(err).foregroundStyle(.red) }
                    if looking { ProgressView() }
                    if hits?.isEmpty == true { Text("Nothing found. Try fewer words.").foregroundStyle(.secondary) }
                }
                Section {
                    ForEach(hits ?? []) { h in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(h.title).lineLimit(2)
                                Text([h.artist, h.duration_ms.map { formatTime($0 / 1000) }].compactMap { $0 }.joined(separator: " · "))
                                    .font(.footnote).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button("Use this one") { use(h) }.buttonStyle(.bordered)
                        }
                    }
                }
            }
            .navigationTitle("Choose the right song")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
        .task {
            q = [song.artist, song.title].compactMap { $0 }.joined(separator: " ")
            await look()
        }
    }

    private func look() async {
        err = ""
        hits = nil
        let words = q.trimmingCharacters(in: .whitespaces)
        guard app.settings.usable(ServiceIds.youtube), let api = app.api else {
            err = "YouTube is off in Settings › Services, so songs you don’t own can’t play."
            return
        }
        guard words.count >= 2 else { return }
        looking = true
        defer { looking = false }
        do {
            let r = try await api.externalSearch(ExternalRequest(q: words, youtube: true))
            app.logLookups(r.lookups)
            hits = r.results
        } catch {
            err = (error as? ApiError)?.message ?? "That didn’t work. Try again."
        }
    }

    private func use(_ h: ExternalHit) {
        app.changeSongs(id) { s in
            guard s.key == nil, s.url == song.url else { return s }
            var plain = s
            plain.ms = nil
            return plain.settled(h)
        }
        dismiss()
    }
}

/// Shows YouTube's own player over whatever is open.
struct YoutubeHost: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        @Bindable var app = app
        Color.clear.sheet(item: $app.youtube) { y in
            NavigationStack {
                VStack(spacing: 14) {
                    EmbedWeb(src: y.src).aspectRatio(16 / 9, contentMode: .fit).clipShape(RoundedRectangle(cornerRadius: 12))
                    Text(y.title).font(.headline).frame(maxWidth: .infinity, alignment: .leading)
                    Spacer()
                }
                .padding()
                .navigationTitle("Playing on YouTube")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { app.youtube = nil } } }
            }
        }
    }
}
