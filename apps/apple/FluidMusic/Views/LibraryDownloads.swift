import SwiftUI

/// A thin bar, `part` (0 to 1) full.
struct ProgressLine: View {
    @Environment(\.pal) private var pal
    let part: Double
    let label: String

    var body: some View {
        ProgressView(value: min(max(part, 0), 1))
            .progressViewStyle(.linear)
            .tint(pal.accent)
            .accessibilityLabel(label)
    }
}

/// Songs on their way into the library, above the songs in Your Library: a bar and a menu for each.
struct LibraryDownloads: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    @State private var downloads = SiteDownloads()
    /// A long playlist shouldn't push your songs away.
    private let first = 4

    var body: some View {
        // Decoy mode never shows what's really being downloaded.
        let jobs = app.canManage ? pendingJobs(downloads.jobs) : []
        VStack(alignment: .leading, spacing: 8) {
            if !jobs.isEmpty {
                let live = jobs.filter(\.live).count
                HStack(alignment: .firstTextBaseline) {
                    Text(live == 0 ? "Didn't download" : downloads.paused == true ? "Stopped" : "Downloading").font(.title2.bold())
                    if live > 0 { Text("\(songCount(live)) to go").font(.footnote).foregroundStyle(pal.muted) }
                    Spacer()
                    NavigationLink(value: Dest.downloads) { Text(jobs.count > first ? "See all \(jobs.count)" : "See all") }
                        .font(.subheadline.weight(.semibold)).buttonStyle(.borderless)
                }
                DownloadActions(downloads: downloads, live: live, failed: jobs.count - live)
                ForEach(jobs.prefix(first)) { j in DownloadRow(downloads: downloads, j: j) }
            }
        }
        .task(id: app.api?.conn) { await downloads.follow(app) }
    }
}

/// Stop or Continue, Try again and Remove all.
private struct DownloadActions: View {
    @Environment(AppModel.self) private var app
    let downloads: SiteDownloads
    let live: Int
    let failed: Int

    var body: some View {
        // Under each other when they don't fit.
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 10) { buttons }
            VStack(alignment: .leading, spacing: 8) { buttons }
        }
    }

    @ViewBuilder private var buttons: some View {
        if live > 0, let paused = downloads.paused {
            FMButton(title: paused ? "Continue" : "Stop", primary: paused) { Task { await downloads.pause(app, !paused) } }
        }
        if failed > 0, downloads.paused != nil {
            FMButton(title: failed == 1 ? "Try the failed one again" : "Try the \(failed) failed ones again") { Task { await downloads.retryAll(app) } }
        }
        // An older server can only take them off the list.
        FMButton(title: live == 0 ? "Remove all" : downloads.paused == nil ? "Stop all" : "Cancel the rest", danger: true) {
            Task { await downloads.removeAll(app, failed: live == 0) }
        }
    }
}

/// One download. `out` shows its buttons instead of a menu.
private struct DownloadRow: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    let downloads: SiteDownloads
    let j: SiteJob
    var out = false

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: j.video ? "film" : "arrow.down.circle").foregroundStyle(pal.muted)
            VStack(alignment: .leading, spacing: 3) {
                Text(j.name).font(.subheadline.weight(.semibold)).foregroundStyle(pal.ink).lineLimit(1)
                Text(j.live && downloads.paused == true ? "Stopped" : j.line).font(.caption)
                    .foregroundStyle(j.live ? pal.muted : Color(red: 1, green: 0.41, blue: 0.38)).lineLimit(2)
                if j.live { ProgressLine(part: j.state == "running" ? j.progress / 100 : 0, label: "Downloading \(j.name)") }
            }
            if out {
                if !j.live {
                    Button("Try again") { Task { await downloads.retry(app, j) } }
                        .buttonStyle(.bordered).font(.subheadline).fixedSize()
                        .accessibilityLabel("Try \(j.name) again")
                }
                Button { Task { await downloads.remove(app, j) } } label: {
                    Image(systemName: "xmark").foregroundStyle(pal.muted).frame(width: 32, height: 32)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(j.live ? "Don't download \(j.name)" : "Remove \(j.name)")
            } else {
                Menu {
                    if !j.live { Button("Try again") { Task { await downloads.retry(app, j) } } }
                    Button(j.live ? "Stop and remove" : "Remove", role: .destructive) { Task { await downloads.remove(app, j) } }
                } label: {
                    Image(systemName: "ellipsis").foregroundStyle(pal.muted).frame(width: 32, height: 32)
                }
                .accessibilityLabel("More for \(j.name)")
            }
        }
        .padding(12)
        .background(pal.card, in: RoundedRectangle(cornerRadius: 12))
    }
}

/// Every download still to come, in order, and the ones that didn't work. Any of them can be taken out.
struct DownloadsView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    @State private var downloads = SiteDownloads()
    @State private var words = ""

    var body: some View {
        let all = app.canManage ? pendingJobs(downloads.jobs) : []
        let want = searchWords(words)
        let jobs = all.filter { hasWords(want, $0.name, $0.wanted?.artist) }
        let live = all.filter(\.live).count
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 10) {
                if all.isEmpty {
                    Text("Nothing is downloading. Songs you download wait here, and end up in Your Library.").foregroundStyle(pal.muted)
                } else {
                    Text(live == 0 ? "Nothing is downloading." : "\(downloads.paused == true ? "Stopped" : "Downloading"): \(songCount(live)) to go.")
                        .foregroundStyle(pal.muted)
                    DownloadActions(downloads: downloads, live: live, failed: all.count - live)
                    if jobs.isEmpty { Text("No songs match.").foregroundStyle(pal.muted) }
                    part("Up next", jobs.filter(\.live))
                    part("Didn't download", jobs.filter { !$0.live })
                }
            }
            .padding()
        }
        .searchable(text: $words, prompt: "Find a song or artist")
        .navigationTitle("Downloads")
        .task(id: app.api?.conn) { await downloads.follow(app) }
    }

    @ViewBuilder private func part(_ title: String, _ jobs: [SiteJob]) -> some View {
        if !jobs.isEmpty {
            Text(title).font(.title3.bold()).padding(.top, 8)
            ForEach(jobs) { j in DownloadRow(downloads: downloads, j: j, out: true) }
        }
    }
}

/// Hidden songs, whose files are still there, so each can be put back or deleted. Under them, deleted songs kept from coming back.
struct HiddenView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    @State private var files: [HiddenFile]?
    @State private var blocked: [BlockedSong] = []
    @State private var deleted: [DeletedSong] = []
    @State private var deleting: DeleteAsk?

    var body: some View {
        List {
            if let files {
                if files.isEmpty && blocked.isEmpty && deleted.isEmpty {
                    Text("Nothing is hidden. To take a song out of your library, open its menu and choose Hide from library.").foregroundStyle(pal.muted)
                }
                ForEach(files) { f in
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(f.title ?? f.name).font(.body.weight(.semibold)).lineLimit(1)
                            ArtistLine(parts: nameParts(f.artist, known: app.knownArtists), before: f.artist == nil ? f.name : "", color: pal.muted).font(.footnote).lineLimit(1)
                        }
                        Spacer()
                        Button("Delete", systemImage: "trash", role: .destructive) { deleting = .hidden(f) }
                            .labelStyle(.iconOnly).buttonStyle(.bordered)
                            .accessibilityLabel("Delete \(f.title ?? f.name)")
                        Button("Put back") { Task { await app.putBack(f) } }.buttonStyle(.bordered)
                    }
                }
                if !deleted.isEmpty {
                    Section {
                        ForEach(DeletedGroup.of(deleted)) { g in
                            if let name = g.name {
                                let all = "\(g.songs.count) songs by \(name)"
                                deletedRow(name, "\(g.songs.count) songs deleted together", restore: "Restore all", g.songs, called: all)
                            }
                            ForEach(g.songs) { d in
                                let left = d.daysLeft() == 1 ? "1 day left" : "\(d.daysLeft()) days left"
                                let note = d.system_path == nil ? left : "Restore it on the phone it was on"
                                deletedRow(d.title ?? d.name, d.artist.map { "\($0) · \(note)" } ?? note, restore: "Restore", [d], called: d.title ?? d.name)
                            }
                        }
                    } header: {
                        Text("Recently deleted")
                    } footer: {
                        Text("Deleted songs stay here for 30 days, so you can restore them.")
                    }
                }
                if !blocked.isEmpty {
                    Section("Deleted, kept from coming back") {
                        ForEach(blocked) { b in
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(b.title ?? b.name).font(.body.weight(.semibold)).lineLimit(1)
                                    if let by = b.artist { Text(by).font(.footnote).foregroundStyle(pal.muted).lineLimit(1) }
                                }
                                Spacer()
                                Button("Allow again") { Task { await allow(b) } }.buttonStyle(.bordered)
                            }
                        }
                    }
                }
            } else {
                ProgressView()
            }
        }
        .listStyle(.plain)
        .navigationTitle("Hidden")
        .task(id: app.deletedChanges) { await load() }
        .sheet(item: $deleting) { DeleteSongSheet(ask: $0) }
    }

    /// A deleted song, or the ones deleted together.
    private func deletedRow(_ title: String, _ sub: String, restore: String, _ songs: [DeletedSong], called: String) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.body.weight(.semibold)).lineLimit(1)
                Text(sub).font(.footnote).foregroundStyle(pal.muted).lineLimit(1)
            }
            Spacer()
            Button("Delete for good", systemImage: "trash", role: .destructive) { deleting = .forGood(songs, called) }
                .labelStyle(.iconOnly).buttonStyle(.bordered)
                .accessibilityLabel("Delete \(called) for good")
            Button(restore) { Task { await app.restoreDeleted(songs.map(\.id), what: called) } }.buttonStyle(.bordered)
                .accessibilityLabel("Restore \(called)")
        }
    }

    private func load() async {
        guard app.canManage else {
            files = []
            return
        }
        files = (try? await app.api?.hidden()) ?? []
        // Older servers can't put songs back, or can't delete them.
        deleted = (try? await app.api?.deleted()) ?? []
        blocked = (try? await app.api?.blocked()) ?? []
    }

    private func allow(_ b: BlockedSong) async {
        do {
            try await app.api?.unblock(b.id)
            app.showToast("\(b.title ?? b.name) can be added again")
        } catch {
            app.showToast(error.localizedDescription)
        }
        await load()
    }
}
