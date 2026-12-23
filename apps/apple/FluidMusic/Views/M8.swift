import SwiftUI

/// Cover for any track, including songs suggested by discovery.
struct TrackCoverView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    let t: Track
    var size: CGFloat? = nil
    var radius: CGFloat = 4

    var body: some View {
        if t.isLibrary {
            CoverView(trackId: t.id, seed: t.album ?? t.displayTitle, size: size, radius: radius)
        } else {
            ZStack {
                pal.ctl
                Text(String(t.displayTitle.prefix(1)).uppercased()).font(.headline).foregroundStyle(pal.ink2)
                if let url = app.api?.coverURL(for: t) {
                    AsyncImage(url: url) { img in img.resizable().scaledToFill() } placeholder: { Color.clear }
                }
            }
            .frame(width: size, height: size)
            .aspectRatio(1, contentMode: .fit)
            .clipShape(RoundedRectangle(cornerRadius: radius))
            .accessibilityHidden(true)
        }
    }
}

/// "Made for you" and "New to you" on Home.
struct DiscoverySections: View {
    @Environment(AppModel.self) private var app
    @Environment(DiscoveryEngine.self) private var discovery
    @Environment(Player.self) private var player
    @Environment(\.pal) private var pal

    var body: some View {
        let mixes = discovery.mixes()
        VStack(alignment: .leading, spacing: 14) {
            if !mixes.isEmpty {
                Text("Made for you").font(.title2.bold())
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 14) {
                        ForEach(mixes) { m in
                            Button { player.play(m.tracks) } label: {
                                VStack(alignment: .leading, spacing: 4) {
                                    ZStack(alignment: .topLeading) {
                                        HStack(spacing: 0) { ForEach(m.tracks.prefix(2), id: \.id) { TrackCoverView(t: $0, radius: 0) } }
                                            .frame(width: 160, height: 80).clipShape(RoundedRectangle(cornerRadius: 10))
                                        if m.newToYou > 0 {
                                            Text("\(m.newToYou) new to you").font(.caption2.bold()).foregroundStyle(.white)
                                                .padding(.horizontal, 6).padding(.vertical, 2).background(.black.opacity(0.55), in: RoundedRectangle(cornerRadius: 6)).padding(6)
                                        }
                                    }
                                    Text(m.name).font(.headline)
                                    Text(m.sub).font(.caption).foregroundStyle(pal.muted).lineLimit(1)
                                }
                                .frame(width: 160)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            if discovery.allowed && !discovery.suggestions.isEmpty {
                let list = discovery.suggestions.map(\.track)
                Text("New to you").font(.title2.bold())
                Text("Free and Creative Commons songs, through your server").font(.footnote).foregroundStyle(pal.muted)
                ForEach(Array(list.prefix(6).enumerated()), id: \.offset) { i, t in
                    Button { player.play(list, start: i) } label: {
                        HStack(spacing: 12) {
                            TrackCoverView(t: t, size: 48)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(t.displayTitle).font(.subheadline.weight(.semibold)).lineLimit(1)
                                Text("\(t.displayArtist) · \(t.external?.source ?? "") · \(t.external?.license ?? "")").font(.caption).foregroundStyle(pal.muted).lineLimit(1)
                                Text(t.external?.because ?? "").font(.caption).foregroundStyle(pal.muted)
                            }
                            Spacer()
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .task(id: "\(discovery.allowed)-\(app.libraryLoaded)") { await discovery.load() }
    }
}

/// Play on: this device (AirPlay, Bluetooth) and other FluidMusic devices.
struct PlayOnSheet: View {
    @Environment(RemoteEngine.self) private var remote
    @Environment(\.pal) private var pal
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section("This device") {
                    HStack {
                        Button {
                            remote.select(nil)
                        } label: {
                            Label(UIDevice.current.userInterfaceIdiom == .pad ? "This iPad" : "This iPhone", systemImage: "iphone")
                        }
                        Spacer()
                        if remote.target == nil { Image(systemName: "checkmark").foregroundStyle(pal.accentInk) }
                        // AirPlay speakers and TVs, Bluetooth.
                        RoutePicker(tint: pal.ink2).frame(width: 34, height: 34).accessibilityLabel("AirPlay and Bluetooth")
                    }
                }
                if !remote.others.isEmpty {
                    Section("FluidMusic on your server") {
                        ForEach(remote.others) { p in
                            Button {
                                remote.select(remote.target?.id == p.id ? nil : p)
                            } label: {
                                HStack {
                                    Image(systemName: p.kind == "tv" ? "tv" : p.kind == "phone" || p.kind == "tablet" ? "iphone" : "desktopcomputer")
                                    VStack(alignment: .leading) {
                                        Text(p.name)
                                        Text(p.state.playing ? "Playing \(p.state.title ?? "")" : "FluidMusic on your server").font(.caption).foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    if remote.target?.id == p.id { Image(systemName: "checkmark").foregroundStyle(pal.accentInk) }
                                }
                            }
                        }
                    }
                }
                if let t = remote.target {
                    Text("Your controls here change what plays on \(t.name). Each device keeps its own volume.").font(.footnote).foregroundStyle(.secondary)
                }
            }
            .navigationTitle("Play on")
            .toolbar { Button("Done") { dismiss() } }
            .task {
                while !Task.isCancelled {
                    await remote.refreshOthers()
                    try? await Task.sleep(nanoseconds: 8_000_000_000)
                }
            }
        }
    }
}

/// The accent-coloured "Playing on" bar while another device plays.
struct PlayingOnBar: View {
    @Environment(RemoteEngine.self) private var remote
    @Environment(\.pal) private var pal
    @State private var open = false

    var body: some View {
        if let t = remote.target {
            Button { open = true } label: {
                HStack {
                    Spacer()
                    Text("Playing on \(t.name)").font(.caption.bold()).foregroundStyle(.white)
                }
                .padding(.horizontal, 16).padding(.vertical, 5).background(pal.accent)
            }
            .buttonStyle(.plain)
            .sheet(isPresented: $open) { PlayOnSheet() }
        }
    }
}

struct PrivacySettings: View {
    @Environment(AppModel.self) private var app
    @Environment(DiscoveryEngine.self) private var discovery
    @State private var showRewind = false

    var body: some View {
        Form {
            Section {
                Toggle("Suggest new music", isOn: Binding(get: { app.settings.discover && !app.inDecoy }, set: { v in
                    if !app.inDecoy { app.updateSettings { $0.discover = v } }
                }))
            } footer: {
                Text(app.inDecoy ? "Off in this mode." : "New to you and the extra songs in your mixes. Your server asks Openverse (free and Creative Commons songs, no account) using only genre and artist names, never what you play or who you are.")
            }
            Section {
                Toggle("Find lyrics online (LRCLIB)", isOn: Binding(get: { app.settings.lyricsOnline && !app.inDecoy }, set: { v in
                    if !app.inDecoy { app.updateSettings { $0.lyricsOnline = v } }
                }))
            } footer: {
                Text(app.inDecoy ? "Off in this mode." : "When a song has no lyrics in its file, your server asks LRCLIB using the song’s title, artist, album and length. Nothing about you is sent.")
            }
            if !app.inDecoy {
                Section {
                    Text("Station searches go to Radio Browser and podcast searches to Apple Podcasts, through your server. Streams and feeds are fetched by your server too, so stations and shows see your server’s address, not this device’s.")
                        .font(.footnote).foregroundStyle(.secondary)
                } header: { Text("Radio and podcasts") }
            }
            if !app.inDecoy {
                Section {
                    NavigationLink("Search history") { SearchHistoryView() }
                } footer: { Text("What you searched for on this device.") }
            }
            if !app.inDecoy {
                let plays = app.viewData.history?.count ?? 0
                Section {
                    if plays > 0 {
                        Button("Play my Rewind") { showRewind = true }
                        Button("Delete history everywhere", role: .destructive) {
                            let now = Int64(Date().timeIntervalSince1970 * 1000)
                            app.update { d in
                                var c = d
                                c.history = []
                                c.history_cleared_at = now
                                return c
                            }
                        }
                    } else {
                        Text("None yet.").foregroundStyle(.secondary)
                    }
                } header: { Text("Listening history") } footer: {
                    Text(plays == 0 ? "Plays that count (30 seconds, or half a song) are kept here for Rewind."
                        : "\(plays) plays kept, encrypted, for Rewind. They sync with your other devices. Nothing is uploaded anywhere else.")
                }
            }
            Section {
                let log = app.viewData.log ?? []
                if log.isEmpty { Text("Nothing yet.").foregroundStyle(.secondary) }
                ForEach(Array(log.prefix(100).enumerated()), id: \.offset) { _, l in
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(Date(timeIntervalSince1970: l.at / 1000).formatted(date: .abbreviated, time: .shortened)) · \(l.to)").font(.caption).foregroundStyle(.secondary)
                        Text(l.what)
                    }
                }
                if !log.isEmpty { Button("Clear", role: .destructive) { discovery.clearLog() } }
                if discovery.allowed { Button("Look for new songs now") { Task { await discovery.load(force: true) } } }
            } header: { Text("What left this device") } footer: {
                Text("Every lookup FluidMusic made for this profile, newest first. There's no analytics and no crash reporting.")
            }
        }
        .navigationTitle("Privacy")
        .fullScreenCover(isPresented: $showRewind) { RewindStories() }
    }
}
