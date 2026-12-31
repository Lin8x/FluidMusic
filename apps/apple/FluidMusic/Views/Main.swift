import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    @Environment(\.colorScheme) private var scheme
    @State private var adding = false
    @Environment(\.scenePhase) private var phase

    var body: some View {
        let s = app.settings
        let light = s.appear == "Light" || (s.appear == "Match system" && scheme == .light)
        let pal = Pal(p: palette(s.theme, s.themeCustom, light: light))
        ZStack(alignment: .bottom) {
            gate
            if let t = app.toast {
                HStack(spacing: 14) {
                    Text(t)
                    if app.toastUndo != nil {
                        Button { app.undoFromToast() } label: { Text("Undo").fontWeight(.heavy).underline() }.buttonStyle(.plain)
                    }
                }
                    .font(.footnote.weight(.semibold)).foregroundStyle(pal.bg)
                    .padding(.horizontal, 16).padding(.vertical, 10)
                    .background(pal.ink, in: RoundedRectangle(cornerRadius: 10))
                    .padding(.bottom, 110)
            }
        }
        .environment(\.pal, pal)
        .tint(pal.accent)
        .preferredColorScheme(light ? .light : .dark)
        .onAppear { app.autoOpen() }
        .onChange(of: phase) { _, p in
            if p == .background { app.left() } else { app.cameBack() }
        }
        .onChange(of: app.profiles.count) { _, _ in if !adding { app.autoOpen() } }
        .onChange(of: app.active?.id) { _, id in if id != nil { adding = false } }
        // Decoy mode (real or preview) only keeps decoy songs in the queue.
        .onChange(of: app.inDecoy) { _, on in if on { player.restrict { app.albumVisible($0.album_id) } } }
    }

    @ViewBuilder private var gate: some View {
        if app.profiles.isEmpty {
            WelcomeView()
        } else if adding {
            SetupView { adding = false }
        } else if let id = app.unlocking {
            LockView(id: id)
        } else if app.active == nil {
            if app.profiles.count == 1 { Color.clear } else { PickerView { adding = true } }
        } else if app.conn == nil {
            ConnectView()
        } else {
            MainView()
        }
    }
}

enum Dest: Hashable {
    case album(Int64), artist(Int64), playlist(String), liked, queue, songs, artists, albums, nowPlaying, podcast(String), songInfo(Int64), hidden, downloads,
         /// An artist who may not be in your library, by name.
         artistNamed(String),
         /// A playlist found online: its songs.
         onlinePlaylist(ExternalPlaylist),
         /// Song info for a song that isn't in your library, with its picture's id when it isn't the song's own.
         foundInfo(Track, image: String? = nil)
}

enum AppSection: String, CaseIterable, Identifiable {
    case home = "Home", search = "Search", library = "Library", albums = "Albums", artists = "Artists", songs = "Songs", liked = "Liked songs",
         radio = "Radio", podcasts = "Podcasts", settings = "Settings"
    var id: String { rawValue }
    var icon: String {
        switch self {
        case .home: "house"
        case .search: "magnifyingglass"
        case .library: "books.vertical"
        case .albums: "square.stack"
        case .artists: "person"
        case .songs: "music.note"
        case .liked: "heart"
        case .radio: "dot.radiowaves.left.and.right"
        case .podcasts: "mic"
        case .settings: "gearshape"
        }
    }
}

struct MainView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var phase
    @State private var section: AppSection? = .home
    @State private var path = NavigationPath()
    /// The phone layout's tabs, each with its own stack.
    @State private var tab: AppSection = .home
    @State private var paths: [AppSection: NavigationPath] = [:]

    /// Radio and Podcasts aren't in decoy mode.
    private var sidebar: [AppSection] {
        let all: [AppSection] = [.home, .search, .albums, .artists, .songs, .liked, .radio, .podcasts, .settings]
        return app.inDecoy ? all.filter { $0 != .radio && $0 != .podcasts } : all
    }

    /// The slim rail: the main places, with albums, artists, songs and playlists in Your Library.
    private var rail: [AppSection] {
        let all: [AppSection] = [.home, .search, .library, .radio, .podcasts, .settings]
        return app.inDecoy ? all.filter { $0 != .radio && $0 != .podcasts } : all
    }

    /// Phone-layout tabs, like the mockup.
    private var tabs: [AppSection] {
        app.inDecoy ? [.home, .search, .library] : [.home, .search, .library, .radio, .podcasts]
    }

    var body: some View {
        // The layout follows the window, not the device: it's picked from the space the app
        // actually has, and changes live as the window is resized, split or rotated.
        GeometryReader { geo in
            let shape = WindowShape.of(geo.size)
            VStack(spacing: 0) {
                if app.active?.preview == true {
                    HStack {
                        Text("Previewing decoy mode. This is what someone sees with your decoy PIN.").font(.footnote).foregroundStyle(.white)
                        Spacer()
                        FMButton(title: "Exit preview") { app.exitPreview() }
                    }
                    .padding(.horizontal, 16).padding(.vertical, 8).background(pal.accent)
                }
                switch shape.nav {
                case .tabs: tabLayout
                case .rail: railLayout(shape)
                case .sidebar: sidebarLayout(shape)
                }
            }
            .environment(\.windowShape, shape)
            .animation(reduceMotion ? nil : .easeInOut(duration: 0.2), value: shape.nav)
            // Moving between the phone layout and the others keeps the open screen and what's on its stack.
            .onChange(of: shape.nav) { old, new in handOff(from: old, to: new) }
            // An artist's name was tapped somewhere, maybe in a sheet over this.
            .onChange(of: app.goTo) { _, to in if let to { go(to.place, tabs: shape.nav == .tabs) } }
        }
        // The keyboard doesn't change the layout; screens make room for it themselves.
        .ignoresSafeArea(.keyboard)
        .background(pal.bg)
        .foregroundStyle(pal.ink)
        // Out of reach: keeps trying while the app is on screen, and at once when the internet is back.
        .task(id: "link-\(Net.shared.internet)-\(phase == .active)") {
            guard phase == .active else { return }
            await app.wakeLink()
            // Servers from before this, and devices without the full app, have none.
            if app.conn?.linked == true { app.linkNews += (try? await app.api?.linkNews()) ?? [] }
        }
        .background { YoutubeHost() }
        .sheet(isPresented: Binding(get: { !app.linkNews.isEmpty }, set: { if !$0 { app.linkNews = [] } })) { NavigationStack { LinkNewsView() } }
        .task(id: "\(app.status == .offline)-\(Net.shared.internet)-\(phase == .active)") {
            guard app.status == .offline, phase == .active else { return }
            var tries = 0
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: UInt64(retryWait(tries) * 1_000_000_000))
                if Task.isCancelled { return }
                tries += 1
                await app.refreshLibrary(quiet: true).value
            }
        }
        .onChange(of: app.inDecoy) { _, on in
            if on && (section == .radio || section == .podcasts) { section = .home }
            if on && (tab == .radio || tab == .podcasts) { tab = .home }
            // What was searched for doesn't carry over.
            paths[.search] = nil
            if section == .search { path = NavigationPath() }
        }
    }

    private func go(_ place: GoTo.Place, tabs: Bool) {
        switch place {
        case let .dest(d):
            if tabs { paths[tab, default: NavigationPath()].append(d) } else { path.append(d) }
        case .home:
            if tabs {
                paths[.home] = NavigationPath()
                tab = .home
            } else {
                path = NavigationPath()
                section = .home
            }
        case let .search(text):
            app.searchText = text
            if tabs {
                paths[.search] = NavigationPath()
                tab = .search
            } else {
                path = NavigationPath()
                section = .search
            }
        }
    }

    private func handOff(from old: WindowShape.Nav, to new: WindowShape.Nav) {
        if new == .tabs && old != .tabs {
            let s = section ?? .home
            let inLibrary: [AppSection] = [.albums, .artists, .songs, .liked]
            let t: AppSection = inLibrary.contains(s) ? .library : tabs.contains(s) ? s : .home
            tab = t
            paths[t] = path
        } else if old == .tabs && new != .tabs {
            section = tab
            path = paths[tab] ?? NavigationPath()
        }
    }

    private func pathBinding(_ s: AppSection) -> Binding<NavigationPath> {
        Binding(get: { paths[s] ?? NavigationPath() }, set: { paths[s] = $0 })
    }

    /// Very wide windows keep the content at a readable width instead of stretching it.
    @ViewBuilder private func readable(_ shape: WindowShape, _ v: some View) -> some View {
        if shape.width == .xlarge {
            v.frame(maxWidth: Breakpoints.readableWidth).frame(maxWidth: .infinity)
        } else {
            v
        }
    }

    /// Phone layout: tabs, one pane, sheets.
    private var tabLayout: some View {
        TabView(selection: $tab) {
            ForEach(tabs) { s in
                NavigationStack(path: pathBinding(s)) {
                    screen(s)
                        .navigationDestination(for: Dest.self) { DestView(dest: $0) }
                        .toolbar {
                            // Settings live behind the gear in the phone layout, like the mockup.
                            if s == .home || s == .library {
                                ToolbarItem(placement: .topBarTrailing) {
                                    NavigationLink { SettingsView() } label: { Image(systemName: "gearshape") }
                                        .accessibilityLabel("Settings")
                                }
                            }
                        }
                }
                .safeAreaInset(edge: .bottom) { MiniPlayer() }
                .tabItem { Label(s.rawValue, systemImage: s.icon) }
                .tag(s)
            }
        }
    }

    /// Medium and short windows: a slim rail beside one pane.
    private func railLayout(_ shape: WindowShape) -> some View {
        HStack(spacing: 0) {
            SlimRail(items: rail, selection: $section, tiny: shape.height == .tiny) { path = NavigationPath() }
            Divider()
            NavigationStack(path: $path) {
                readable(shape, screen(section ?? .home)).navigationDestination(for: Dest.self) { DestView(dest: $0) }
            }
            .safeAreaInset(edge: .bottom) { MiniPlayer() }
        }
    }

    /// Wide windows: a sidebar like the desktop app, with the list and its detail side by side.
    private func sidebarLayout(_ shape: WindowShape) -> some View {
        NavigationSplitView {
            List(selection: $section) {
                ForEach(sidebar) { s in Label(s.rawValue, systemImage: s.icon).tag(s as AppSection?) }
                if !app.viewData.playlists.isEmpty {
                    Section("Playlists") {
                        ForEach(app.viewData.playlists) { p in
                            Button { path.append(Dest.playlist(p.id)) } label: { Label(p.name, systemImage: "music.note.list") }
                        }
                    }
                }
                SwiftUI.Section { ProfileRow() }
            }
            .navigationTitle("FluidMusic")
            .navigationSplitViewColumnWidth(min: 220, ideal: shape.width == .xlarge ? Breakpoints.sidebarWidth + 20 : Breakpoints.sidebarWidth)
        } detail: {
            NavigationStack(path: $path) {
                readable(shape, screen(section ?? .home)).navigationDestination(for: Dest.self) { DestView(dest: $0) }
            }
        }
        .safeAreaInset(edge: .bottom) { MiniPlayer() }
    }

    @ViewBuilder private func screen(_ s: AppSection) -> some View {
        switch s {
        case .home: HomeView()
        case .search: SearchView()
        case .library: LibraryView()
        case .albums: AlbumsView()
        case .artists: ArtistsView()
        case .songs: SongsView()
        case .liked: LikedView()
        case .radio: RadioView()
        case .podcasts: PodcastsView()
        case .settings: SettingsView()
        }
    }
}

/// The slim rail: icons with short labels, for medium windows and short ones
/// (iPhone in landscape, narrow Split View). On very short windows the labels go.
struct SlimRail: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    let items: [AppSection]
    @Binding var selection: AppSection?
    let tiny: Bool
    let onPick: () -> Void

    private func isOn(_ s: AppSection) -> Bool {
        let cur = selection ?? .home
        let library: [AppSection] = [.library, .albums, .artists, .songs, .liked]
        if s == .library { return library.contains(cur) }
        return cur == s
    }

    var body: some View {
        ScrollView(.vertical, showsIndicators: false) {
            VStack(spacing: tiny ? 2 : 6) {
                ForEach(items) { s in
                    Button {
                        selection = s
                        onPick()
                    } label: {
                        VStack(spacing: 3) {
                            Image(systemName: s.icon)
                                .frame(width: 52, height: 30)
                                .background(isOn(s) ? pal.accent.opacity(0.38) : .clear, in: Capsule())
                            if !tiny { Text(s == .library ? "Library" : s.rawValue).font(.caption2.weight(isOn(s) ? .bold : .medium)).lineLimit(1) }
                        }
                        .foregroundStyle(isOn(s) ? pal.ink : pal.muted)
                        .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(s.rawValue)
                    .accessibilityAddTraits(isOn(s) ? .isSelected : [])
                }
                if let p = app.activeProfile {
                    Button { app.switchProfile() } label: { AvatarView(name: p.name, color: p.color, photo: p.photo, size: 30) }
                        .buttonStyle(.plain).padding(.top, 8).accessibilityLabel("Switch profile")
                }
            }
            .padding(.vertical, tiny ? 4 : 10)
        }
        .frame(width: Breakpoints.railWidth)
        .background(pal.side)
    }
}

/// iPhone: everything in your library, in one tab.
struct ProfileRow: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        if let p = app.activeProfile {
            Button { app.switchProfile() } label: {
                HStack {
                    AvatarView(name: p.name, color: p.color, photo: p.photo, size: 30)
                    VStack(alignment: .leading) {
                        Text(p.name).font(.subheadline.weight(.semibold))
                        Text("Switch profile").font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            if p.lock != nil { Button { app.lockNow() } label: { Label("Lock FluidMusic", systemImage: "lock") } }
        }
    }
}

struct DestView: View {
    let dest: Dest

    var body: some View {
        switch dest {
        case let .album(id): AlbumView(id: id)
        case let .artist(id): ArtistView(id: id)
        case let .playlist(id): PlaylistView(id: id)
        case .liked: LikedView()
        case .queue: QueueView()
        case .songs: SongsView()
        case .artists: ArtistsView()
        case .albums: AlbumsView()
        case .nowPlaying: NowPlayingView()
        case let .podcast(feed): PodcastView(feed: feed)
        case let .songInfo(id): SongInfoView(id: id)
        case let .foundInfo(t, image): SongInfoView(id: t.id, found: t, image: image)
        case .hidden: HiddenView()
        case .downloads: DownloadsView()
        case let .artistNamed(name): NamedArtistView(name: name)
        case let .onlinePlaylist(p): OnlinePlaylistView(list: p)
        }
    }
}

struct MiniPlayer: View {
    @Environment(Player.self) private var player
    @Environment(RemoteEngine.self) private var remote
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    @State private var showNow = false

    /// While another device plays, show what it's playing.
    private var shown: Track? {
        if remote.target != nil, let id = remote.targetState?.track_id { return app.tracks.first { $0.id == id } }
        return player.current
    }

    var body: some View {
        if let t = shown {
            VStack(spacing: 0) {
                PlayingOnBar()
                if t.radio == nil {
                    ProgressView(value: player.duration > 0 ? min(1, player.position / player.duration) : 0).tint(pal.ink)
                }
                HStack(spacing: 10) {
                    HStack {
                        TrackCoverView(t: t, size: 44, radius: 6)
                        VStack(alignment: .leading) {
                            Text(t.displayTitle).font(.subheadline.bold()).lineLimit(1)
                            ArtistLine(parts: t.nameParts(known: app.knownArtists), color: pal.muted).font(.footnote).lineLimit(1)
                        }
                        Spacer(minLength: 0)
                    }
                    .tapRow { showNow = true }
                    LikeButton(track: t)
                    SaveIcon(track: t).font(.title3)
                    let isPlaying = remote.target != nil ? (remote.targetState?.playing ?? false) : player.playing
                    Button { player.toggle() } label: { Image(systemName: isPlaying ? "pause.fill" : "play.fill").font(.title2) }
                        .accessibilityLabel(isPlaying ? "Pause" : "Play")
                    Button { player.next() } label: { Image(systemName: "forward.fill").font(.title3) }.accessibilityLabel("Next")
                }
                .padding(.horizontal, 12).padding(.vertical, 8)
            }
            .background(pal.bar)
            .sheet(isPresented: $showNow) { NowPlayingView() }
            .onChange(of: app.goTo) { showNow = false }
        }
    }
}

// MARK: - Library screens

struct StatusView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal

    var body: some View {
        VStack(spacing: 12) {
            switch app.status {
            case .checking: ProgressView("Loading your library…")
            case .denied:
                Text("Sign in to your server again").font(.title2.bold())
                Text("The server no longer accepts this device's token. It may have been revoked.").foregroundStyle(pal.muted)
            default:
                Text("Can't reach your server").font(.title2.bold())
                Text("Check that the server is running and that this device is on the same network or VPN.").foregroundStyle(pal.muted)
                FMButton(title: "Try again", primary: true) { app.refreshLibrary() }
            }
        }
        .multilineTextAlignment(.center)
        .padding(32)
    }
}

struct AlbumGrid: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    let albums: [Album]

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 16)], spacing: 18) {
            ForEach(albums) { a in
                VStack(alignment: .leading, spacing: 4) {
                    NavigationLink(value: Dest.album(a.id)) {
                        VStack(alignment: .leading, spacing: 4) {
                            CoverView(trackId: a.cover_track_id, seed: a.title, radius: 8)
                            Text(a.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                        }
                    }
                    .buttonStyle(.plain)
                    ArtistLine(parts: a.nameParts(known: app.knownArtists), rest: a.year.map { " · \($0)" } ?? "", color: pal.muted).font(.footnote).lineLimit(1)
                }
            }
        }
    }
}

struct AlbumsView: View {
    @Environment(AppModel.self) private var app
    @State private var sort = "Recently added"

    var body: some View {
        let list: [Album] = switch sort {
        case "Title": app.visibleAlbums.sorted { $0.title.lowercased() < $1.title.lowercased() }
        case "Artist": app.visibleAlbums.sorted { ($0.album_artist ?? "").lowercased() < ($1.album_artist ?? "").lowercased() }
        case "Year": app.visibleAlbums.sorted { ($0.year ?? 0) > ($1.year ?? 0) }
        default: app.visibleAlbums.sorted { $0.id > $1.id }
        }
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                ScrollView(.horizontal, showsIndicators: false) { Seg(options: ["Recently added", "Title", "Artist", "Year"], value: $sort) }
                AlbumGrid(albums: list)
            }
            .padding()
        }
        .navigationTitle("Albums")
    }
}

struct Hero<Extra: View>: View {
    @Environment(\.pal) private var pal
    let eyebrow: String
    let title: String
    let sub: String?
    /// Who it's by, with names to tap.
    var by: [NamePart] = []
    let meta: String
    let cover: AnyView
    let play: () -> Void
    let shuffle: () -> Void
    /// Off for a playlist that only plays in a service's own player.
    var playable = true
    @ViewBuilder var extra: Extra

    var body: some View {
        ViewThatFits {
            HStack(alignment: .bottom, spacing: 24) { cover.frame(width: 220, height: 220); info }
            VStack(alignment: .leading, spacing: 16) { cover.frame(width: 200, height: 200); info }
        }
    }

    private var info: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(eyebrow.uppercased()).font(.caption.weight(.bold)).foregroundStyle(pal.ink2)
            Text(title).font(.largeTitle.bold())
            if let sub { Text(sub).font(.title3.bold()).foregroundStyle(pal.accentInk) }
            if !by.isEmpty { ArtistLine(parts: by, color: pal.accentInk).font(.title3.bold()) }
            Text(meta).foregroundStyle(pal.muted)
            HStack {
                if playable {
                    FMButton(title: "Play", primary: true, action: play)
                    FMButton(title: "Shuffle", action: shuffle)
                }
                extra
            }
        }
    }
}

struct AlbumView: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    let id: Int64
    @State private var detail: AlbumDetail?
    @State private var missing = false

    var body: some View {
        ScrollView {
            // What's already here shows at once, and stays when the server can't be reached.
            if let d = app.albumVisible(id) ? detail ?? app.albumHere(id) : nil {
                VStack(alignment: .leading, spacing: 16) {
                    Hero(eyebrow: "Album", title: d.album.title, sub: nil, by: d.album.album_artist == nil ? [] : d.album.nameParts(known: app.knownArtists),
                         meta: [d.album.year.map(String.init), d.tracks.first(where: { $0.genre != nil })?.genre, "\(d.tracks.count) songs"].compactMap { $0 }.joined(separator: " · "),
                         cover: AnyView(CoverView(trackId: d.album.cover_track_id, seed: d.album.title, radius: 10)),
                         play: { player.play(d.tracks) }, shuffle: { player.shufflePlay(d.tracks) }) { DownloadButton(list: d.tracks) }
                    LazyVStack { ForEach(d.tracks.indices, id: \.self) { i in TrackRow(list: d.tracks, i: i, numbered: true, covers: d.album.song_covers == true) } }
                }
                .padding()
            } else if missing {
                Text("Album not found").font(.title2).padding(32)
            } else {
                ProgressView().padding(40)
            }
        }
        .task(id: "\(id)-\(app.inDecoy)-\(app.synced)") {
            missing = false
            guard app.albumVisible(id) else { missing = true; return }
            do { detail = try await app.api?.album(id) } catch { missing = true }
        }
    }
}

struct ArtistsView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal

    var body: some View {
        List(app.visibleArtists) { a in
            NavigationLink(value: Dest.artist(a.id)) {
                HStack {
                    CoverView(trackId: app.visibleAlbums.first { $0.album_artist_id == a.id }?.cover_track_id ?? app.visibleTracks.first { $0.isByArtist(a.id) }?.id,
                              seed: a.name, size: 48, round: true)
                    VStack(alignment: .leading) {
                        Text(a.name).font(.body.weight(.semibold))
                        Text("\(a.album_count) albums · \(a.track_count) songs").font(.footnote).foregroundStyle(pal.muted)
                    }
                }
            }
        }
        .listStyle(.plain)
        .navigationTitle("Artists")
    }
}

struct ArtistView: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    @Environment(\.dismiss) private var dismiss
    let id: Int64
    @State private var detail: ArtistDetail?
    @State private var merging = false
    @State private var deleting: DeleteAsk?
    @State private var pick = SongPicker()
    /// The artist was deleted, so this page closes with the sheet.
    @State private var leaving = false

    var body: some View {
        ScrollView {
            // What's already here shows at once, and stays when the server can't be reached.
            if let d = detail ?? app.artistHere(id), !(d.tracks.isEmpty && d.albums.isEmpty) {
                VStack(alignment: .leading, spacing: 16) {
                    Hero(eyebrow: "Artist", title: d.artist.name, sub: nil, meta: "\(d.albums.count) albums · \(d.tracks.count) songs",
                         cover: AnyView(CoverView(trackId: d.albums.first?.cover_track_id ?? d.tracks.first?.id, seed: d.artist.name, round: true)),
                         play: { player.play(d.tracks) }, shuffle: { player.shufflePlay(d.tracks) }) {
                        DownloadButton(list: d.tracks)
                        // The same artist under another name, or on another platform.
                        if app.canManage { FMButton(title: "Merge artists") { merging = true } }
                        if app.canManage && !d.tracks.isEmpty { FMButton(title: "Delete artist…", danger: true) { askDelete() } }
                    }
                    if !d.tracks.isEmpty {
                        Text("In your library").font(.title2.bold())
                        ForEach(Array(d.tracks.prefix(10).indices), id: \.self) { i in TrackRow(list: d.tracks, i: i) }
                    }
                    if !app.inDecoy { ArtistSongsView(name: d.artist.name, owned: d.tracks, pick: pick) }
                    if !d.albums.isEmpty {
                        Text("Albums").font(.title2.bold())
                        AlbumGrid(albums: d.albums)
                    }
                }
                .padding()
            } else if detail != nil {
                Text("Artist not found").font(.title2).padding(32)
            } else {
                ProgressView().padding(40)
            }
        }
        .pickBar(pick)
        .environment(\.onArtist, .artist(id))
        .sheet(isPresented: $merging) { MergeArtistsView(name: (detail ?? app.artistHere(id))?.artist.name ?? "", id: id) }
        .sheet(item: $deleting, onDismiss: { if leaving { dismiss() } else { Task { await load() } } }) { ask in
            DeleteSongSheet(ask: ask) {
                // Nothing left to show, unless songs by others keep the artist here.
                if case .artist(let d) = ask, d.songsByOthers == 0 { leaving = true }
            }
        }
        .task(id: "\(id)-\(app.inDecoy)-\(app.synced)") { await load() }
    }

    private func load() async {
        guard let r = try? await app.api?.artist(id) else { return }
        detail = ArtistDetail(artist: r.artist, albums: r.albums.filter { app.albumVisible($0.id) }, tracks: r.tracks.filter { app.albumVisible($0.album_id) })
    }

    /// Asks before deleting, with the songs as the library has them now.
    private func askDelete() {
        Task {
            do {
                guard let d = try await app.api?.artist(id) else { return }
                if d.tracks.isEmpty { app.showToast("\(d.artist.name) has no songs to delete") } else { deleting = .artist(d) }
            } catch {
                app.showToast(error.localizedDescription)
            }
        }
    }
}

struct SongsView: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player

    @State private var vocals = Vocals.all
    @State private var anyInstrumental = false

    var body: some View {
        let all = app.visibleTracks
        // Play and Shuffle play what's shown.
        let list = vocals == .all ? all : all.filter { vocals.fits($0.instrumental) }
        List {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    FMButton(title: "Play", primary: true) { player.play(list) }
                    FMButton(title: "Shuffle") { player.shufflePlay(list) }
                }
                VocalsChips(any: anyInstrumental, value: $vocals)
                LibraryDownloads()
            }
            ForEach(list.indices, id: \.self) { i in TrackRow(list: list, i: i) }
        }
        .listStyle(.plain)
        .navigationTitle("Songs")
        .task(id: all.count) { anyInstrumental = all.contains { $0.instrumental } }
    }
}

struct SearchView: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    @Environment(\.pal) private var pal
    @State private var pick = SongPicker()
    @State private var downloading: ArtistToGet?
    /// Kept in the app model, so what you typed survives the layout changing with the window.
    private var q: String {
        get { app.searchText }
        nonmutating set { app.searchText = newValue }
    }
    /// What was found, kept the same way.
    private var kept: SearchKept { app.search }
    private var res: SearchResults? { kept.res }
    private var ext: ExternalResult? { kept.ext }
    private var plug: [Track] { kept.plug.filter { kept.vocals.fits($0.instrumental) } }
    /// Whether anything found is an instrumental, so there's something to filter.
    private var anyInstrumental: Bool {
        (kept.res?.tracks.contains { $0.instrumental } ?? false) || kept.plug.contains { $0.instrumental } || (kept.ext?.results.contains { $0.instrumental } ?? false)
    }
    private var onlyLists: Bool { kept.onlyLists }
    private var allLists: Bool { kept.allLists }

    private var myLists: [Playlist] { app.viewData.playlists.filter { nameMatches($0.name, q) } }
    private var foundLists: [ExternalPlaylist] { ext?.playlists ?? [] }

    /// Everything by the artist you searched for, or several of the songs found.
    private func downloadButtons(_ hits: [ExternalHit]) -> some View {
        HStack(spacing: 10) {
            if let a = searchedArtist(hits) {
                FMButton(title: "Download all songs") { if app.downloaderOn() { downloading = a } }
                    .accessibilityLabel("Download all songs by \(a.name)")
            }
            if !pick.on {
                FMButton(title: "Select songs") {
                    guard app.downloaderOn() else { return }
                    let kept = self.kept
                    pick.start {
                        (kept.ext?.results ?? []).filter { kept.vocals.fits($0.instrumental) }
                            .compactMap { h in h.toGet.map { SongPick(key: h.pickKey, song: $0) } }
                    }
                }
            }
        }
    }

    /// The artist whose name you typed, when there is one: in your library, or with songs among the ones found.
    private func searchedArtist(_ hits: [ExternalHit]) -> ArtistToGet? {
        if let a = app.libraryArtist(q) { return ArtistToGet(name: a.name, owned: app.artistHere(a.id)?.tracks ?? []) }
        let want = artistNameKey(q)
        guard !want.isEmpty else { return nil }
        for h in hits {
            if let name = nameParts(h.artist, known: app.knownArtists).compactMap(\.to).first(where: { artistNameKey(plainName($0.name)) == want })?.name {
                return ArtistToGet(name: plainName(name), owned: [])
            }
        }
        return nil
    }

    /// Your playlists with that name, then the ones on YouTube and other services.
    @ViewBuilder private var playlists: some View {
        let mine = myLists, found = foundLists
        Text("Playlists").font(.title2.bold()).padding(.top, 6)
        ForEach(mine) { p in
            NavigationLink(value: Dest.playlist(p.id)) { Label(p.name, systemImage: "music.note.list") }
        }
        ForEach(onlyLists || allLists ? found : Array(found.prefix(4))) { p in ExternalPlaylistRow(list: p) }
        if found.count > 4 && !onlyLists {
            Button(allLists ? "Show fewer" : "See \(found.count - 4) more") { kept.allLists.toggle() }.font(.footnote.bold())
        }
        if onlyLists && mine.isEmpty && found.isEmpty {
            Text("No playlists found yet. Try fewer words.").foregroundStyle(pal.muted)
        }
        if onlyLists && !app.inDecoy && !app.settings.inSearch(ServiceIds.youtube) {
            Text("Playlists on YouTube aren't searched, because YouTube is off in Settings › Services.").font(.footnote).foregroundStyle(pal.muted)
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                RecentSearches(typed: q) { q = $0 }
                if !q.isEmpty {
                    Picker("Search in", selection: Binding(get: { kept.onlyLists }, set: { kept.onlyLists = $0 })) {
                        Text("Everything").tag(false)
                        Text("Playlists").tag(true)
                    }
                    .pickerStyle(.segmented)
                    if !onlyLists { VocalsChips(any: anyInstrumental, value: Binding(get: { kept.vocals }, set: { kept.vocals = $0 })) }
                }
                if onlyLists && !q.isEmpty {
                    playlists
                } else if let r = res, !q.isEmpty {
                    let songs = r.tracks.filter { kept.vocals.fits($0.instrumental) }
                    if songs.isEmpty && r.albums.isEmpty && r.artists.isEmpty {
                        Text("No songs, albums or artists match. Check the spelling or try fewer words.").foregroundStyle(pal.muted)
                    }
                    if !songs.isEmpty {
                        Text("Songs").font(.title2.bold())
                        ForEach(Array(songs.prefix(10).indices), id: \.self) { i in TrackRow(list: songs, i: i) }
                    }
                    if !r.albums.isEmpty {
                        Text("Albums").font(.title2.bold())
                        AlbumGrid(albums: r.albums)
                    }
                    if !r.artists.isEmpty {
                        Text("Artists").font(.title2.bold())
                        ForEach(r.artists) { a in NavigationLink(a.name, value: Dest.artist(a.id)) }
                    }
                    // Every artist has a page, also ones you have nothing by.
                    let typed = q.trimmingCharacters(in: .whitespaces)
                    if !app.inDecoy && typed.count >= 2 && app.libraryArtist(typed) == nil {
                        NavigationLink(value: Dest.artistNamed(typed)) { Label("Artist page for \(typed)", systemImage: "person") }
                    }
                } else {
                    Text("Find songs, albums, artists and playlists, on your server and online.").foregroundStyle(pal.muted)
                }
                if !onlyLists && !q.isEmpty && !(myLists.isEmpty && foundLists.isEmpty) { playlists }
                if !onlyLists && !plug.isEmpty && !q.isEmpty {
                    Text("From your plugins").font(.title2.bold()).padding(.top, 6)
                    Text("Free songs your plugins found, through your server").font(.footnote).foregroundStyle(pal.muted)
                    ForEach(plug.indices, id: \.self) { i in PluginSongRow(list: plug, i: i) }
                }
                if let x = ext, !q.isEmpty {
                    let hits = x.results.filter { kept.vocals.fits($0.instrumental) }
                    if !onlyLists && !hits.isEmpty {
                        Text("On other services").font(.title2.bold()).padding(.top, 6)
                        if app.canDownload && hits.contains(where: \.canSave) { downloadButtons(hits) }
                        ForEach(hits) { h in
                            if pick.on, let s = h.toGet {
                                PickRow(pick: pick, key: h.pickKey, song: s, image: h.image, detail: externalNames[h.service])
                            } else {
                                ExternalSongRow(hit: h)
                            }
                        }
                    }
                    ForEach(x.sources.filter { $0.error != nil }, id: \.service) { s in
                        Text("\(externalNames[s.service] ?? s.service): \(s.error ?? "")").font(.footnote).foregroundStyle(pal.muted)
                    }
                }
            }
            .padding()
        }
        .pickBar(pick)
        .sheet(item: $downloading) { a in DownloadArtistSheet(name: a.name, owned: a.owned) }
        // Other words, other songs.
        .onChange(of: q) { kept.allLists = false; pick.stop() }
        .task(id: app.canManage) { await app.checkDownloader() }
        .task(id: "ext-\(q)-\(app.inDecoy)") {
            guard !app.inDecoy, let req = app.settings.externalRequest(q), let api = app.api else { kept.ext = nil; kept.extFor = nil; return }
            // Back at this search: it has its answers.
            let key = "\(api.conn.url) \(req.youtube) \(req.spotify != nil) \(req.soundcloud != nil) \(req.q)"
            if kept.extFor == key { return }
            try? await Task.sleep(nanoseconds: 450_000_000)
            if Task.isCancelled { return }
            var ask = SearchTaste.shared.with(req, app: app)
            ask.playlists = true
            if let r = try? await api.externalSearch(ask) {
                kept.ext = r
                kept.extFor = key
                app.logLookups(r.lookups)
            }
            if !Task.isCancelled { await SearchTaste.shared.refresh(app: app) }
        }
        .task(id: "plug-\(q)-\(app.inDecoy)") {
            // Free music sources from Settings › Plugins (an older server has none).
            let text = q.trimmingCharacters(in: .whitespaces)
            guard !app.inDecoy, text.count >= 2, let api = app.api else { kept.plug = []; kept.plugFor = nil; return }
            let key = "\(api.conn.url) \(text)"
            if kept.plugFor == key { return }
            try? await Task.sleep(nanoseconds: 600_000_000)
            if Task.isCancelled { return }
            if let r = try? await api.pluginSearch(text) {
                kept.plug = r.suggestions.map(\.track)
                kept.plugFor = key
                app.logLookups(r.lookups)
            } else if !Task.isCancelled {
                kept.plug = []
                kept.plugFor = nil
            }
        }
        .navigationTitle("Search")
        .searchable(text: Binding(get: { app.searchText }, set: { app.searchText = $0 }), prompt: "Songs, artists, albums, playlists")
        // Keep it in your recent searches once you stop typing, press Search or leave.
        .task(id: "recent-\(q)") {
            try? await Task.sleep(nanoseconds: searchSettleNs)
            if !Task.isCancelled { app.rememberSearch(q) }
        }
        .onSubmit(of: .search) { app.rememberSearch(q) }
        .onDisappear { app.rememberSearch(q) }
        .task(id: "\(q)-\(app.inDecoy)") {
            let text = q.trimmingCharacters(in: .whitespaces)
            guard !text.isEmpty else { kept.res = nil; return }
            try? await Task.sleep(nanoseconds: 200_000_000)
            if Task.isCancelled { return }
            let r = (try? await app.api?.search(text)).map(app.filter)
            // Left before it answered: what's there stays.
            if !Task.isCancelled { kept.res = r }
        }
    }
}

struct LikedView: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    @Environment(\.pal) private var pal

    var body: some View {
        let list = app.resolve(app.viewData.likes)
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Hero(eyebrow: "Playlist", title: "Liked songs", sub: nil, meta: "\(list.count) songs",
                     cover: AnyView(RoundedRectangle(cornerRadius: 10).fill(pal.accent).overlay(Image(systemName: "heart.fill").font(.system(size: 64)).foregroundStyle(.white))),
                     play: { player.play(list) }, shuffle: { player.shufflePlay(list) }) { DownloadButton(list: list) }
                if list.isEmpty { Text("Songs you like show up here. Press the heart next to any song.").foregroundStyle(pal.muted) }
                LazyVStack { ForEach(list.indices, id: \.self) { i in TrackRow(list: list, i: i) } }
            }
            .padding()
        }
    }
}

struct PlaylistView: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    @Environment(\.dismiss) private var dismiss
    @Environment(\.pal) private var pal
    let id: String
    @State private var deleting = false
    /// Held on to here: once converted, the playlist is gone from the list.
    @State private var converting: Playlist?
    @State private var picking: PickedSong?
    @State private var onMissing = false

    var body: some View {
        ScrollView {
            if let p = app.viewData.playlists.first(where: { $0.id == id }) {
                let mine = app.resolve(p.tracks)
                let rows = app.rows(p, mine: mine)
                let list = rows.map(\.t)
                let own = playerOf(p)
                let readOnly = app.active?.preview == true
                let missing = readOnly || app.inDecoy ? 0 : (p.online?.songs ?? []).filter(\.missing).count
                // With nothing found, what wasn't is all there is to show.
                let showMissing = missing > 0 && (onMissing || list.isEmpty)
                VStack(alignment: .leading, spacing: 16) {
                    Hero(eyebrow: "Playlist", title: p.name, sub: nil, meta: own.map { "From \(externalNames[$0.service] ?? "")" } ?? "\(list.count) songs",
                         cover: AnyView(CoverView(trackId: mine.first?.id, seed: p.name, radius: 10)),
                         play: { app.playList(list, at: 0, with: player) }, shuffle: { app.playList(list, at: nil, with: player) }, playable: own == nil) {
                        if own == nil { DownloadButton(list: mine) }
                        if !readOnly, app.canManage, !mine.isEmpty { FMButton(title: "Convert to album") { converting = p } }
                        if !readOnly { FMButton(title: "Delete…", danger: true) { deleting = true } }
                    }
                    if p.online != nil { StillComing(list: p) }
                    if p.online != nil, !readOnly, !app.inDecoy { ImportedSongs(list: p) }
                    if let own {
                        EmbedWeb(src: own.src).frame(maxWidth: .infinity).frame(height: 460).clipShape(RoundedRectangle(cornerRadius: 12))
                    }
                    if list.isEmpty && p.online == nil { Text("Add songs from any list with the ••• button.").foregroundStyle(pal.muted) }
                    if missing > 0, !list.isEmpty {
                        Picker("Which songs", selection: $onMissing) {
                            Text("Songs \(list.count)").tag(false)
                            Text("Not found \(missing)").tag(true)
                        }
                        .pickerStyle(.segmented)
                    }
                    if showMissing { MissingSongsView(list: p) { picking = PickedSong(song: $0) } }
                    LazyVStack {
                        ForEach(showMissing ? 0..<0 : list.indices, id: \.self) { i in
                            let r = rows[i]
                            TrackRow(list: list, i: i, onPlay: { app.playList(list, at: i, with: player) },
                                     onFix: readOnly ? nil : fix(r),
                                     onRemove: readOnly ? nil : { remove(r) })
                        }
                    }
                }
                .padding()
            } else {
                Text("Playlist not found").padding(32)
            }
        }
        // Back from the album it became: there's no playlist here any more.
        .onAppear { if !app.viewData.playlists.contains(where: { $0.id == id }) { dismiss() } }
        .sheet(item: $picking) { x in PickSong(id: id, song: x.song) }
        .task { if app.ytReady == nil { await app.checkDownloader() } }
        .sheet(item: $converting) { p in PlaylistToAlbumSheet(playlist: p, songs: app.resolve(p.tracks)) }
        .alert("Delete \(app.viewData.playlists.first { $0.id == id }?.name ?? "this playlist")?", isPresented: $deleting) {
            Button("Cancel", role: .cancel) {}
            Button("Delete playlist", role: .destructive) {
                app.deletePlaylist(id)
                dismiss()
            }
        } message: {
            Text("The songs stay in your library.")
        }
    }

    private func fix(_ r: PlaylistRow) -> (() -> Void)? {
        guard let s = r.song else { return nil }
        return { picking = PickedSong(song: s) }
    }

    private func remove(_ r: PlaylistRow) {
        if let at = r.at { app.removeFromPlaylist(id, at: at) } else { app.changeSongs(id) { $0 == r.song ? nil : $0 } }
    }
}

struct QueueView: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    @Environment(\.pal) private var pal

    var body: some View {
        List {
            if player.queue.isEmpty { Text("Nothing is playing. Play an album or a song and it shows up here.").foregroundStyle(pal.muted) }
            ForEach(player.queue.indices, id: \.self) { i in
                let t = player.queue[i]
                HStack {
                    CoverView(trackId: t.id, seed: t.album ?? t.displayTitle, size: 40, radius: 4)
                    VStack(alignment: .leading) {
                        Text(t.displayTitle).foregroundStyle(i == player.index ? pal.accentInk : pal.ink).lineLimit(1)
                        ArtistLine(parts: t.nameParts(known: app.knownArtists), color: pal.muted).font(.footnote).lineLimit(1)
                    }
                    Spacer()
                    if i == player.index { Text("Now playing").font(.caption).foregroundStyle(pal.muted) }
                }
                .tapRow { player.jump(to: i) }
            }
        }
        .listStyle(.plain)
        .navigationTitle("Queue")
    }
}

struct NowPlayingView: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    @Environment(LyricsEngine.self) private var lyrics
    @Environment(\.pal) private var theme
    /// The playing song's main cover colours; nil without a cover.
    @State private var cover: [String]?
    @State private var showQueue = false
    @State private var infoFor: Int64?
    @State private var showPlayOn = false
    @State private var showLyrics = false

    private var look: CoverLook? { cover.flatMap { coverLook($0, light: theme.p.light, ink: theme.p.ink) } }
    /// The theme, in the cover's colours.
    private var pal: Pal { look.map(theme.inCover) ?? theme }

    var body: some View {
        if let t = player.current {
            GeometryReader { geo in screen(t, geo.size) }
            .background {
                ZStack {
                    pal.bg
                    if let look {
                        LinearGradient(colors: [Color(hex: look.wash), pal.bg], startPoint: .top, endPoint: .bottom)
                    }
                    VisualiserView(style: app.settings.visual, playing: player.playing).opacity(0.85)
                    LinearGradient(colors: [.black.opacity(0.25), .clear, .clear, .black.opacity(0.45)], startPoint: .top, endPoint: .bottom)
                        .allowsHitTesting(false)
                }
                .ignoresSafeArea()
            }
            .foregroundStyle(pal.ink)
            .environment(\.pal, pal)
            .animation(.easeInOut(duration: 0.8), value: look)
            .task(id: app.api?.coverURL(for: t)) {
                guard let url = app.api?.coverURL(for: t) else { cover = nil; return }
                let found = await CoverColors.of(url)
                if !Task.isCancelled { cover = found }
            }
            .sheet(isPresented: $showQueue) { NavigationStack { QueueView() } }
            .sheet(item: Binding(get: { infoFor.map(InfoId.init) }, set: { infoFor = $0?.id })) { x in NavigationStack { SongInfoView(id: x.id) } }
            .sheet(isPresented: $showPlayOn) { PlayOnSheet() }
            // Lyrics load with Now playing, for the card under the cover.
            .task(id: "\(t.id)-\(lyrics.online)") { await lyrics.load(t) }
        } else {
            Text("Nothing is playing.").padding(32)
        }
    }

    private func found(_ st: LyricsState?) -> Bool {
        if case .some(.ok) = st { return true }
        return false
    }

    /// The cover and controls fill the screen. Lyrics sit under them: scroll
    /// down for the card, or open them in full in the cover's place.
    @ViewBuilder private func screen(_ t: Track, _ size: CGSize) -> some View {
        let wide = size.width > size.height
        let full = showLyrics && t.isLibrary
        let w = max(0, size.width - 48), h = max(0, size.height - 48)
        if full && !wide {
            VStack(spacing: 20) {
                LyricsPanel(track: t)
                info(t)
            }
            .frame(maxWidth: 560)
            .padding(24)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            let state = full ? nil : lyrics.state(t)
            let hasCard = found(state)
            ScrollView {
                VStack(spacing: 16) {
                    Group {
                        if wide {
                            let side = min(420, w * 0.45, h)
                            HStack(spacing: 48) { art(t, full: full, side: side); info(t).frame(maxWidth: 460) }
                        } else {
                            VStack(spacing: 24) { art(t, full: false, side: min(360, w)); info(t) }
                        }
                    }
                    // Leaves room for the top of the card to show, so you know it's there.
                    .frame(maxWidth: .infinity, minHeight: hasCard ? max(0, h - 40) : h)
                    if case let .some(.ok(_, synced, plain)) = state {
                        LyricsCard(synced: synced, plain: plain, position: player.position, color: look.map { Color(hex: $0.card) } ?? pal.accent) { showLyrics = true }
                            .frame(maxWidth: 720)
                            .id(t.id)
                    }
                }
                .padding(24)
            }
        }
    }

    @ViewBuilder private func art(_ t: Track, full: Bool, side: CGFloat) -> some View {
        if full {
            LyricsPanel(track: t).frame(width: side, height: side)
        } else {
            TrackCoverView(t: t, size: side, radius: 14).shadow(radius: 30)
        }
    }

    private func info(_ t: Track) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(t.displayTitle).font(.title.bold()).lineLimit(2)
            ArtistLine(parts: t.nameParts(known: app.knownArtists), rest: t.album.map { " · \($0)" } ?? "", color: pal.ink2).lineLimit(2)
            if t.radio != nil {
                HStack(spacing: 8) {
                    Text("LIVE").font(.caption.bold()).foregroundStyle(.white)
                        .padding(.horizontal, 8).padding(.vertical, 3).background(pal.accent, in: RoundedRectangle(cornerRadius: 5))
                    Text(player.buffering ? "Connecting…" : player.playing ? "Playing" : "Live").font(.footnote).foregroundStyle(pal.muted)
                }
            } else {
                Slider(value: Binding(get: { player.position }, set: { player.seek($0) }), in: 0...max(1, player.duration))
                HStack {
                    Text(formatTime(Int64(player.position))).font(.caption).monospacedDigit()
                    Spacer()
                    Text(formatTime(Int64(player.duration))).font(.caption).monospacedDigit()
                }
                .foregroundStyle(pal.muted)
            }
            controls(t)
                .frame(maxWidth: .infinity)
            if t.external != nil { SaveButton(track: t).buttonStyle(.bordered).buttonBorderShape(.capsule).frame(maxWidth: .infinity) }
            HStack {
                // "Not saved" goes once it is.
                let kept = t.external?.id.hasPrefix("yt-") == true && app.saves.state(app, t)?.done == true
                Text(kept ? t.external?.source ?? "" : trackFormat(t)).font(.footnote).foregroundStyle(pal.muted).lineLimit(1)
                Spacer()
                LikeButton(track: t)
                if t.isLibrary {
                    Button { showLyrics.toggle() } label: {
                        Image(systemName: "quote.bubble").foregroundStyle(showLyrics ? pal.accentInk : pal.ink)
                    }
                    .accessibilityLabel(showLyrics ? "Hide lyrics" : "Show lyrics")
                }
                Button { infoFor = t.id } label: { Image(systemName: "info.circle") }.accessibilityLabel("Song info")
                Button { showQueue = true } label: { Image(systemName: "list.bullet") }.accessibilityLabel("Queue")
                // Play on: this device (AirPlay, Bluetooth) and other FluidMusic devices.
                Button { showPlayOn = true } label: { Image(systemName: "hifispeaker.2") }.accessibilityLabel("Play on")
            }
        }
    }

    private var playButton: some View {
        Button { player.toggle() } label: {
            Image(systemName: player.playing ? "pause.fill" : "play.fill").font(.title).foregroundStyle(pal.bg)
                .frame(width: 68, height: 68).background(pal.ink, in: Circle())
        }
        .accessibilityLabel(player.playing ? "Pause" : "Play")
    }

    @ViewBuilder private func controls(_ t: Track) -> some View {
        if t.podcast != nil {
            // Podcasts: back 15, forward 30 and their own speed.
            HStack(spacing: 28) {
                Button { player.cycleSpeed() } label: {
                    Text(speedLabel(player.podcastSpeed)).font(.subheadline.bold().monospacedDigit())
                        .frame(minWidth: 44, minHeight: 32).background(pal.ctl, in: Capsule())
                }
                .accessibilityLabel("Playback speed, \(speedLabel(player.podcastSpeed))")
                Button { player.skip(by: -15) } label: { Image(systemName: "gobackward.15").font(.title) }.accessibilityLabel("Back 15 seconds")
                playButton
                Button { player.skip(by: 30) } label: { Image(systemName: "goforward.30").font(.title) }.accessibilityLabel("Forward 30 seconds")
                Button { player.next() } label: { Image(systemName: "forward.end.fill").font(.title3) }.accessibilityLabel("Next")
            }
        } else if t.radio != nil {
            HStack(spacing: 28) {
                Button { player.previous() } label: { Image(systemName: "backward.fill").font(.title) }.accessibilityLabel("Previous")
                playButton
                Button { player.next() } label: { Image(systemName: "forward.fill").font(.title) }.accessibilityLabel("Next")
            }
        } else {
            HStack(spacing: 28) {
                Button { player.toggleShuffle() } label: { Image(systemName: "shuffle").foregroundStyle(player.shuffle ? pal.accentInk : pal.ink2) }
                    .accessibilityLabel("Shuffle")
                Button { player.previous() } label: { Image(systemName: "backward.fill").font(.title) }.accessibilityLabel("Previous")
                playButton
                Button { player.next() } label: { Image(systemName: "forward.fill").font(.title) }.accessibilityLabel("Next")
                Button { player.cycleRepeat() } label: {
                    Image(systemName: player.repeatMode == 2 ? "repeat.1" : "repeat").foregroundStyle(player.repeatMode == 0 ? pal.ink2 : pal.accentInk)
                }
                .accessibilityLabel("Repeat")
            }
        }
    }
}

/// Keeps these songs on this device for listening offline, or removes them.
struct DownloadButton: View {
    @Environment(AppModel.self) private var app
    let list: [Track]

    var body: some View {
        let d = app.downloads
        let songs = list.filter(\.isLibrary)
        if let server = app.downloadServer, let api = app.api, !songs.isEmpty {
            if let p = d.progress {
                FMButton(title: "\(p.done)/\(p.total)") {}
            } else if songs.allSatisfy({ d.has(server, $0) }) {
                FMButton(title: "Downloaded ✓") { d.remove(server, songs) }
            } else {
                FMButton(title: "Download") {
                    Task {
                        let failed = await d.download(api, server: server, songs)
                        app.showToast(failed > 0 ? "Couldn't download \(failed) of \(songs.count) songs" : "Downloaded for listening offline")
                    }
                }
            }
        }
    }
}

/// Wraps a song id for `.sheet(item:)`.
struct InfoId: Identifiable { let id: Int64 }
