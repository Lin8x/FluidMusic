import SwiftUI

// The first-run intro: six short animated scenes, story-style. Everything is
// drawn here, with made-up songs and no real artwork. It plays once.

private let sceneSeconds: Double = 6.5
private let sceneCount = 6

private let palettes: [[Color]] = [
    [Color(rgb: 0x5E5CE6), Color(rgb: 0xFF2D55), Color(rgb: 0x0A84FF)],
    [Color(rgb: 0xFF2D55), Color(rgb: 0xFF9F0A), Color(rgb: 0xBF5AF2)],
    [Color(rgb: 0x0A84FF), Color(rgb: 0x64D2FF), Color(rgb: 0x30D158)],
    [Color(rgb: 0x30D158), Color(rgb: 0x5E5CE6), Color(rgb: 0x0A84FF)],
    [Color(rgb: 0xBF5AF2), Color(rgb: 0xFF375F), Color(rgb: 0xFF9F0A)],
    [Color(rgb: 0x5E5CE6), Color(rgb: 0x64D2FF), Color(rgb: 0xFF2D55)],
]

private extension Color {
    init(rgb hex: UInt32) {
        self.init(red: Double((hex >> 16) & 255) / 255, green: Double((hex >> 8) & 255) / 255, blue: Double(hex & 255) / 255)
    }
}

enum IntroState {
    static var seen: Bool {
        get { UserDefaults.standard.bool(forKey: "fm.introSeen") }
        set { UserDefaults.standard.set(newValue, forKey: "fm.introSeen") }
    }
}

/// A steady pseudo-random number in 0..1 for animation timing.
private func rnd(_ i: Int) -> Double {
    let x = sin(Double(i) * 12.9898) * 43758.5453
    return x - floor(x)
}

struct IntroView: View {
    let onDone: () -> Void
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var at = 0
    @State private var started = Date()
    @State private var paused = false
    @State private var pausedAt: Date?

    private func finish() {
        IntroState.seen = true
        onDone()
    }

    private func go(_ i: Int) {
        let n = max(0, min(sceneCount - 1, i))
        guard n != at else { return }
        withAnimation(.spring(response: 0.6, dampingFraction: 0.85)) { at = n }
        started = Date()
    }

    var body: some View {
        ZStack {
            Color(red: 0.03, green: 0.03, blue: 0.05).ignoresSafeArea()
            LiquidBackground(palette: palettes[at], still: still).ignoresSafeArea()
            RadialGradient(colors: [.clear, Color.black.opacity(0.6)], center: .center, startRadius: 120, endRadius: 700).ignoresSafeArea()
            VStack(spacing: 0) {
                TimelineView(.animation(minimumInterval: 1 / 30, paused: still || paused)) { tl in
                    let p = progress(tl.date)
                    HStack(spacing: 12) {
                        HStack(spacing: 5) {
                            ForEach(0..<sceneCount, id: \.self) { i in
                                Capsule().fill(.white.opacity(0.22)).frame(height: 3)
                                    .overlay(alignment: .leading) {
                                        GeometryReader { g in
                                            Capsule().fill(.white).frame(width: g.size.width * (i < at ? 1 : i == at ? p : 0))
                                        }
                                    }
                            }
                        }
                        if at < sceneCount - 1 {
                            Button("Skip") { finish() }
                                .font(.subheadline.weight(.semibold)).foregroundStyle(.white)
                                .padding(.horizontal, 16).padding(.vertical, 8)
                                .background(.white.opacity(0.14), in: Capsule())
                        }
                    }
                    .onChange(of: p >= 1) { _, done in
                        if done && !still && at < sceneCount - 1 { go(at + 1) }
                    }
                }
                .padding(.horizontal, 18).padding(.top, 8)

                ZStack {
                    scene(at).id(at)
                        .transition(.asymmetric(
                            insertion: .opacity.combined(with: .scale(scale: 0.96)).combined(with: .offset(x: 40)),
                            removal: .opacity.combined(with: .offset(x: -30))
                        ))
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .padding(.horizontal, 22)

                HStack(spacing: 18) {
                    navButton("chevron.left", enabled: at > 0) { go(at - 1) }
                    Text("\(at + 1) / \(sceneCount)").font(.footnote.monospacedDigit()).foregroundStyle(.white.opacity(0.7))
                    navButton("chevron.right", enabled: at < sceneCount - 1) { go(at + 1) }
                }
                .padding(.bottom, 10)
            }
        }
        .foregroundStyle(.white)
        .contentShape(Rectangle())
        .gesture(
            DragGesture(minimumDistance: 30).onEnded { v in
                go(at + (v.translation.width < 0 ? 1 : -1))
            }
        )
        .onLongPressGesture(minimumDuration: 0.25, maximumDistance: 20, perform: {}, onPressingChanged: { pressing in
            if pressing {
                pausedAt = Date()
                paused = true
            } else {
                if let p = pausedAt { started = started.addingTimeInterval(Date().timeIntervalSince(p)) }
                pausedAt = nil
                paused = false
            }
        })
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Welcome to FluidMusic")
    }

    private func progress(_ now: Date) -> Double {
        if still || at == sceneCount - 1 { return 1 }
        let t = (pausedAt ?? now).timeIntervalSince(started)
        return min(1, max(0, t / sceneSeconds))
    }

    private func navButton(_ icon: String, enabled: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.headline).frame(width: 44, height: 44)
                .background(.white.opacity(0.14), in: Circle())
        }
        .foregroundStyle(.white)
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.3)
    }

    @ViewBuilder private func scene(_ i: Int) -> some View {
        switch i {
        case 0: HeroScene()
        case 1: NowPlayingScene()
        case 2: EverywhereScene()
        case 3: PrivateScene()
        case 4: BringScene()
        default: ReadyScene(onDone: finish)
        }
    }
}

// MARK: background

private struct LiquidBackground: View {
    let palette: [Color]
    let still: Bool
    @State private var shown: [Color] = palettes[0]

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / 30, paused: still)) { tl in
            let t = tl.date.timeIntervalSinceReferenceDate
            Canvas { ctx, size in
                ctx.addFilter(.blur(radius: 40))
                for i in 0..<6 {
                    let s = 0.6 + Double(i) * 0.13
                    let p = Double(i) * 1.7
                    let x = (0.5 + 0.34 * sin(t * 0.21 * s + p)) * size.width
                    let y = (0.5 + 0.3 * cos(t * 0.17 * s + p * 1.3)) * size.height
                    let r = (0.32 + Double(i % 3) * 0.08 + 0.05 * sin(t * 0.5 + p)) * max(size.width, size.height)
                    let c = shown[i % 3]
                    let rect = CGRect(x: x - r, y: y - r, width: r * 2, height: r * 2)
                    ctx.fill(Path(ellipseIn: rect), with: .radialGradient(
                        Gradient(colors: [c.opacity(0.55), c.opacity(0)]), center: CGPoint(x: x, y: y), startRadius: 0, endRadius: r))
                }
            }
        }
        .onAppear { shown = palette }
        .onChange(of: palette) { _, p in withAnimation(.easeInOut(duration: 1.2)) { shown = p } }
    }
}

// MARK: building blocks

private struct Rise<Content: View>: View {
    let delay: Double
    @ViewBuilder let content: Content
    @State private var shown = false
    var body: some View {
        content
            .opacity(shown ? 1 : 0)
            .offset(y: shown ? 0 : 24)
            .blur(radius: shown ? 0 : 8)
            .onAppear { withAnimation(.spring(response: 0.7, dampingFraction: 0.75).delay(delay)) { shown = true } }
    }
}

private struct IntroChip: View {
    let text: String
    var body: some View {
        Text(text).font(.footnote.weight(.semibold))
            .padding(.horizontal, 14).padding(.vertical, 7)
            .background(.white.opacity(0.12), in: Capsule())
            .overlay(Capsule().stroke(.white.opacity(0.18)))
    }
}

private struct Glass<Content: View>: View {
    @ViewBuilder let content: Content
    var body: some View {
        content
            .background(.white.opacity(0.1), in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(.white.opacity(0.16)))
    }
}

/// Visual and words side by side when wide; stacked (words first) when narrow.
private struct Split<Visual: View>: View {
    let kicker: String
    let title: String
    let sub: String
    @ViewBuilder let visual: Visual

    private var words: some View {
        VStack(alignment: .leading, spacing: 8) {
            Rise(delay: 0) { Text(kicker.uppercased()).font(.caption.weight(.bold)).tracking(2).opacity(0.75) }
            Rise(delay: 0.1) { Text(title).font(.system(size: 34, weight: .heavy)).tracking(-1).fixedSize(horizontal: false, vertical: true) }
            Rise(delay: 0.2) { Text(sub).font(.body).opacity(0.82).fixedSize(horizontal: false, vertical: true) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 48) {
                visual.frame(maxWidth: .infinity)
                words
            }
            .frame(minWidth: 680)
            ScrollView(showsIndicators: false) {
                VStack(spacing: 22) {
                    words
                    visual.frame(maxWidth: .infinity)
                }
                .padding(.vertical, 8)
            }
        }
    }
}

// MARK: scenes

private struct HeroScene: View {
    @Environment(\.accessibilityReduceMotion) private var still
    var body: some View {
        VStack(spacing: 14) {
            TimelineView(.animation(minimumInterval: 1 / 30, paused: still)) { tl in
                let t = tl.date.timeIntervalSinceReferenceDate
                ZStack {
                    Canvas { ctx, size in
                        let c = CGPoint(x: size.width / 2, y: size.height / 2)
                        let r = min(size.width, size.height) / 2
                        let spin = t * 2 * .pi / 40
                        for i in 0..<72 {
                            let k = 0.25 + 0.75 * (sin(t * 4 * (1 + rnd(i) * 0.8) + rnd(i + 99) * 6) + 1) / 2
                            let a = Double(i) * 5 * .pi / 180 + spin
                            let p0 = CGPoint(x: c.x + sin(a) * r * 0.94, y: c.y - cos(a) * r * 0.94)
                            let p1 = CGPoint(x: c.x + sin(a) * r * (0.94 - 0.26 * k), y: c.y - cos(a) * r * (0.94 - 0.26 * k))
                            var path = Path()
                            path.move(to: p0)
                            path.addLine(to: p1)
                            ctx.stroke(path, with: .color(.white.opacity(0.4 + 0.6 * k)), style: StrokeStyle(lineWidth: 3, lineCap: .round))
                        }
                    }
                    Circle()
                        .fill(RadialGradient(colors: [.white, .white.opacity(0.15), .clear], center: UnitPoint(x: 0.35, y: 0.3), startRadius: 0, endRadius: 50))
                        .frame(width: 84, height: 84)
                        .scaleEffect(1 + 0.04 * sin(t * 3.5))
                        .shadow(color: .white.opacity(0.4), radius: 30)
                }
            }
            .frame(width: 200, height: 200)

            HStack(spacing: 0) {
                ForEach(Array("FluidMusic".enumerated()), id: \.offset) { i, ch in
                    Rise(delay: 0.25 + Double(i) * 0.06) {
                        Text(String(ch)).font(.system(size: 56, weight: .black)).tracking(-2)
                    }
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("FluidMusic")
            Rise(delay: 0.9) { Text("Every song you own, alive on every screen.").multilineTextAlignment(.center).opacity(0.85) }
            HStack(spacing: 8) {
                ForEach(Array(["No account", "No ads", "No tracking", "Open source"].enumerated()), id: \.offset) { i, c in
                    Rise(delay: 1.3 + Double(i) * 0.12) { IntroChip(text: c) }
                }
            }
        }
    }
}

private let lyrics = ["The city hums in silver light", "We drift along the midnight tide", "Every echo finds its way back home", "Turn it up, and let it glow"]

private struct NowPlayingScene: View {
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var start = Date()
    var body: some View {
        Split(kicker: "Beautiful playback", title: "Music that moves.",
              sub: "Gapless and crossfade, live lyrics, visualisers, lossless FLAC and volume levelling. Your library, the way it should sound.") {
            TimelineView(.animation(minimumInterval: 1 / 30, paused: still)) { tl in
                let t = tl.date.timeIntervalSince(start)
                let line = Int(t / 1.4) % lyrics.count
                Glass {
                    VStack(spacing: 10) {
                        ZStack {
                            Circle().fill(Color(white: 0.08))
                            ForEach(0..<10, id: \.self) { i in
                                Circle().stroke(Color(white: 0.16), lineWidth: 1).padding(CGFloat(i) * 5)
                            }
                            Circle().fill(AngularGradient(colors: [Color(rgb: 0xFF2D55), Color(rgb: 0xFF9F0A), Color(rgb: 0xBF5AF2), Color(rgb: 0x0A84FF), Color(rgb: 0xFF2D55)], center: .center))
                                .padding(36)
                            Circle().fill(Color.black).frame(width: 10, height: 10)
                        }
                        .frame(width: 170, height: 170)
                        .rotationEffect(.degrees(t * 60))
                        .shadow(color: .black.opacity(0.5), radius: 16, y: 10)
                        Text("Midnight Tide").font(.headline)
                        Text("The Paper Lanterns").font(.subheadline).opacity(0.7)
                        GeometryReader { g in
                            Capsule().fill(.white.opacity(0.2))
                                .overlay(alignment: .leading) { Capsule().fill(.white).frame(width: g.size.width * min(1, t / sceneSeconds)) }
                        }
                        .frame(height: 4)
                        HStack(alignment: .bottom, spacing: 3) {
                            ForEach(0..<28, id: \.self) { i in
                                let k = 0.2 + 0.8 * (sin(t * 5 * (1 + rnd(i + 3)) + rnd(i + 7) * 6) + 1) / 2
                                Capsule().fill(LinearGradient(colors: [.white, .white.opacity(0.25)], startPoint: .top, endPoint: .bottom))
                                    .frame(width: 5, height: 40 * k)
                            }
                        }
                        .frame(height: 40, alignment: .bottom)
                        VStack(spacing: 4) {
                            ForEach(lyrics.indices, id: \.self) { i in
                                Text(lyrics[i]).font(.subheadline.bold())
                                    .opacity(i == line ? 1 : i < line ? 0.5 : 0.3)
                                    .scaleEffect(i == line ? 1.06 : 1)
                                    .animation(.easeOut(duration: 0.4), value: line)
                            }
                        }
                    }
                    .padding(20)
                }
                .frame(maxWidth: 320)
                .offset(y: -5 + 5 * sin(t * 1.0))
            }
        }
    }
}

private struct EverywhereScene: View {
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var drawn: CGFloat = 0
    @State private var start = Date()

    private static func flow(_ k: CGFloat) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: 55 * k, y: 185 * k))
        p.addCurve(to: CGPoint(x: 245 * k, y: 200 * k), control1: CGPoint(x: 120 * k, y: 60 * k), control2: CGPoint(x: 200 * k, y: 60 * k))
        p.addCurve(to: CGPoint(x: 437 * k, y: 82 * k), control1: CGPoint(x: 290 * k, y: 340 * k), control2: CGPoint(x: 400 * k, y: 40 * k))
        return p
    }

    var body: some View {
        Split(kicker: "Everywhere", title: "Start here. Finish anywhere.",
              sub: "Windows, Mac, Linux, Android, Android TV, iPhone and the web. Hand a song from one screen to another with Play on. No server needed: your music can live right on your device.") {
            GeometryReader { g in
                let k = g.size.width / 520
                ZStack(alignment: .topLeading) {
                    Group {
                        RoundedRectangle(cornerRadius: 12 * k).trim(from: 0, to: drawn).stroke(.white, lineWidth: 3)
                            .frame(width: 70 * k, height: 130 * k).offset(x: 20 * k, y: 120 * k)
                        RoundedRectangle(cornerRadius: 8 * k).trim(from: 0, to: max(0, drawn - 0.15) / 0.85).stroke(.white, lineWidth: 3)
                            .frame(width: 170 * k, height: 105 * k).offset(x: 160 * k, y: 150 * k)
                        Capsule().trim(from: 0, to: max(0, drawn - 0.15) / 0.85).stroke(.white, lineWidth: 3)
                            .frame(width: 210 * k, height: 12 * k).offset(x: 140 * k, y: 262 * k)
                        RoundedRectangle(cornerRadius: 6 * k).trim(from: 0, to: max(0, drawn - 0.3) / 0.7).stroke(.white, lineWidth: 3)
                            .frame(width: 135 * k, height: 85 * k).offset(x: 370 * k, y: 40 * k)
                        Rectangle().fill(.white).frame(width: 40 * k, height: 3).offset(x: 405 * k, y: 146 * k).opacity(drawn)
                    }
                    TimelineView(.animation(minimumInterval: 1 / 30, paused: still)) { tl in
                        let t = tl.date.timeIntervalSince(start)
                        let path = Self.flow(k)
                        let f = (t.truncatingRemainder(dividingBy: 3.2)) / 3.2
                        let pos = path.trimmedPath(from: 0, to: max(0.001, f)).currentPoint ?? .zero
                        ZStack(alignment: .topLeading) {
                            path.stroke(LinearGradient(colors: [Color(rgb: 0x64D2FF), Color(rgb: 0x30D158)], startPoint: .leading, endPoint: .trailing),
                                        style: StrokeStyle(lineWidth: 3, dash: [8, 10], dashPhase: -CGFloat(t * 18)))
                            Circle().fill(.white).frame(width: 18, height: 18)
                                .shadow(color: Color(rgb: 0x64D2FF), radius: 10)
                                .position(pos)
                        }
                        .opacity(drawn > 0.8 ? 1 : 0)
                    }
                    Text("Phone").font(.caption.weight(.semibold)).opacity(0.75).position(x: 55 * k, y: 285 * k)
                    Text("Computer").font(.caption.weight(.semibold)).opacity(0.75).position(x: 245 * k, y: 296 * k)
                    Text("TV").font(.caption.weight(.semibold)).opacity(0.75).position(x: 437 * k, y: 22 * k)
                }
            }
            .aspectRatio(520 / 300, contentMode: .fit)
            .onAppear { withAnimation(.easeInOut(duration: 1.6).delay(0.2)) { drawn = 1 } }
        }
    }
}

private let plain = ["Late night drive", "Sunday coffee", "Gym mix 2026", "Songs for rain"]
private let glyphs = Array("ABCDEF0123456789abcdef+/=")

private struct PrivateScene: View {
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var start = Date()
    var body: some View {
        Split(kicker: "Private by design", title: "Yours. Only yours.",
              sub: "Profiles are encrypted on your device, and sync is end-to-end encrypted with X25519 and ML-KEM-768. Your server stores it but can't read it. Lock a profile with a PIN, or keep a decoy.") {
            TimelineView(.animation(minimumInterval: 1 / 16, paused: still)) { tl in
                let t = tl.date.timeIntervalSince(start)
                let locked = still ? plain.count : max(0, min(plain.count, Int((t - 0.9) / 0.65) + 1))
                let shut = locked >= plain.count
                let tick = Int(t * 16)
                VStack(spacing: 10) {
                    ZStack {
                        if shut {
                            ForEach(0..<2, id: \.self) { j in
                                let p = (t * 0.6 + Double(j) * 0.5).truncatingRemainder(dividingBy: 1)
                                Circle().stroke(Color(rgb: 0x30D158), lineWidth: 2)
                                    .scaleEffect(0.6 + p * 1.4).opacity(0.9 * (1 - p))
                            }
                        }
                        Image(systemName: shut ? "lock.fill" : "lock.open.fill").font(.system(size: 44, weight: .semibold))
                            .contentTransition(.symbolEffect(.replace))
                    }
                    .frame(width: 90, height: 90)
                    ForEach(plain.indices, id: \.self) { i in
                        let sealed = i < locked
                        let text = sealed ? String(plain[i].enumerated().map { j, c in c == " " ? " " : glyphs[Int(rnd(i * 31 + j + tick) * Double(glyphs.count)) % glyphs.count] }) : plain[i]
                        HStack(spacing: 12) {
                            Circle().fill(sealed ? Color(rgb: 0x30D158) : .white).frame(width: 10, height: 10)
                                .shadow(color: sealed ? Color(rgb: 0x30D158) : .clear, radius: 6)
                            Text(text).font(.system(.subheadline, design: .monospaced)).lineLimit(1)
                            Spacer(minLength: 0)
                        }
                        .padding(14)
                        .background((sealed ? Color(rgb: 0x30D158).opacity(0.14) : .white.opacity(0.1)), in: RoundedRectangle(cornerRadius: 14))
                        .overlay(RoundedRectangle(cornerRadius: 14).stroke(sealed ? Color(rgb: 0x30D158).opacity(0.45) : .white.opacity(0.16)))
                        .animation(.easeOut(duration: 0.4), value: sealed)
                    }
                }
                .frame(maxWidth: 360)
            }
        }
    }
}

private let imports: [(String, String)] = [
    ("Spotify", "Sunset Boulevard Mix"), ("YouTube Music", "Focus Flow"), ("Apple Music", "Roadtrip ’26"),
    ("Tidal", "Hi-fi Evenings"), ("Deezer", "Throwbacks"),
]

private struct BringScene: View {
    @State private var count = 0
    var body: some View {
        Split(kicker: "Bring everything", title: "Your playlists come with you.",
              sub: "Import playlists and likes from Spotify, YouTube Music, Apple Music, Tidal, Deezer or any playlist file. FluidMusic matches every song to your own music.") {
            VStack(spacing: 10) {
                ForEach(imports.indices, id: \.self) { i in
                    ImportRow(service: imports[i].0, name: imports[i].1, delay: 0.2 + Double(i) * 0.35)
                }
                VStack(spacing: 2) {
                    Text(count.formatted()).font(.system(size: 44, weight: .heavy)).monospacedDigit()
                        .contentTransition(.numericText(value: Double(count)))
                    Text("songs matched to your library").opacity(0.85)
                }
                .padding(.top, 6)
            }
            .frame(maxWidth: 420)
            .task {
                try? await Task.sleep(for: .milliseconds(600))
                for step in 1...40 {
                    let k = Double(step) / 40
                    withAnimation(.snappy) { count = Int(1248 * (1 - pow(1 - k, 3))) }
                    try? await Task.sleep(for: .milliseconds(80))
                }
            }
        }
    }
}

private struct ImportRow: View {
    let service: String
    let name: String
    let delay: Double
    @State private var shown = false
    @State private var ok = false
    var body: some View {
        Glass {
            HStack(spacing: 10) {
                Text(service).font(.caption.weight(.bold))
                    .padding(.horizontal, 10).padding(.vertical, 4)
                    .background(.white.opacity(0.16), in: Capsule())
                Text("→").opacity(0.6)
                Text(name).fontWeight(.semibold).lineLimit(1)
                Spacer(minLength: 0)
                Image(systemName: "checkmark").font(.caption.weight(.black))
                    .frame(width: 24, height: 24)
                    .background(Color(rgb: 0x30D158), in: Circle())
                    .scaleEffect(ok ? 1 : 0)
            }
            .padding(.horizontal, 14).padding(.vertical, 12)
        }
        .opacity(shown ? 1 : 0)
        .offset(x: shown ? 0 : -60)
        .onAppear {
            withAnimation(.spring(response: 0.6, dampingFraction: 0.75).delay(delay)) { shown = true }
            withAnimation(.spring(response: 0.4, dampingFraction: 0.45).delay(delay + 0.55)) { ok = true }
        }
    }
}

private struct ReadyScene: View {
    let onDone: () -> Void
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var glow = false
    var body: some View {
        GeometryReader { g in
            let radius = min(g.size.width, g.size.height) * 0.44
            ZStack {
                TimelineView(.animation(minimumInterval: 1 / 30, paused: still)) { tl in
                    let spin = tl.date.timeIntervalSinceReferenceDate * 2 * .pi / 50
                    ZStack {
                        ForEach(Array(["Lyrics", "Radio", "Podcasts", "Videos", "Offline", "Backups", "Play on", "Visualisers"].enumerated()), id: \.offset) { i, f in
                            let a = spin + Double(i) * .pi / 4
                            IntroChip(text: f).opacity(0.8).offset(x: cos(a) * radius, y: sin(a) * radius)
                        }
                    }
                }
                VStack(spacing: 12) {
                    Rise(delay: 0) { Text("Let’s make it yours.").font(.system(size: 44, weight: .heavy)).multilineTextAlignment(.center) }
                    Rise(delay: 0.15) { Text("Set up a profile in under a minute.").opacity(0.82) }
                    Rise(delay: 0.3) {
                        Button(action: onDone) {
                            Text("Get started").font(.title3.weight(.heavy)).foregroundStyle(Color(red: 0.03, green: 0.03, blue: 0.05))
                                .padding(.horizontal, 40).padding(.vertical, 16)
                                .background(.white, in: Capsule())
                                .shadow(color: .white.opacity(glow ? 0 : 0.6), radius: glow ? 24 : 0)
                                .scaleEffect(glow ? 1.04 : 1)
                        }
                        .padding(.top, 10)
                    }
                }
            }
            .frame(width: g.size.width, height: g.size.height)
        }
        .onAppear { if !still { withAnimation(.easeInOut(duration: 1.1).repeatForever(autoreverses: true)) { glow = true } } }
    }
}
