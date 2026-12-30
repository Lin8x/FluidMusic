import SwiftUI

// Home and Your Library, like the approved mockup and the Android and desktop
// apps: Home grows with the library (no songs, one song, a few songs, a big
// collection), and Your Library has filter chips, search, sort and three views.

@MainActor private func greetingText(_ app: AppModel) -> String {
    greeting(Calendar.current.component(.hour, from: Date())) + (app.activeProfile.map { ", \($0.name)" } ?? "")
}

/// Says when there's no internet or no server, and that it comes back on its own.
struct NetBanner: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        let st = netStateOf(internet: Net.shared.internet, serverOffline: app.status == .offline)
        if app.status == .denied && app.libraryLoaded {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "key.slash").foregroundStyle(.orange)
                Text("Sign in to your server again, in Settings › Server. The server no longer accepts this device's token.").font(.footnote)
                Spacer(minLength: 0)
            }
            .padding(12)
            .background(Color.orange.opacity(0.18), in: RoundedRectangle(cornerRadius: 14))
        }
        if st != .ok {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "wifi.slash").foregroundStyle(.orange)
                Text(netText(st)).font(.footnote)
                Spacer(minLength: 0)
                Button("Try again") { app.refreshLibrary() }.font(.footnote.bold())
            }
            .padding(12)
            .background(Color.orange.opacity(0.18), in: RoundedRectangle(cornerRadius: 14))
        }
    }
}

private struct ItemArt: View {
    let item: LibItem
    var size: CGFloat? = nil

    var body: some View {
        if item.kind == .liked {
            ZStack {
                LinearGradient(colors: [Color(red: 0.31, green: 0.2, blue: 0.95), Color(red: 0.6, green: 0.75, blue: 0.95)], startPoint: .topLeading, endPoint: .bottomTrailing)
                Image(systemName: "heart.fill").font(.title2).foregroundStyle(.white)
            }
            .frame(width: size, height: size)
            .aspectRatio(1, contentMode: .fit)
            .clipShape(RoundedRectangle(cornerRadius: 6))
        } else {
            CoverView(trackId: item.coverTrack, seed: item.title, size: size, radius: 6, round: item.kind == .artist)
        }
    }
}

/// Opens an item, or plays it when it's a single song.
private struct ItemLink<Label: View>: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    let item: LibItem
    @ViewBuilder let label: () -> Label

    var body: some View {
        if !item.by.isEmpty {
            // The artists' names in it have their own taps, which a link would take over.
            label().tapRow {
                if let d = item.dest { app.goTo = GoTo(.dest(d)) } else { play() }
            }
        } else if let d = item.dest {
            NavigationLink(value: d) { label() }.buttonStyle(.plain)
        } else {
            Button { play() } label: { label() }.buttonStyle(.plain)
        }
    }

    private func play() {
        if let t = app.visibleTracks.first(where: { String($0.id) == item.ref }) { player.play([t], start: 0) }
    }
}

/// "Album · Mira Vale" under an item, with the artists' names to tap.
private struct ItemSub: View {
    @Environment(\.pal) private var pal
    let item: LibItem

    var body: some View {
        if item.by.isEmpty {
            Text(item.sub).foregroundStyle(pal.muted)
        } else {
            ArtistLine(parts: item.by, before: item.kind == .album ? "Album · " : "Song · ", color: pal.muted)
        }
    }
}

/// The three dots on a song's card.
private struct ItemMenu: View {
    @Environment(AppModel.self) private var app
    let item: LibItem

    var body: some View {
        if item.kind == .song, let t = app.visibleTracks.first(where: { String($0.id) == item.ref }) { SongMenu(t: t) }
    }
}

private struct Tiles: View {
    @Environment(\.pal) private var pal
    let items: [LibItem]

    var body: some View {
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
            ForEach(items) { it in
                ItemLink(item: it) {
                    HStack(spacing: 10) {
                        ItemArt(item: it, size: 52)
                        Text(it.title).font(.footnote.bold()).lineLimit(2).foregroundStyle(pal.ink)
                        Spacer(minLength: 0)
                    }
                    .background(pal.card, in: RoundedRectangle(cornerRadius: 8))
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                }
            }
        }
    }
}

private struct Shelf: View {
    @Environment(\.pal) private var pal
    let title: String
    var sub: String? = nil
    let items: [LibItem]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.title2.bold())
            if let sub { Text(sub).font(.footnote).foregroundStyle(pal.muted) }
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 14) {
                    ForEach(items) { it in
                        ItemLink(item: it) {
                            VStack(alignment: .leading, spacing: 4) {
                                ItemArt(item: it, size: 140)
                                Text(it.title).font(.subheadline.bold()).lineLimit(1).foregroundStyle(pal.ink)
                                    .padding(.trailing, it.kind == .song ? 28 : 0)
                                ItemSub(item: it).font(.caption).lineLimit(1)
                                    .padding(.trailing, it.kind == .song ? 28 : 0)
                            }
                            .frame(width: 140, alignment: .leading)
                        }
                        .overlay(alignment: .bottomTrailing) { ItemMenu(item: it) }
                    }
                }
            }
        }
    }
}

struct HomeView: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    @Environment(\.pal) private var pal

    var body: some View {
        ScrollView {
            if !app.libraryLoaded {
                VStack(alignment: .leading, spacing: 12) {
                    Text(greetingText(app)).font(.largeTitle.bold())
                    NetBanner()
                    StatusView().frame(maxWidth: .infinity)
                }
                .padding()
            } else {
                let songs = app.visibleTracks
                let items = app.libraryItemsNow
                VStack(alignment: .leading, spacing: 22) {
                    VStack(alignment: .leading, spacing: 12) {
                        Text(greetingText(app)).font(.largeTitle.bold())
                        NetBanner()
                    }
                    switch libSize(songs.count) {
                    case .empty: empty
                    case .one: one(songs[0])
                    case .few: few(songs, items)
                    case .many: many(songs, items)
                    }
                    // Decoy mode shows only its chosen albums, so it never lists the real folders.
                    if !app.inDecoy && !songs.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Where your music comes from").font(.title2.bold())
                            MusicSourcesView(variant: .compact)
                        }
                    }
                }
                .padding()
            }
        }
        .refreshable { app.refreshLibrary() }
    }

    @ViewBuilder private var empty: some View {
        if app.inDecoy {
            Text("Nothing here yet").font(.title2.bold())
            Text("Add some music to get started.").foregroundStyle(pal.muted)
        } else {
            VStack(alignment: .leading, spacing: 10) {
                Text("No music yet").font(.title2.bold())
                Text("FluidMusic shows the songs in the folders below. Add a folder, or drop music into the FluidMusic folder in the Files app.").foregroundStyle(pal.muted)
                MusicSourcesView(variant: .empty)
            }
            .padding(20)
            .background(pal.card, in: RoundedRectangle(cornerRadius: 20))
        }
    }

    private func one(_ t: Track) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Your first song").font(.title2.bold())
            HStack(spacing: 14) {
                TrackCoverView(t: t, size: 96)
                VStack(alignment: .leading, spacing: 4) {
                    Text(t.displayTitle).font(.title3.bold()).lineLimit(2)
                    ArtistLine(parts: t.nameParts(known: app.knownArtists), color: pal.muted)
                    HStack {
                        FMButton(title: "Play", primary: true) { player.play([t], start: 0) }
                        LikeButton(track: t)
                    }
                }
            }
            .padding(14)
            .background(pal.card, in: RoundedRectangle(cornerRadius: 18))
            Text("Add more music and Home fills up with your albums, artists and mixes.").font(.footnote).foregroundStyle(pal.muted)
        }
    }

    @ViewBuilder private func few(_ songs: [Track], _ items: [LibItem]) -> some View {
        let tiles = homeTiles(items, max: 6)
        if tiles.count > 1 { Tiles(items: tiles) }
        FMButton(title: "Shuffle all", primary: true) { player.shufflePlay(songs) }
        RewindCard()
        DiscoverySections()
        Shelf(title: "Recently added", items: Array(sortItems(items.filter { $0.kind == .album || $0.kind == .song }, .added).prefix(14)))
    }

    @ViewBuilder private func many(_ songs: [Track], _ items: [LibItem]) -> some View {
        HStack {
            FMButton(title: "Shuffle all", primary: true) { player.shufflePlay(songs) }
            NavigationLink(value: Dest.songs) { Text("All \(songs.count) songs").font(.subheadline.bold()) }
        }
        let tiles = homeTiles(items, max: 8)
        if !tiles.isEmpty { Tiles(items: tiles) }
        RewindCard()
        let played = Array(sortItems(items.filter { $0.played > 0 && $0.kind != .artist && $0.kind != .liked }, .played).prefix(14))
        if !played.isEmpty { Shelf(title: "On repeat", sub: "What you play the most", items: played) }
        DiscoverySections()
        let added = Array(sortItems(items.filter { $0.kind == .album || $0.kind == .song }, .added).prefix(14))
        Shelf(title: "Recently added", items: added)
        let lists = items.filter { $0.kind == .playlist || ($0.kind == .liked && $0.count > 0) }
        if !lists.isEmpty { Shelf(title: "Your playlists", items: lists) }
        let artists = topArtists(items, max: 14)
        let topNames = artists.filter { $0.played > 0 }.prefix(3).map(\.title)
        if topNames.count >= 2 {
            let fromTop = Array(items.filter { ($0.kind == .album || $0.kind == .song) && topNames.contains($0.creator) }.sorted { $0.played > $1.played }.prefix(12))
            if !fromTop.isEmpty { Shelf(title: "Music from your top artists", sub: topNames.joined(separator: ", "), items: fromTop) }
        }
        if !artists.isEmpty { Shelf(title: "Your top artists", items: artists) }
    }
}

struct LibraryView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    @AppStorage("libFilter") private var filterRaw = LibFilter.all.rawValue
    @AppStorage("libSort") private var sortRaw = LibSort.played.rawValue
    @AppStorage("libView") private var viewRaw = LibView.list.rawValue
    @State private var query = ""
    @State private var allItems = false
    @State private var vocals = Vocals.all
    @State private var anyInstrumental = false
    /// Playlists, albums and artists shown before "Show all", so the songs are never far down.
    private let firstItems = 6

    var body: some View {
        let items = app.libraryItemsNow
        let songs = app.visibleTracks
        let filters = availableFilters(items, songCount: songs.count)
        let filter = LibFilter(rawValue: filterRaw).flatMap { $0 == .all || filters.contains($0) ? $0 : nil } ?? .all
        let sort = LibSort(rawValue: sortRaw) ?? .played
        let view = LibView(rawValue: viewRaw) ?? .list
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach([LibFilter.all] + filters, id: \.self) { f in
                            Button { filterRaw = f.rawValue } label: {
                                Text(f.rawValue).font(.subheadline.weight(.semibold))
                                    .padding(.horizontal, 14).padding(.vertical, 7)
                                    .foregroundStyle(f == filter ? pal.bg : pal.ink)
                                    .background(f == filter ? pal.ink : pal.card, in: Capsule())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                if (filter == .all || filter == .songs) && query.isEmpty { LibraryDownloads() }
                HStack {
                    Menu {
                        Picker("Sort", selection: $sortRaw) { ForEach(LibSort.allCases, id: \.self) { Text($0.rawValue).tag($0.rawValue) } }
                    } label: {
                        Label(sort.rawValue, systemImage: "arrow.up.arrow.down").font(.subheadline.weight(.semibold))
                    }
                    Spacer()
                    Picker("View", selection: $viewRaw) {
                        Image(systemName: "list.bullet").tag(LibView.list.rawValue).accessibilityLabel("List")
                        Image(systemName: "line.3.horizontal").tag(LibView.compact.rawValue).accessibilityLabel("Compact")
                        Image(systemName: "square.grid.2x2").tag(LibView.grid.rawValue).accessibilityLabel("Grid")
                    }
                    .pickerStyle(.segmented)
                    .frame(width: 150)
                }
                let list = filter == .all || filter == .songs ? sortSongs(vocals == .all ? songs : songs.filter { vocals.fits($0.instrumental) }, sort, plays: { app.plays($0) }, query: query) : []
                if filter != .songs {
                    // Songs have their own list below, so they aren't in this one too.
                    let found = sortItems(filterItems(items, filter, query: query), sort).filter { $0.kind != .song }
                    let shown = filter == .all && !allItems ? Array(found.prefix(firstItems)) : found
                    if shown.isEmpty && list.isEmpty { Text(query.isEmpty ? "Nothing here yet." : "Nothing matches.").foregroundStyle(pal.muted) }
                    switch view {
                    case .grid:
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 130), spacing: 14)], spacing: 16) {
                            ForEach(shown) { it in
                                ItemLink(item: it) {
                                    VStack(alignment: .leading, spacing: 4) {
                                        ItemArt(item: it)
                                        Text(it.title).font(.subheadline.bold()).lineLimit(1).foregroundStyle(pal.ink)
                                        ItemSub(item: it).font(.caption).lineLimit(1)
                                    }
                                }
                            }
                        }
                    case .compact, .list:
                        ForEach(shown) { it in
                            ItemLink(item: it) {
                                HStack(spacing: 12) {
                                    if view == .list { ItemArt(item: it, size: 52) }
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(it.title).font(.body.weight(.semibold)).lineLimit(1).foregroundStyle(pal.ink)
                                        ItemSub(item: it).font(.footnote).lineLimit(1)
                                    }
                                    Spacer()
                                }
                                .padding(.vertical, view == .list ? 2 : 6)
                                .contentShape(Rectangle())
                            }
                        }
                    }
                    if filter == .all && found.count > firstItems {
                        Button(allItems ? "Show fewer" : "Show all \(found.count) playlists, albums and artists") { allItems.toggle() }
                            .font(.subheadline.weight(.semibold))
                    }
                }
                if filter == .all && (!list.isEmpty || vocals != .all) { Text("Songs").font(.title2.bold()).padding(.top, 8) }
                if filter == .all || filter == .songs { VocalsChips(any: anyInstrumental, value: $vocals) }
                if (filter == .songs || (filter == .all && vocals != .all)) && list.isEmpty { Text("No songs match.").foregroundStyle(pal.muted) }
                if !list.isEmpty {
                    LazyVStack { ForEach(list.indices, id: \.self) { i in TrackRow(list: list, i: i) } }
                }
                if app.canManage {
                    NavigationLink(value: Dest.hidden) { Label("Hidden", systemImage: "eye.slash") }.padding(.top, 12)
                }
                ProfileRow().padding(.top, 12)
            }
            .padding()
        }
        .task(id: songs.count) { anyInstrumental = songs.contains { $0.instrumental } }
        .searchable(text: $query, prompt: "Search Your Library")
        .navigationTitle("Your Library")
    }
}
