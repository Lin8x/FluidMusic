import SwiftUI

// Radio and Podcasts, like the web app (apps/desktop/src/views/Radio.tsx and
// Podcasts.tsx). Both go through your server, every lookup is in the Privacy
// log, and neither is available in decoy mode.

/// Station and show artwork from your server, with a coloured letter until it loads.
struct MediaCover: View {
    @Environment(AppModel.self) private var app
    let imageId: String?
    let seed: String
    var size: CGFloat? = nil
    var radius: CGFloat = 8

    private var hue: Double { Double(abs(seed.hashValue) % 360) / 360 }

    var body: some View {
        ZStack {
            LinearGradient(colors: [Color(hue: hue, saturation: 0.45, brightness: 0.55), Color(hue: (hue + 0.11).truncatingRemainder(dividingBy: 1), saturation: 0.5, brightness: 0.3)],
                           startPoint: .topLeading, endPoint: .bottomTrailing)
            Text(String(seed.prefix(1)).uppercased()).font(.title.bold()).foregroundStyle(.white.opacity(0.85))
            if let id = imageId, let url = app.api?.mediaImageURL(id) {
                AsyncImage(url: url) { img in img.resizable().scaledToFill() } placeholder: { Color.clear }
            }
        }
        .frame(width: size, height: size)
        .aspectRatio(1, contentMode: .fit)
        .clipShape(RoundedRectangle(cornerRadius: radius))
        .accessibilityHidden(true)
    }
}

struct Chip: View {
    @Environment(\.pal) private var pal
    let title: String
    let on: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title).font(.footnote.weight(.semibold))
                .padding(.horizontal, 14).frame(height: 32)
                .background(on ? pal.accent : pal.ctl, in: Capsule())
                .foregroundStyle(on ? Color.white : pal.ink)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

// MARK: - Radio

struct RadioView: View {
    @Environment(AppModel.self) private var app
    @Environment(RadioEngine.self) private var radio
    @Environment(\.pal) private var pal
    @State private var q = ""
    /// nil: popular stations; "fav": favourites only; otherwise a genre tag.
    @State private var genre: String?
    @State private var list: [Station]?
    @State private var failed = false

    private var searching: Bool { !q.trimmingCharacters(in: .whitespaces).isEmpty }
    private var favOnly: Bool { genre == "fav" && !searching }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if !radio.allowed {
                    Text(app.inDecoy ? "Radio isn’t available in this mode." : "Radio is turned off. Turn it on in Settings › Services.").foregroundStyle(pal.muted)
                } else {
                    content
                }
            }
            .padding()
        }
        .navigationTitle("Radio")
        .searchable(text: $q, prompt: "Search stations by name, genre or city")
        .task(id: "\(q)|\(genre ?? "")|\(radio.allowed)|\(app.synced)") { await load() }
    }

    @ViewBuilder private var content: some View {
        if !searching {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    Chip(title: "Popular", on: genre == nil) { genre = nil }
                    Chip(title: "Favourites", on: genre == "fav") { genre = "fav" }
                    ForEach(RADIO_GENRES) { g in Chip(title: g.label, on: genre == g.tag) { genre = g.tag } }
                }
            }
        }
        if favOnly || (!searching && genre == nil) {
            Text("Your favourites").font(.title2.bold())
            if radio.favourites.isEmpty {
                Text("No favourites yet. Press the heart on a station to keep it here.").foregroundStyle(pal.muted)
            } else {
                StationGrid(items: radio.favourites.map { StationItem(saved: $0, station: nil) })
            }
        }
        if !favOnly {
            let title = searching ? "Stations" : (RADIO_GENRES.first { $0.tag == genre }?.label ?? "Popular stations")
            Text(title).font(.title2.bold())
            if failed {
                Text("Can’t reach the station directory right now.").foregroundStyle(pal.muted)
            } else if let list {
                if list.isEmpty {
                    Text("No stations found.").foregroundStyle(pal.muted)
                } else {
                    // Favourites first.
                    let favs = Set(radio.favourites.map(\.uuid))
                    let sorted = list.filter { favs.contains($0.uuid) } + list.filter { !favs.contains($0.uuid) }
                    StationGrid(items: sorted.map { StationItem(saved: $0.saved, station: $0) })
                }
            } else {
                Text("Finding stations…").foregroundStyle(pal.muted)
            }
        }
        Text("Real stations from Radio Browser, a free and open directory. Streams play through your server, so stations see your server’s address, not this device’s.")
            .font(.footnote).foregroundStyle(pal.muted)
    }

    private func load() async {
        guard radio.allowed, !favOnly else { return }
        failed = false
        if searching {
            try? await Task.sleep(nanoseconds: 400_000_000)
            if Task.isCancelled { return }
        }
        do {
            let r = try await radio.search(q: searching ? q : nil, tag: searching ? nil : genre)
            if !Task.isCancelled { list = r }
        } catch {
            if !Task.isCancelled {
                failed = true
                list = []
            }
        }
    }
}

/// A station from a search (fresh, playable now) or a saved favourite.
struct StationItem: Identifiable {
    let saved: SavedStation
    let station: Station?
    var id: String { saved.uuid }
}

struct StationGrid: View {
    let items: [StationItem]

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 14)], spacing: 16) {
            ForEach(items) { StationCard(item: $0) }
        }
    }
}

struct StationCard: View {
    @Environment(RadioEngine.self) private var radio
    @Environment(Player.self) private var player
    @Environment(\.pal) private var pal
    let item: StationItem

    var body: some View {
        let s = item.saved
        let fav = radio.isFavourite(s.uuid)
        let on = player.current?.radio?.uuid == s.uuid
        let live = on && player.playing
        let sub = [s.country, s.bitrate.map { "\($0) kbps" } ?? s.codec].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
        VStack(alignment: .leading, spacing: 4) {
            ZStack(alignment: .topTrailing) {
                Button {
                    if on {
                        player.toggle()
                    } else if let st = item.station {
                        Task { await radio.play(st) }
                    } else {
                        Task { await radio.play(uuid: s.uuid, name: s.name) }
                    }
                } label: {
                    ZStack(alignment: .bottomLeading) {
                        MediaCover(imageId: item.station?.image ?? radio.images[s.uuid], seed: s.name, radius: 10)
                        Text(live ? "PLAYING" : "LIVE").font(.caption2.bold()).foregroundStyle(.white)
                            .padding(.horizontal, 6).padding(.vertical, 2)
                            .background(live ? pal.accent : Color.black.opacity(0.55), in: RoundedRectangle(cornerRadius: 5))
                            .padding(8)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Play \(s.name)")
                Button { radio.toggleFavourite(s) } label: {
                    Image(systemName: fav ? "heart.fill" : "heart").font(.subheadline)
                        .foregroundStyle(fav ? Color(red: 1, green: 0.3, blue: 0.43) : .white)
                        .frame(width: 34, height: 34).background(.black.opacity(0.45), in: Circle())
                }
                .buttonStyle(.plain)
                .padding(6)
                .accessibilityLabel(fav ? "Remove from favourites" : "Add to favourites")
            }
            Text(s.name).font(.subheadline.weight(.semibold)).foregroundStyle(on ? pal.accentInk : pal.ink).lineLimit(1)
            Text(sub.isEmpty ? s.tags.prefix(2).joined(separator: ", ") : sub).font(.footnote).foregroundStyle(pal.muted).lineLimit(1)
        }
    }
}

// MARK: - Podcasts

struct PodcastsView: View {
    @Environment(AppModel.self) private var app
    @Environment(PodcastEngine.self) private var podcasts
    @Environment(\.pal) private var pal
    @State private var q = ""
    @State private var hits: [PodcastHit]?
    @State private var busy = false
    @State private var path: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if !podcasts.allowed {
                    Text(podcasts.offText).foregroundStyle(pal.muted)
                } else {
                    content
                }
            }
            .padding()
        }
        .navigationTitle("Podcasts")
        .navigationDestination(item: $path) { PodcastView(feed: $0) }
        .task(id: "\(podcasts.allowed)-\(podcasts.subscriptions.count)-\(app.synced)") {
            // The feeds of the shows you follow, for New episodes and artwork.
            guard podcasts.allowed else { return }
            for s in podcasts.subscriptions.prefix(12) {
                if Task.isCancelled { return }
                await podcasts.loadFeed(s.feed)
            }
        }
    }

    @ViewBuilder private var content: some View {
        let url = looksLikeUrl(q)
        HStack(spacing: 8) {
            TextField("Search podcasts, or paste an RSS feed link", text: $q)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
                .submitLabel(url ? .go : .search)
                .onSubmit { submit() }
                .padding(.horizontal, 14).frame(height: 44)
                .background(pal.ctl, in: RoundedRectangle(cornerRadius: 10))
            FMButton(title: url ? "Follow" : "Search", primary: true, enabled: !q.trimmingCharacters(in: .whitespaces).isEmpty && !busy) { submit() }
        }
        if busy { Text("Searching…").foregroundStyle(pal.muted) }
        if let hits, !busy {
            HStack {
                Text("Results").font(.title2.bold())
                Spacer()
                Button("Clear") { self.hits = nil }.font(.subheadline.bold())
            }
            if hits.isEmpty { Text("No shows found.").foregroundStyle(pal.muted) }
            ForEach(hits) { h in
                let following = podcasts.isFollowing(h.feed)
                HStack(spacing: 12) {
                    Button { path = h.feed } label: {
                        HStack(spacing: 12) {
                            MediaCover(imageId: h.image, seed: h.title, size: 56)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(h.title).font(.subheadline.weight(.semibold)).lineLimit(2)
                                Text(h.author ?? "").font(.footnote).foregroundStyle(pal.muted).lineLimit(1)
                            }
                            Spacer(minLength: 0)
                        }
                    }
                    .buttonStyle(.plain)
                    FMButton(title: following ? "Following" : "Follow", primary: !following) {
                        if following { podcasts.unfollow(h.feed) } else { Task { await podcasts.follow(h.feed, title: h.title, author: h.author) } }
                    }
                }
            }
        }
        let latest = podcasts.latest
        if !latest.isEmpty {
            Text("New episodes").font(.title2.bold())
            ForEach(latest) { x in
                EpisodeRow(feedUrl: x.feedUrl, feed: x.feed, ep: x.ep, showName: true) { path = x.feedUrl }
            }
        }
        Text("Shows you follow").font(.title2.bold())
        if podcasts.subscriptions.isEmpty {
            Text("You don’t follow any shows yet. Search above, or paste a show’s RSS feed link.").foregroundStyle(pal.muted)
        } else {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 14)], spacing: 16) {
                ForEach(podcasts.subscriptions) { s in
                    let f = podcasts.feeds[s.feed]?.feed
                    Button { path = s.feed } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            MediaCover(imageId: f?.image, seed: s.title, radius: 10)
                            Text(s.title).font(.subheadline.weight(.semibold)).lineLimit(1)
                            Text([s.author, f.map { "\($0.episodes.count) episodes" }].compactMap { $0 }.joined(separator: " · "))
                                .font(.footnote).foregroundStyle(pal.muted).lineLimit(1)
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        Text("Podcasts come straight from each show’s public RSS feed, fetched by your server. No account, no tracking.")
            .font(.footnote).foregroundStyle(pal.muted)
    }

    private func submit() {
        let v = q.trimmingCharacters(in: .whitespaces)
        guard !v.isEmpty, !busy else { return }
        busy = true
        Task {
            defer { busy = false }
            if looksLikeUrl(v) {
                if await podcasts.follow(v) {
                    q = ""
                    path = v
                }
            } else {
                hits = (try? await podcasts.search(v)) ?? []
            }
        }
    }
}

struct PodcastView: View {
    @Environment(PodcastEngine.self) private var podcasts
    @Environment(\.pal) private var pal
    let feed: String

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                if !podcasts.allowed {
                    Text(podcasts.offText).foregroundStyle(pal.muted)
                } else if let f = podcasts.feeds[feed]?.feed {
                    loaded(f)
                } else {
                    Text(podcasts.subscriptions.first { $0.feed == feed }?.title ?? "Podcast").font(.largeTitle.bold())
                    if case let .some(.failed(msg, _)) = podcasts.feeds[feed] {
                        Text("Couldn’t read this show’s feed: \(msg)").foregroundStyle(pal.muted)
                        FMButton(title: "Check for new episodes") { Task { await podcasts.loadFeed(feed, force: true) } }
                    } else {
                        Text("Loading episodes…").foregroundStyle(pal.muted)
                    }
                }
            }
            .padding()
        }
        .task(id: "\(feed)-\(podcasts.allowed)") { await podcasts.loadFeed(feed) }
        .refreshable { await podcasts.loadFeed(feed, force: true) }
    }

    @ViewBuilder private func loaded(_ f: Feed) -> some View {
        let following = podcasts.isFollowing(feed)
        let inProgress = f.episodes.first { e in
            guard let p = podcasts.progress(feed, e.guid) else { return false }
            return !p.done && p.pos_s > 0
        }
        let first = inProgress ?? f.episodes.first
        ViewThatFits {
            HStack(alignment: .bottom, spacing: 20) { MediaCover(imageId: f.image, seed: f.title, radius: 12).frame(width: 200, height: 200); info(f) }
            VStack(alignment: .leading, spacing: 14) { MediaCover(imageId: f.image, seed: f.title, radius: 12).frame(width: 180, height: 180); info(f) }
        }
        HStack {
            if let first {
                FMButton(title: inProgress != nil ? "Continue" : "Play latest", primary: true) { podcasts.play(feed, f, first) }
            }
            FMButton(title: following ? "Unfollow" : "Follow") {
                if following { podcasts.unfollow(feed) } else { Task { await podcasts.follow(feed, title: f.title, author: f.author) } }
            }
            Button { Task { await podcasts.loadFeed(feed, force: true) } } label: { Image(systemName: "arrow.clockwise") }
                .accessibilityLabel("Check for new episodes")
        }
        HStack(alignment: .firstTextBaseline) {
            Text("Episodes").font(.title2.bold())
            Text("\(f.episodes.count) episodes").font(.footnote).foregroundStyle(pal.muted)
        }
        LazyVStack(alignment: .leading, spacing: 0) {
            ForEach(f.episodes) { ep in
                EpisodeRow(feedUrl: feed, feed: f, ep: ep, showName: false)
                Divider()
            }
        }
    }

    private func info(_ f: Feed) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("PODCAST").font(.caption.weight(.bold)).foregroundStyle(pal.ink2)
            Text(f.title).font(.largeTitle.bold()).lineLimit(3)
            if let a = f.author { Text(a).font(.title3.bold()).foregroundStyle(pal.accentInk) }
            let d = plainText(f.description)
            if !d.isEmpty { Text(d).font(.footnote).foregroundStyle(pal.muted).lineLimit(4) }
        }
    }
}

struct EpisodeRow: View {
    @Environment(PodcastEngine.self) private var podcasts
    @Environment(Player.self) private var player
    @Environment(\.pal) private var pal
    let feedUrl: String
    let feed: Feed
    let ep: Episode
    let showName: Bool
    var openShow: (() -> Void)? = nil

    var body: some View {
        let p = podcasts.progress(feedUrl, ep.guid)
        let np = player.current?.podcast
        let on = np?.feed == feedUrl && np?.guid == ep.guid
        let len = ep.duration_s ?? 0
        let pos = (p != nil && p?.done == false) ? (p?.pos_s ?? 0) : 0
        let done = p?.done == true
        let state = done ? "Played" : (pos > 0 && len > 0 ? "\(formatTime(Int64(len - pos))) left" : "")
        let date = publishedDate(ep.published).map { $0.formatted(date: .abbreviated, time: .omitted) }
        let meta = [showName ? feed.title : nil, date, len > 0 ? "\(max(1, Int((len / 60).rounded()))) min" : nil].compactMap { $0 }.joined(separator: " · ")
        HStack(alignment: .top, spacing: 12) {
            if showName {
                Button { openShow?() } label: { MediaCover(imageId: feed.image, seed: feed.title, size: 48, radius: 6) }
                    .buttonStyle(.plain).accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 4) {
                Button { play(on) } label: {
                    Text(ep.title).font(.subheadline.weight(.semibold)).foregroundStyle(on ? pal.accentInk : (done ? pal.muted : pal.ink))
                        .multilineTextAlignment(.leading).lineLimit(2)
                }
                .buttonStyle(.plain)
                HStack(spacing: 6) {
                    Text(meta).font(.caption).foregroundStyle(pal.muted).lineLimit(1)
                    if !state.isEmpty { Text(state).font(.caption.bold()).foregroundStyle(done ? pal.muted : pal.accentInk) }
                }
                if !showName, let d = ep.description, !d.isEmpty {
                    Text(plainText(d)).font(.caption).foregroundStyle(pal.muted).lineLimit(2)
                }
                if pos > 0 && len > 0 {
                    ProgressView(value: min(1, pos / len)).tint(pal.accent)
                }
            }
            Spacer(minLength: 0)
            Button { podcasts.mark(feedUrl, ep.guid, done: !done) } label: {
                Image(systemName: done ? "checkmark.circle.fill" : "checkmark.circle").font(.title3)
                    .foregroundStyle(done ? pal.accentInk : pal.muted)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(done ? "Mark as not played" : "Mark as played")
            Button { play(on) } label: {
                Image(systemName: on && player.playing ? "pause.circle.fill" : "play.circle.fill").font(.title2).foregroundStyle(pal.accent)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Play \(ep.title)")
        }
        .padding(.vertical, 8)
    }

    private func play(_ on: Bool) {
        if on { player.toggle() } else { podcasts.play(feedUrl, feed, ep) }
    }
}
