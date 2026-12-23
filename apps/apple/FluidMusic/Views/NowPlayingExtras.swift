import SwiftUI

// MARK: - Visualiser

/// The Now playing visuals from the mockup: Waves, Bars, Pulse and Orbit,
/// moving to a steady beat (the mockup's animation). Calm motion and the
/// system's Reduce Motion setting turn them off; they pause with the music.
struct VisualiserView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.pal) private var pal
    let style: String
    let playing: Bool
    var bpm: Double = 100

    var body: some View {
        if style != "Off" && !reduceMotion && !app.settings.calm {
            let beat = 60 / max(50, min(200, bpm))
            let accent = pal.accent, ink = pal.accentInk
            TimelineView(.animation(minimumInterval: nil, paused: !playing)) { tl in
                Canvas { ctx, size in
                    let t = tl.date.timeIntervalSinceReferenceDate
                    switch style {
                    case "Bars": Vis.drawBars(ctx, size, t, beat, accent, ink)
                    case "Pulse": Vis.drawPulse(ctx, size, t, beat, accent, ink)
                    case "Orbit": Vis.drawOrbit(ctx, size, t, beat, accent, ink)
                    default: Vis.drawWaves(ctx, size, t, beat, accent, ink)
                    }
                }
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
    }
}

/// Drawing for the visuals (sizes and timings from the web app's CSS).
enum Vis {
    /// CSS-like ease-in-out.
    static func ease(_ x: Double) -> Double { (1 - cos(.pi * max(0, min(1, x)))) / 2 }

    /// Position 0…1 in a repeating animation of `period` seconds started `delay` seconds late.
    static func phase(_ t: Double, _ period: Double, _ delay: Double = 0) -> Double {
        let p = (t - delay) / period
        return p - floor(p)
    }

    /// An `alternate` animation: 0 → 1 → 0, eased.
    static func alternate(_ t: Double, _ period: Double, _ delay: Double) -> Double {
        let p = (t - delay) / period
        let f = p - floor(p)
        return ease(Int(floor(p)) % 2 == 0 ? f : 1 - f)
    }

    /// The beat: 0 at the start and end, 1 in the middle, eased.
    static func pulse(_ t: Double, _ period: Double) -> Double {
        let f = phase(t, period)
        return ease(f < 0.5 ? f * 2 : (1 - f) * 2)
    }

    /// Resting heights, offsets and opacities for the 40 bars (like the mockup).
    static let barShape: [(h: Double, d: Double, o: Double)] = (0..<40).map { i in
        let prod = UInt32(truncatingIfNeeded: UInt64(i + 7) &* 2_654_435_761)
        let h = Int(abs(Int64(Int32(bitPattern: prod))))
        return (h: Double(30 + h % 70), d: -Double(h % 1000) / 1000 * 1.2, o: 0.55 + Double(h % 45) / 100)
    }

    static func drawBars(_ ctx: GraphicsContext, _ size: CGSize, _ t: Double, _ beat: Double, _ accent: Color, _ ink: Color) {
        let n = barShape.count
        let left = size.width * 0.03
        let span = size.width * 0.94
        let gap = 6.0
        let w = max(1, (span - gap * Double(n - 1)) / Double(n))
        let area = size.height * 0.72
        for (i, b) in barShape.enumerated() {
            let scale = 0.22 + 0.78 * alternate(t, beat, b.d)
            let h = area * b.h / 100 * scale
            let rect = CGRect(x: left + Double(i) * (w + gap), y: size.height - h, width: w, height: h)
            var c = ctx
            c.opacity = b.o
            c.fill(Path(roundedRect: rect, cornerRadius: min(6, w / 2)),
                   with: .linearGradient(Gradient(colors: [accent, ink]), startPoint: CGPoint(x: rect.midX, y: rect.maxY),
                                         endPoint: CGPoint(x: rect.midX, y: rect.minY)))
        }
    }

    static func drawWaves(_ ctx: GraphicsContext, _ size: CGSize, _ t: Double, _ beat: Double, _ accent: Color, _ ink: Color) {
        let top = size.height * 0.22
        let band = size.height * 0.56
        let mid = top + band / 2
        let squash = 0.72 + 0.36 * pulse(t, beat)
        let waves: [(period: Double, amp: Double, phase: Double, speed: Double, reverse: Bool, color: Color, width: Double, opacity: Double)] = [
            (600, 60, 0, 1, false, accent, 4, 0.9),
            (600, 40, .pi / 2, 1.6, true, ink, 3, 0.6),
            (300, 25, 0.5, 0.7, false, accent, 2, 0.45),
        ]
        for wv in waves {
            // The path is 2400 units wide over twice the view's width, sliding left by half its width per loop.
            let f = phase(t, beat * 8 * wv.speed)
            let shift = (wv.reverse ? 1 - f : f) * size.width
            var path = Path()
            var first = true
            var x = 0.0
            while x <= 2400 {
                let sx = x / 2400 * size.width * 2 - shift
                let y = wv.amp * sin(2 * .pi * x / wv.period + wv.phase)
                let p = CGPoint(x: sx, y: mid + y / 200 * band * squash)
                if first { path.move(to: p); first = false } else { path.addLine(to: p) }
                x += 20
            }
            var c = ctx
            c.opacity = wv.opacity
            c.stroke(path, with: .color(wv.color), style: StrokeStyle(lineWidth: wv.width, lineCap: .round, lineJoin: .round))
        }
    }

    static func drawPulse(_ ctx: GraphicsContext, _ size: CGSize, _ t: Double, _ beat: Double, _ accent: Color, _ ink: Color) {
        let center = CGPoint(x: size.width / 2, y: size.height / 2)
        let full = size.width * 0.9
        for i in 0..<4 {
            let p = phase(t, beat * 4, -Double(i) * beat)
            let eased = 1 - (1 - p) * (1 - p)
            let d = full * (0.12 + 0.88 * eased)
            var c = ctx
            c.opacity = 0.95 * (1 - eased)
            c.stroke(Path(ellipseIn: CGRect(x: center.x - d / 2, y: center.y - d / 2, width: d, height: d)), with: .color(accent), lineWidth: 3)
        }
        let core = size.width * 0.22 * (1 + 0.14 * pulse(t, beat))
        let rect = CGRect(x: center.x - core / 2, y: center.y - core / 2, width: core, height: core)
        ctx.fill(Path(ellipseIn: rect), with: .radialGradient(
            Gradient(stops: [.init(color: ink, location: 0), .init(color: accent, location: 0.6), .init(color: accent.opacity(0), location: 0.72)]),
            center: center, startRadius: 0, endRadius: core / 2 / 0.72))
    }

    static func drawOrbit(_ ctx: GraphicsContext, _ size: CGSize, _ t: Double, _ beat: Double, _ accent: Color, _ ink: Color) {
        let side = min(size.width * 0.8, size.height * 0.8)
        let center = CGPoint(x: size.width / 2, y: size.height / 2)
        let spin = phase(t, beat * 16) * 2 * .pi
        let grow = 1 + 0.14 * pulse(t, beat)
        // The ring.
        let ring = side * 0.64 * grow
        var c = ctx
        c.opacity = 0.5
        c.stroke(Path(ellipseIn: CGRect(x: center.x - ring / 2, y: center.y - ring / 2, width: ring, height: ring)), with: .color(accent), lineWidth: 2)
        // The dots, glowing.
        var g = ctx
        g.addFilter(.shadow(color: accent, radius: 9))
        for i in 0..<12 {
            let a = Double(i) / 12 * 2 * .pi + spin
            let r = side * 0.38
            let s = Double(6 + (i % 3) * 4) * grow
            let p = CGPoint(x: center.x + r * cos(a), y: center.y + r * sin(a))
            g.fill(Path(ellipseIn: CGRect(x: p.x - s / 2, y: p.y - s / 2, width: s, height: s)), with: .color(ink))
        }
    }
}

// MARK: - Lyrics

/// Synced lyrics highlight and follow the song (tap a line to play from it);
/// plain lyrics just show.
struct LyricsPanel: View {
    @Environment(LyricsEngine.self) private var lyrics
    @Environment(Player.self) private var player
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.pal) private var pal
    let track: Track
    @State private var userScrolled = Date.distantPast

    var body: some View {
        let st = lyrics.state(track)
        VStack(alignment: .leading, spacing: 10) {
            if !track.isLibrary {
                Text("Lyrics are only for songs in your library.").foregroundStyle(pal.muted)
            } else {
                switch st {
                case .some(.error):
                    Text("Couldn’t load lyrics.").foregroundStyle(pal.muted)
                case let .some(.missing(online)):
                    Text(online ? "No lyrics for this song."
                         : "No lyrics saved for this song. Turn on Find lyrics online in Settings › Privacy to look on LRCLIB.")
                        .foregroundStyle(pal.muted)
                case let .some(.ok(_, synced, plain)):
                    if let lines = synced {
                        syncedView(lines)
                    } else {
                        ScrollView {
                            VStack(alignment: .leading, spacing: 4) {
                                ForEach(Array((plain ?? []).enumerated()), id: \.offset) { _, l in
                                    Text(l.isEmpty ? " " : l).font(.title3.weight(.semibold)).foregroundStyle(pal.ink2)
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    Text(LyricsEngine.source(st)).font(.caption).foregroundStyle(pal.muted)
                default:
                    Text("Looking for lyrics…").foregroundStyle(pal.muted)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .task(id: "\(track.id)-\(lyrics.online)") { await lyrics.load(track) }
    }

    private func syncedView(_ lines: [LrcLine]) -> some View {
        let cur = activeLine(lines, player.position)
        return ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 12) {
                    ForEach(Array(lines.enumerated()), id: \.offset) { i, l in
                        Button { player.seek(l.t) } label: {
                            Text(l.text.isEmpty ? "♪" : l.text)
                                .font(.title2.bold())
                                .foregroundStyle(i == cur ? pal.ink : (i < cur ? pal.muted : pal.ink2.opacity(0.7)))
                                .multilineTextAlignment(.leading)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .buttonStyle(.plain)
                        .id(i)
                        .accessibilityLabel(l.text.isEmpty ? "Instrumental" : l.text)
                        .accessibilityHint("Plays from this line")
                        .accessibilityAddTraits(i == cur ? .isSelected : [])
                    }
                }
                .padding(.vertical, 40)
            }
            .simultaneousGesture(DragGesture().onChanged { _ in userScrolled = Date() })
            .onChange(of: cur) { _, c in
                // Follow the song, unless you scrolled in the last few seconds.
                guard c >= 0, Date().timeIntervalSince(userScrolled) > 4 else { return }
                if reduceMotion {
                    proxy.scrollTo(c, anchor: .center)
                } else {
                    withAnimation(.easeInOut(duration: 0.35)) { proxy.scrollTo(c, anchor: .center) }
                }
            }
            .onAppear { if cur >= 0 { proxy.scrollTo(cur, anchor: .center) } }
        }
    }
}

/// The lyrics card under the cover on Now playing: a few lines that follow the
/// song. Tap it, or its button, for the full lyrics. It doesn't scroll by
/// hand, so scrolling the page never gets stuck in it.
struct LyricsCard: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let synced: [LrcLine]?
    let plain: [String]?
    let position: Double
    let color: Color
    let onExpand: () -> Void

    var body: some View {
        let cur = synced.map { activeLine($0, position) } ?? -1
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Lyrics").font(.headline)
                Spacer()
                Button(action: onExpand) {
                    Image(systemName: "arrow.up.left.and.arrow.down.right").font(.footnote.bold())
                        .frame(width: 40, height: 40).background(.black.opacity(0.3), in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Open full lyrics")
            }
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        if let lines = synced {
                            ForEach(Array(lines.enumerated()), id: \.offset) { i, l in
                                Text(l.text.isEmpty ? "♪" : l.text)
                                    .font(.title2.bold())
                                    .opacity(i == cur ? 1 : (i < cur ? 0.75 : 0.55))
                                    .id(i)
                            }
                        } else {
                            ForEach(Array((plain ?? []).enumerated()), id: \.offset) { _, l in
                                Text(l.isEmpty ? " " : l).font(.title3.weight(.semibold)).opacity(0.92)
                            }
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .scrollDisabled(true)
                .onChange(of: cur) { _, c in
                    guard c >= 0 else { return }
                    withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.35)) { proxy.scrollTo(max(0, c - 1), anchor: .top) }
                }
                .onAppear { if cur > 0 { proxy.scrollTo(cur - 1, anchor: .top) } }
            }
        }
        .foregroundStyle(.white)
        .padding(EdgeInsets(top: 12, leading: 20, bottom: 14, trailing: 14))
        .frame(height: 340)
        .background {
            RoundedRectangle(cornerRadius: 16).fill(color)
                .overlay(RoundedRectangle(cornerRadius: 16).fill(.black.opacity(0.5)))
        }
        .contentShape(RoundedRectangle(cornerRadius: 16))
        .onTapGesture(perform: onExpand)
    }
}
