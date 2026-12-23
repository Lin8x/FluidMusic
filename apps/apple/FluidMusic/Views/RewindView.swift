import SwiftUI

private let slides = 6
private let slideSeconds = 6.5
private let rewindGradient = LinearGradient(
    colors: [Color(red: 0.37, green: 0.36, blue: 0.9), Color(red: 0.75, green: 0.35, blue: 0.95), Color(red: 1, green: 0.22, blue: 0.37)],
    startPoint: .topLeading, endPoint: .bottomTrailing
)

private func num(_ x: Int) -> String { x.formatted() }
private func plural(_ x: Int, _ word: String) -> String { "\(num(x)) \(word)\(x == 1 ? "" : "s")" }
private func monthName(_ i: Int, short: Bool = true) -> String {
    let f = DateFormatter()
    return (short ? f.shortMonthSymbols : f.monthSymbols)[i]
}

extension AppModel {
    /// The year's Rewind, or nil with no history (and always in decoy mode).
    func rewind(year: Int? = nil) -> Rewind? {
        if inDecoy { return nil }
        let h = viewData.history ?? []
        guard let y = year ?? rewindYears(h).first else { return nil }
        let genres = Dictionary(visibleTracks.map { ($0.id, $0.genre) }, uniquingKeysWith: { a, _ in a })
        let artists = Dictionary(visibleTracks.map { ($0.id, ($0.artists ?? []).map(\.name)) }, uniquingKeysWith: { a, _ in a })
        return buildRewind(h, year: y, genreOf: { genres[$0] ?? nil }, artistsOf: { artists[$0] ?? [] })
    }
}

/// "Your year in music" on Home.
struct RewindCard: View {
    @Environment(AppModel.self) private var app
    @State private var open = false

    var body: some View {
        if let r = app.rewind(), r.plays > 0 {
            let top = r.topSongs.first
            let times = top.map { $0.plays == 1 ? "once" : plural($0.plays, "time") } ?? ""
            VStack(alignment: .leading, spacing: 6) {
                Text(String(r.year)).font(.system(size: 34, weight: .heavy))
                Text("YOUR YEAR IN MUSIC").font(.caption2.bold()).opacity(0.8)
                Text("Your Rewind is ready").font(.title3.bold())
                Text("\(plural(r.minutes, "minute")), \(plural(r.artists, "artist")) and one song you played \(times): \(top?.title ?? "").")
                    .font(.footnote).opacity(0.9)
                Button { open = true } label: {
                    Text("Play my Rewind").font(.subheadline.bold()).foregroundStyle(.black)
                        .padding(.horizontal, 16).padding(.vertical, 9)
                        .background(.white, in: Capsule())
                }
                .buttonStyle(.plain)
                .padding(.top, 4)
            }
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(18)
            .background(rewindGradient, in: RoundedRectangle(cornerRadius: 20))
            .fullScreenCover(isPresented: $open) { RewindStories() }
        }
    }
}

struct RewindStories: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var year: Int?
    @State private var at = -1
    @State private var paused = false

    var body: some View {
        let years = rewindYears(app.viewData.history ?? [])
        let r = app.rewind(year: year ?? years.first)
        ZStack(alignment: .topTrailing) {
            LinearGradient(colors: [Color(red: 0.1, green: 0.08, blue: 0.27), Color(red: 0.23, green: 0.06, blue: 0.25), Color(red: 0.04, green: 0.04, blue: 0.06)],
                           startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea()
            if let r {
                if at < 0 {
                    cover(r, years)
                } else {
                    stories(r)
                }
            } else {
                VStack(spacing: 8) {
                    Text("Nothing to rewind yet").font(.title2.bold())
                    Text("Play some music and your year shows up here.").opacity(0.8)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            Button { dismiss() } label: {
                Image(systemName: "xmark").font(.headline).padding(12)
            }
            .accessibilityLabel("Close Rewind")
        }
        .foregroundStyle(.white)
        .task(id: "\(at)-\(paused)") {
            guard at >= 0, at < slides - 1, !paused else { return }
            try? await Task.sleep(nanoseconds: UInt64(slideSeconds * 1_000_000_000))
            if !Task.isCancelled { withAnimation { at += 1 } }
        }
    }

    private func cover(_ r: Rewind, _ years: [Int]) -> some View {
        VStack(spacing: 10) {
            Text("FLUIDMUSIC REWIND").font(.caption.bold()).opacity(0.75)
            Text(String(r.year)).font(.system(size: 88, weight: .heavy))
            Text("Your year in music, made on your own device.").multilineTextAlignment(.center).opacity(0.85)
            if years.count > 1 {
                HStack(spacing: 6) {
                    ForEach(years, id: \.self) { y in
                        Button { year = y } label: {
                            Text(String(y)).font(.footnote.weight(.semibold))
                                .foregroundStyle(y == r.year ? .black : .white)
                                .padding(.horizontal, 14).padding(.vertical, 7)
                                .background(.white.opacity(y == r.year ? 0.95 : 0.15), in: Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.top, 8)
            }
            Button { withAnimation { at = 0 } } label: {
                Text("Play my Rewind").font(.headline).foregroundStyle(.black)
                    .padding(.horizontal, 26).padding(.vertical, 13)
                    .background(.white, in: Capsule())
            }
            .buttonStyle(.plain)
            .padding(.top, 16)
            Text("About 30 seconds · tap the sides to skip").font(.caption).opacity(0.6)
        }
        .padding(28)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func stories(_ r: Rewind) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 4) {
                ForEach(0..<slides, id: \.self) { i in
                    Capsule().fill(.white.opacity(i <= at ? 0.95 : 0.3)).frame(height: 3)
                }
            }
            .padding(.trailing, 44)
            HStack {
                Text("Rewind \(String(r.year))").font(.footnote.weight(.semibold))
                Spacer()
                Button(paused ? "Play" : "Pause") { paused.toggle() }.font(.footnote.weight(.semibold))
            }
            .padding(.top, 10)
            ZStack {
                // Tap the left third for the previous story, the rest for the next.
                HStack(spacing: 0) {
                    Color.clear.contentShape(Rectangle()).onTapGesture { withAnimation { at = max(0, at - 1) } }
                        .frame(maxWidth: .infinity)
                    Color.clear.contentShape(Rectangle()).onTapGesture { withAnimation { at = min(slides - 1, at + 1) } }
                        .frame(maxWidth: .infinity).layoutPriority(2)
                }
                slide(r, at)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                    .transition(.opacity)
                    .id(at)
            }
            .padding(.top, 20)
        }
        .padding(16)
    }

    @ViewBuilder
    private func slide(_ r: Rewind, _ i: Int) -> some View {
        switch i {
        case 0:
            VStack(alignment: .leading, spacing: 4) {
                Text("You listened for").font(.title3).opacity(0.8)
                Text(num(r.minutes)).font(.system(size: 72, weight: .heavy))
                Text("minutes, over \(plural(r.plays, "play")) of \(plural(r.songs, "song")).").opacity(0.8)
                let peak = max(1, r.months.max() ?? 1)
                HStack(alignment: .bottom, spacing: 5) {
                    ForEach(0..<12, id: \.self) { m in
                        RoundedRectangle(cornerRadius: 4).fill(.white.opacity(0.85))
                            .frame(height: max(4, 120 * CGFloat(r.months[m]) / CGFloat(peak)))
                    }
                }
                .frame(height: 120, alignment: .bottom)
                .padding(.top, 22)
                HStack {
                    Text(monthName(0))
                    Spacer()
                    if r.peakMonth >= 0 { Text("Your peak: \(monthName(r.peakMonth, short: false))") }
                    Spacer()
                    Text(monthName(11))
                }
                .font(.caption2).opacity(0.8)
            }
            .allowsHitTesting(false)
        case 1:
            VStack(alignment: .leading, spacing: 8) {
                Circle().fill(RadialGradient(colors: [.yellow, .pink, .clear], center: .center, startRadius: 0, endRadius: 70))
                    .frame(width: 140, height: 140)
                Text("Your listening style").font(.title3).opacity(0.8).padding(.top, 16)
                Text(r.style.name).font(.system(size: 38, weight: .heavy))
                Text(r.styleSub).opacity(0.8)
            }
            .allowsHitTesting(false)
        case 2:
            VStack(alignment: .leading, spacing: 12) {
                Text("Top artists").font(.system(size: 28, weight: .heavy))
                ForEach(Array(r.topArtists.enumerated()), id: \.offset) { k, a in
                    HStack(spacing: 12) {
                        Text("\(k + 1)").font(.title2.bold()).frame(width: 26)
                        CoverView(trackId: a.trackId, seed: a.name, size: 56, round: true)
                        VStack(alignment: .leading) {
                            Text(a.name).font(.headline).lineLimit(1)
                            Text("\(plural(a.plays, "play")) · \(a.minutes) min").font(.footnote).opacity(0.8)
                        }
                    }
                }
            }
            .allowsHitTesting(false)
        case 3:
            if let s = r.topSongs.first {
                VStack(spacing: 8) {
                    Text("Your song of the year").font(.title3).opacity(0.8)
                    CoverView(trackId: s.trackId, seed: s.title, size: 220, radius: 18).padding(.vertical, 8)
                    Text(s.title).font(.system(size: 30, weight: .heavy)).multilineTextAlignment(.center).lineLimit(2)
                    Text(s.artist).opacity(0.8)
                    HStack { chip(plural(s.plays, "play")); chip(plural(s.minutes, "minute")) }.padding(.top, 8)
                }
                .frame(maxWidth: .infinity)
                .allowsHitTesting(false)
            }
        case 4:
            VStack(alignment: .leading, spacing: 6) {
                Text("Top songs").font(.system(size: 28, weight: .heavy))
                ForEach(Array(r.topSongs.enumerated()), id: \.offset) { k, s in line(k, s.title, s.artist) }
                if !r.topAlbums.isEmpty {
                    Text("Top albums").font(.title3.bold()).padding(.top, 14)
                    ForEach(Array(r.topAlbums.enumerated()), id: \.offset) { k, a in line(k, a.name, a.artist ?? "") }
                }
                if !r.topGenres.isEmpty {
                    Text("Top genres").font(.title3.bold()).padding(.top, 14)
                    HStack { ForEach(r.topGenres, id: \.name) { chip($0.name) } }
                }
            }
            .allowsHitTesting(false)
        default:
            VStack(spacing: 16) {
                VStack(alignment: .leading, spacing: 14) {
                    HStack {
                        Text("Rewind \(String(r.year))").font(.title3.weight(.heavy))
                        Spacer()
                        Text("FluidMusic").font(.footnote.weight(.semibold)).opacity(0.8)
                    }
                    HStack(alignment: .top) {
                        VStack(alignment: .leading, spacing: 2) {
                            label("TOP ARTISTS")
                            ForEach(Array(r.topArtists.prefix(3).enumerated()), id: \.offset) { k, a in Text("\(k + 1) \(a.name)").font(.subheadline.weight(.semibold)).lineLimit(1) }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        VStack(alignment: .leading, spacing: 2) {
                            label("TOP SONGS")
                            ForEach(Array(r.topSongs.prefix(3).enumerated()), id: \.offset) { k, s in Text("\(k + 1) \(s.title)").font(.subheadline.weight(.semibold)).lineLimit(1) }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    HStack(alignment: .top) {
                        VStack(alignment: .leading) { label("MINUTES"); Text(num(r.minutes)).font(.system(size: 28, weight: .heavy)) }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        VStack(alignment: .leading) { label("STYLE"); Text(r.style.name).font(.subheadline.weight(.semibold)) }
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                .padding(20)
                .background(rewindGradient, in: RoundedRectangle(cornerRadius: 22))
                Button { withAnimation { at = 0 } } label: {
                    Text("Watch again").font(.subheadline.bold())
                        .padding(.horizontal, 20).padding(.vertical, 10)
                        .background(.white.opacity(0.15), in: Capsule())
                }
                .buttonStyle(.plain)
                Text("Made on this device from your history. Nothing is uploaded.").font(.caption).opacity(0.8).multilineTextAlignment(.center)
            }
            .frame(maxWidth: .infinity)
        }
    }

    private func chip(_ s: String) -> some View {
        Text(s).font(.footnote.weight(.semibold)).padding(.horizontal, 12).padding(.vertical, 6).background(.white.opacity(0.15), in: Capsule())
    }

    private func line(_ k: Int, _ title: String, _ sub: String) -> some View {
        HStack(spacing: 6) {
            Text("\(k + 1)").font(.headline).frame(width: 22, alignment: .leading)
            Text(title).font(.headline).lineLimit(1)
            Text(sub).font(.subheadline).opacity(0.7).lineLimit(1)
        }
    }

    private func label(_ s: String) -> some View { Text(s).font(.caption2.bold()).opacity(0.75) }
}
