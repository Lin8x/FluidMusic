import SwiftUI

// Downloading several songs together, in Search and on an artist's page.
// "Select songs" puts a box on every song you can download, and a bar at the
// bottom says how many are picked. "Download all songs" takes everything an
// artist released. The same as Android's ui/PickSongs.kt.

struct SongPick: Equatable {
    let key: String
    let song: SongToGet
}

/// The songs picked so far, while `on`.
@MainActor
@Observable
final class SongPicker {
    private(set) var on = false
    private(set) var picked: [SongPick] = []
    /// Every song that can be picked now.
    @ObservationIgnored private var all: @MainActor () -> [SongPick] = { [] }

    var pickable: [SongPick] { on ? all() : [] }

    func start(_ all: @escaping @MainActor () -> [SongPick]) {
        self.all = all
        picked = []
        on = true
    }

    func stop() {
        on = false
        picked = []
        all = { [] }
    }

    func has(_ key: String) -> Bool { picked.contains { $0.key == key } }

    func flip(_ key: String, _ song: SongToGet) {
        if has(key) { picked.removeAll { $0.key == key } } else { picked.append(SongPick(key: key, song: song)) }
    }

    func set(_ songs: [SongPick]) { picked = songs }
}

/// A row to pick: tapping anywhere on it ticks its box.
struct PickRow: View {
    @Environment(\.pal) private var pal
    let pick: SongPicker
    let key: String
    let song: SongToGet
    let image: String?
    var detail: String? = nil

    var body: some View {
        let on = pick.has(key)
        HStack(spacing: 12) {
            Image(systemName: on ? "checkmark.circle.fill" : "circle").font(.title3).foregroundStyle(on ? pal.accentInk : pal.muted)
            CoverView(trackId: nil, seed: song.title, size: 48, picture: image)
            VStack(alignment: .leading, spacing: 2) {
                Text(song.title).lineLimit(1)
                Text([song.artist, detail].compactMap { $0 }.joined(separator: " · ")).font(.footnote).foregroundStyle(pal.muted).lineLimit(1)
            }
            Spacer()
        }
        .contentShape(Rectangle())
        .onTapGesture { pick.flip(key, song) }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
    }
}

/// What's picked, and what to do with it.
private struct PickBar: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    let pick: SongPicker
    @State private var busy = false

    var body: some View {
        let all = pick.pickable
        let n = pick.picked.count
        let every = n > 0 && all.allSatisfy { pick.has($0.key) }
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(n == 0 ? "Pick the songs to download" : "\(songCount(n)) selected").font(.subheadline.bold())
                Spacer()
                Button(every ? "Select none" : "Select all \(all.count)") { pick.set(every ? [] : all) }
                    .font(.subheadline.weight(.semibold)).foregroundStyle(pal.accentInk)
            }
            HStack(spacing: 10) {
                FMButton(title: busy ? "Starting…" : "Download", primary: true, enabled: n > 0 && !busy) { download() }
                FMButton(title: "Cancel") { pick.stop() }
            }
        }
        .padding(14)
        .background(pal.card, in: RoundedRectangle(cornerRadius: 16))
        .shadow(radius: 8, y: 2)
        .padding(.horizontal, 10).padding(.bottom, 6)
    }

    private func download() {
        busy = true
        Task {
            if await app.downloadSongs(pick.picked.map(\.song)) { pick.stop() }
            busy = false
        }
    }
}

extension View {
    /// The bar under a page while songs are being picked.
    func pickBar(_ pick: SongPicker) -> some View {
        safeAreaInset(edge: .bottom) { if pick.on { PickBar(pick: pick) } }
    }
}

/// An artist to download everything by, and your songs by them.
struct ArtistToGet: Identifiable {
    let name: String
    let owned: [Track]
    var id: String { name }
}

/// Asks before downloading everything by an artist, once it knows how many songs there are.
struct DownloadArtistSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    @Environment(\.dismiss) private var dismiss
    let name: String
    /// The list is read here when no page is reading it already.
    private let owned: [Track]?
    @State private var model: ArtistSongsModel
    @State private var originals = false
    @State private var busy = false

    /// From an artist's page, which has the list.
    init(name: String, model: ArtistSongsModel) {
        self.name = name
        owned = nil
        _model = State(initialValue: model)
    }

    /// From somewhere else, with your songs by them.
    init(name: String, owned: [Track]) {
        self.name = name
        self.owned = owned
        _model = State(initialValue: ArtistSongsModel())
    }

    var body: some View {
        let all = allToGet(model.list, originals: false)
        let fewer = allToGet(model.list, originals: true)
        let get = originals ? fewer : all
        let n = min(get.count, songsMax)
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text("Download every song by \(name)?").font(.title2.bold())
                    if model.looking {
                        HStack(spacing: 10) {
                            ProgressView()
                            Text("Finding their songs…" + (all.isEmpty ? "" : " \(all.count) so far")).foregroundStyle(pal.muted)
                        }
                    } else {
                        Text(all.isEmpty
                            ? "There are no songs by \(name) to download that you don't have."
                            : "\(songCount(n)) will download into your library, one after the other. Songs you have are skipped. You can stop them any time in Your Library.")
                            .foregroundStyle(pal.muted)
                        if get.count > n { Text("That's the first \(n) of \(get.count). Do this again afterwards for the rest.").foregroundStyle(pal.muted) }
                        if model.failed { Text("Some of their songs couldn't be loaded, so they're not counted.").foregroundStyle(pal.muted) }
                        if all.count > fewer.count { Toggle("Leave out remixes and live versions (\(all.count - fewer.count))", isOn: $originals) }
                    }
                    FMButton(title: busy ? "Starting…" : model.looking || n == 0 ? "Download" : "Download \(songCount(n))", primary: true,
                             enabled: !model.looking && n > 0 && !busy) { download(get) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding()
            }
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
        .task { if let owned { await model.load(name, owned: owned, app: app) } }
    }

    private func download(_ songs: [SongToGet]) {
        busy = true
        Task {
            if await app.downloadSongs(songs) { dismiss() }
            busy = false
        }
    }
}
