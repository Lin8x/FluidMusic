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
    @State private var open = false
    /// How many show before "Show all": a long playlist shouldn't push your songs away.
    private let first = 4

    var body: some View {
        // Decoy mode never shows what's really being downloaded.
        let jobs = app.canManage ? pendingJobs(downloads.jobs) : []
        VStack(alignment: .leading, spacing: 8) {
            if !jobs.isEmpty {
                let live = jobs.filter(\.live).count
                HStack(alignment: .firstTextBaseline) {
                    Text(live > 0 ? "Downloading" : "Didn't download").font(.title2.bold())
                    if live > 0 { Text("\(live) \(live == 1 ? "song" : "songs") to go").font(.footnote).foregroundStyle(pal.muted) }
                    Spacer()
                    if jobs.count > first {
                        Button(open ? "Show fewer" : "Show all \(jobs.count)") { open.toggle() }
                            .font(.subheadline.weight(.semibold)).buttonStyle(.borderless)
                    }
                    if jobs.count > 1 {
                        Button(live > 0 ? "Stop all" : "Clear all") { Task { await downloads.removeAll(app, failed: live == 0) } }
                            .font(.subheadline.weight(.semibold)).buttonStyle(.borderless)
                    }
                }
                ForEach(open ? jobs : Array(jobs.prefix(first))) { j in row(j) }
            }
        }
        .task(id: app.api?.conn) { await downloads.follow(app) }
    }

    private func row(_ j: SiteJob) -> some View {
        HStack(spacing: 12) {
            Image(systemName: j.video ? "film" : "arrow.down.circle").foregroundStyle(pal.muted)
            VStack(alignment: .leading, spacing: 3) {
                Text(j.name).font(.subheadline.weight(.semibold)).foregroundStyle(pal.ink).lineLimit(1)
                Text(j.line).font(.caption).foregroundStyle(j.live ? pal.muted : Color(red: 1, green: 0.41, blue: 0.38)).lineLimit(2)
                if j.live { ProgressLine(part: j.state == "running" ? j.progress / 100 : 0, label: "Downloading \(j.name)") }
            }
            Menu {
                if !j.live { Button("Try again") { Task { await downloads.retry(app, j) } } }
                Button(j.live ? "Stop and remove" : "Remove", role: .destructive) { Task { await downloads.remove(app, j) } }
            } label: {
                Image(systemName: "ellipsis").foregroundStyle(pal.muted).frame(width: 32, height: 32)
            }
            .accessibilityLabel("More for \(j.name)")
        }
        .padding(12)
        .background(pal.card, in: RoundedRectangle(cornerRadius: 12))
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
