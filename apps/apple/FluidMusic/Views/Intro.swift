import SwiftUI

// The first-run intro: six short animated scenes, story-style. Everything is
// drawn here, with made-up songs and no real artwork. It plays once.

private let sceneSeconds: Double = 6
private let sceneCount = 12

private let palettes: [[Color]] = [
    [Color(rgb: 0x5E5CE6), Color(rgb: 0xFF2D55), Color(rgb: 0x0A84FF)], // hero
    [Color(rgb: 0xFF2D55), Color(rgb: 0xFF9F0A), Color(rgb: 0xBF5AF2)], // now playing
    [Color(rgb: 0xBF5AF2), Color(rgb: 0x5E5CE6), Color(rgb: 0xFF2D55)], // themes
    [Color(rgb: 0xFF9F0A), Color(rgb: 0xFF375F), Color(rgb: 0xFFD60A)], // radio
    [Color(rgb: 0x64D2FF), Color(rgb: 0xBF5AF2), Color(rgb: 0x30D158)], // discover
    [Color(rgb: 0x0A84FF), Color(rgb: 0x64D2FF), Color(rgb: 0x30D158)], // everywhere
    [Color(rgb: 0x30D158), Color(rgb: 0x64D2FF), Color(rgb: 0x0A84FF)], // offline
    [Color(rgb: 0x30D158), Color(rgb: 0x5E5CE6), Color(rgb: 0x0A84FF)], // private
    [Color(rgb: 0x0A84FF), Color(rgb: 0x5E5CE6), Color(rgb: 0x64D2FF)], // backups
    [Color(rgb: 0xBF5AF2), Color(rgb: 0xFF375F), Color(rgb: 0xFF9F0A)], // bring
    [Color(rgb: 0xFF9F0A), Color(rgb: 0x5E5CE6), Color(rgb: 0x30D158)], // server
    [Color(rgb: 0x5E5CE6), Color(rgb: 0x64D2FF), Color(rgb: 0xFF2D55)], // ready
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
        case 2: ThemesScene()
        case 3: RadioScene()
        case 4: DiscoverScene()
        case 5: EverywhereScene()
        case 6: OfflineScene()
        case 7: PrivateScene()
        case 8: BackupsScene()
        case 9: BringScene()
        case 10: ServerScene()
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

private let themeColors: [Color] = [Color(rgb: 0x5E5CE6), Color(rgb: 0xFF2D55), Color(rgb: 0x30D158), Color(rgb: 0xFF9F0A), Color(rgb: 0x0A84FF), Color(rgb: 0xBF5AF2)]
private let visualModes = ["Bars", "Waves", "Orbit"]

private struct ThemesScene: View {
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var start = Date()
    var body: some View {
        Split(kicker: "Make it yours", title: "Your colours. Your vibe.",
              sub: "Themes in any colour, light and dark, calm mode, and visualisers that dance to every song. Each profile keeps its own look.") {
            TimelineView(.animation(minimumInterval: 1 / 30, paused: still)) { tl in
                let t = tl.date.timeIntervalSince(start)
                let k = Int(t / 1.5)
                let acc = themeColors[k % themeColors.count]
                let mode = k % visualModes.count
                Glass {
                    VStack(spacing: 14) {
                        HStack(spacing: 10) {
                            ForEach(themeColors.indices, id: \.self) { i in
                                Circle().fill(themeColors[i]).frame(width: 26, height: 26)
                                    .overlay(Circle().stroke(.white, lineWidth: i == k % themeColors.count ? 2 : 0))
                                    .scaleEffect(i == k % themeColors.count ? 1.3 : 1)
                                    .animation(.spring(response: 0.35, dampingFraction: 0.5), value: k)
                            }
                        }
                        Canvas { ctx, size in
                            let n = 24
                            for i in 0..<n {
                                switch mode {
                                case 0:
                                    let w = size.width / CGFloat(n)
                                    let h = size.height * (0.2 + 0.8 * (sin(t * 5 * (1 + rnd(i + 41)) + rnd(i + 40) * 6) + 1) / 2)
                                    let r = CGRect(x: CGFloat(i) * w + w * 0.2, y: size.height - h, width: w * 0.6, height: h)
                                    ctx.fill(Path(roundedRect: r, cornerRadius: 3), with: .linearGradient(Gradient(colors: [acc, .white.opacity(0.3)]), startPoint: CGPoint(x: 0, y: r.minY), endPoint: CGPoint(x: 0, y: size.height)))
                                case 1:
                                    let x = (CGFloat(i) + 0.5) * size.width / CGFloat(n)
                                    let y = size.height / 2 + sin(t * 5 + Double(i) * 0.5) * size.height * 0.35
                                    ctx.fill(Path(ellipseIn: CGRect(x: x - 5, y: y - 5, width: 10, height: 10)), with: .color(acc))
                                default:
                                    let a = t * 2 + Double(i) * 2 * .pi / Double(n)
                                    let rr = size.height * (0.32 + 0.08 * sin(a * 2))
                                    let x = size.width / 2 + cos(a) * rr
                                    let y = size.height / 2 + sin(a) * rr
                                    ctx.fill(Path(ellipseIn: CGRect(x: x - 5, y: y - 5, width: 10, height: 10)), with: .color(acc))
                                }
                            }
                        }
                        .frame(height: 110)
                        HStack(spacing: 6) {
                            ForEach(visualModes.indices, id: \.self) { i in
                                Text(visualModes[i]).font(.caption.weight(.bold))
                                    .padding(.horizontal, 12).padding(.vertical, 5)
                                    .background(i == mode ? acc : .white.opacity(0.1), in: Capsule())
                            }
                        }
                        VStack(spacing: 8) {
                            ForEach(Array(["Light", "Dark", "Calm mode"].enumerated()), id: \.offset) { i, r in
                                HStack {
                                    Text(r).font(.subheadline.weight(.semibold))
                                    Spacer()
                                    Capsule().fill(i == k % 3 ? acc : .white.opacity(0.2)).frame(width: 38, height: 22)
                                        .overlay(alignment: i == k % 3 ? .trailing : .leading) { Circle().fill(.white).padding(2) }
                                        .animation(.easeInOut(duration: 0.3), value: k)
                                }
                            }
                        }
                    }
                    .padding(20)
                }
                .frame(maxWidth: 340)
            }
        }
    }
}

private let stations = ["Lo-fi Lighthouse", "Jazz After Dark", "Morning Coastline", "Synthwave Avenue", "Classical Hour"]

private struct RadioScene: View {
    @State private var k = 0
    @State private var live = false
    var body: some View {
        Split(kicker: "Radio and podcasts", title: "Thousands of stations. Every podcast.",
              sub: "Tune in to free radio from around the world, follow podcasts, pick up episodes where you left off, and play them faster. All through your own server.") {
            VStack(alignment: .leading, spacing: 14) {
                GeometryReader { g in
                    ZStack(alignment: .topLeading) {
                        HStack(alignment: .top, spacing: 0) {
                            ForEach(0..<41, id: \.self) { i in
                                Rectangle().fill(.white.opacity(i % 5 == 0 ? 1 : 0.4)).frame(width: 2, height: i % 5 == 0 ? 26 : 14)
                                if i < 40 { Spacer(minLength: 0) }
                            }
                        }
                        .padding(14)
                        Capsule().fill(Color(rgb: 0xFF375F)).frame(width: 3)
                            .shadow(color: Color(rgb: 0xFF375F), radius: 7)
                            .padding(.vertical, 6)
                            .offset(x: g.size.width * (0.1 + Double((k * 37) % 80) / 100))
                            .animation(.spring(response: 0.9, dampingFraction: 0.6), value: k)
                    }
                }
                .frame(height: 70)
                .background(.black.opacity(0.3), in: RoundedRectangle(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).stroke(.white.opacity(0.16)))
                HStack(spacing: 10) {
                    Text("LIVE").font(.caption2.weight(.heavy)).tracking(1)
                        .padding(.horizontal, 8).padding(.vertical, 3)
                        .background(Color(rgb: 0xFF375F), in: RoundedRectangle(cornerRadius: 6))
                        .scaleEffect(live ? 1.1 : 1)
                    Text(stations[k % stations.count]).font(.title3.bold()).id(k)
                        .transition(.opacity.combined(with: .offset(x: 20)))
                }
                HStack(spacing: 10) {
                    ForEach(Array(["Tiny Science", "The Night Kitchen", "Long Walks", "Signal & Noise"].enumerated()), id: \.offset) { i, p in
                        let h = Double((i * 70 + 200) % 360) / 360
                        Rise(delay: 0.3 + Double(i) * 0.15) {
                            RoundedRectangle(cornerRadius: 14)
                                .fill(LinearGradient(colors: [Color(hue: h, saturation: 0.7, brightness: 0.95), Color(hue: (h + 0.14).truncatingRemainder(dividingBy: 1), saturation: 0.8, brightness: 0.45)], startPoint: .topLeading, endPoint: .bottomTrailing))
                                .aspectRatio(1, contentMode: .fit)
                                .overlay(alignment: .bottomLeading) { Text(p).font(.system(size: 11, weight: .bold)).padding(8) }
                        }
                    }
                }
            }
            .frame(maxWidth: 420)
            .task {
                withAnimation(.easeInOut(duration: 0.7).repeatForever(autoreverses: true)) { live = true }
                while !Task.isCancelled {
                    try? await Task.sleep(for: .milliseconds(1200))
                    withAnimation(.easeOut(duration: 0.4)) { k += 1 }
                }
            }
        }
    }
}

private let finds = ["Field Recordings, 1962", "Late Night Organ Jams", "Coastal Folk Sessions", "Lost Tapes Vol. 3", "Midnight Piano Études"]

private struct DiscoverScene: View {
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var fanned = false
    var body: some View {
        Split(kicker: "Discover", title: "Find your next favourite.",
              sub: "Suggestions woven into your queue from free, legal music on the Internet Archive, tuned to what you love. Turn it up, down, or off.") {
            ZStack(alignment: .top) {
                TimelineView(.animation(minimumInterval: 1 / 20, paused: still)) { tl in
                    let t = tl.date.timeIntervalSinceReferenceDate
                    Canvas { ctx, size in
                        for i in 0..<14 {
                            let k = (sin(t * 3 + rnd(i + 5) * 6) + 1) / 2
                            let p = CGPoint(x: rnd(i + 70) * size.width, y: rnd(i + 90) * size.height)
                            let r = 3 * k
                            ctx.fill(Path(ellipseIn: CGRect(x: p.x - r, y: p.y - r, width: r * 2, height: r * 2)), with: .color(.white.opacity(k)))
                        }
                    }
                }
                ForEach(finds.indices, id: \.self) { i in
                    let h = Double((i * 57 + 180) % 360) / 360
                    Glass {
                        VStack(alignment: .leading, spacing: 8) {
                            RoundedRectangle(cornerRadius: 10)
                                .fill(LinearGradient(colors: [Color(hue: h, saturation: 0.7, brightness: 0.95), Color(hue: (h + 0.22).truncatingRemainder(dividingBy: 1), saturation: 0.8, brightness: 0.5)], startPoint: .topLeading, endPoint: .bottomTrailing))
                                .aspectRatio(1, contentMode: .fit)
                            Text(finds[i]).font(.footnote.bold()).lineLimit(2)
                        }
                        .padding(10)
                    }
                    .frame(width: 140)
                    .rotationEffect(.degrees(fanned ? Double(i - 2) * 9 : 0))
                    .offset(x: fanned ? CGFloat(i - 2) * 46 : 0, y: fanned ? 24 : 84)
                    .opacity(fanned ? 1 : 0)
                    .animation(.spring(response: 0.8, dampingFraction: 0.65).delay(0.2 + Double(i) * 0.12), value: fanned)
                }
            }
            .frame(maxWidth: 420)
            .frame(height: 260)
            .onAppear { fanned = true }
        }
    }
}

private struct OfflineScene: View {
    @State private var fly = false
    var body: some View {
        Split(kicker: "Offline", title: "No signal? No problem.",
              sub: "Download albums and playlists in full quality and they play anywhere: on a plane, underground, or off the grid. Your library opens offline too.") {
            VStack(spacing: 10) {
                HStack(spacing: 8) {
                    Image(systemName: "airplane").rotationEffect(.degrees(fly ? -8 : 0)).offset(x: fly ? 4 : 0, y: fly ? -4 : 0)
                    Text("Offline").fontWeight(.heavy)
                }
                .padding(.horizontal, 16).padding(.vertical, 8)
                .background(.white.opacity(0.14), in: Capsule())
                ForEach(Array(["Midnight Tide", "Paper Planes", "Northern Lights", "Golden Hour"].enumerated()), id: \.offset) { i, t in
                    Rise(delay: 0.15 + Double(i) * 0.12) { DownloadRow(title: t, delay: 0.5 + Double(i) * 0.45) }
                }
            }
            .frame(maxWidth: 380)
            .onAppear { withAnimation(.easeInOut(duration: 1.5).repeatForever(autoreverses: true)) { fly = true } }
        }
    }
}

private struct DownloadRow: View {
    let title: String
    let delay: Double
    @State private var p: CGFloat = 0
    @State private var done = false
    var body: some View {
        Glass {
            HStack(spacing: 12) {
                ZStack {
                    Circle().stroke(.white.opacity(0.2), lineWidth: 4)
                    Circle().trim(from: 0, to: p).stroke(Color(rgb: 0x30D158), style: StrokeStyle(lineWidth: 4, lineCap: .round)).rotationEffect(.degrees(-90))
                }
                .frame(width: 28, height: 28)
                Text(title).fontWeight(.semibold)
                Spacer(minLength: 0)
                Text("Downloaded").font(.caption.weight(.bold)).foregroundStyle(Color(rgb: 0x30D158)).opacity(done ? 1 : 0)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
        }
        .onAppear {
            withAnimation(.easeInOut(duration: 1.1).delay(delay)) { p = 1 }
            withAnimation(.easeOut(duration: 0.3).delay(delay + 1.1)) { done = true }
        }
    }
}

private struct BackupsScene: View {
    @State private var grown = false
    var body: some View {
        Split(kicker: "Backups", title: "Never lose a playlist.",
              sub: "Automatic, encrypted backups on a schedule, kept daily, weekly and monthly. Save them to a folder, S3, WebDAV, SFTP or a file, and restore in one tap.") {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .top, spacing: 14) {
                    Capsule().fill(LinearGradient(colors: [Color(rgb: 0x64D2FF), .white.opacity(0.1)], startPoint: .top, endPoint: .bottom))
                        .frame(width: 2)
                        .scaleEffect(x: 1, y: grown ? 1 : 0, anchor: .top)
                        .padding(.vertical, 10)
                    VStack(spacing: 12) {
                        ForEach(Array(["Today, 03:00", "Yesterday", "Last week", "Last month"].enumerated()), id: \.offset) { i, d in
                            Rise(delay: 0.2 + Double(i) * 0.2) {
                                Glass {
                                    HStack {
                                        Text(d).fontWeight(.bold)
                                        Spacer()
                                        Text("Encrypted").font(.caption2.weight(.heavy)).foregroundStyle(Color(rgb: 0x7FF0A0))
                                            .padding(.horizontal, 8).padding(.vertical, 3)
                                            .background(Color(rgb: 0x30D158).opacity(0.2), in: Capsule())
                                    }
                                    .padding(.horizontal, 14).padding(.vertical, 12)
                                }
                            }
                        }
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 8) {
                    ForEach(Array(["Folder", "S3", "WebDAV", "SFTP", "File"].enumerated()), id: \.offset) { i, t in
                        Rise(delay: 1.1 + Double(i) * 0.1) { IntroChip(text: t) }
                    }
                }
            }
            .frame(maxWidth: 380)
            .onAppear { withAnimation(.easeOut(duration: 1)) { grown = true } }
        }
    }
}

private struct ServerScene: View {
    @State private var n = 0
    var body: some View {
        Split(kicker: "Your own server, if you want one", title: "Share it with everyone at home.",
              sub: "Run the FluidMusic server on a NAS, a Raspberry Pi or any computer. Separate people and profiles, tag editing, artwork, live updates and backups. Optional, never required.") {
            VStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 6) { ForEach(0..<3, id: \.self) { _ in Circle().fill(.white.opacity(0.3)).frame(width: 10, height: 10) } }
                        .padding(.bottom, 4)
                    TypedLine(text: "$ docker compose up -d", delay: 0.2, color: .white)
                    TypedLine(text: "✓ fluidmusic is running", delay: 0.9, color: Color(rgb: 0x7FF0A0))
                    TypedLine(text: "✓ 12,480 songs · 3 people · 5 devices", delay: 1.4, color: .white)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
                .background(.black.opacity(0.45), in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(.white.opacity(0.14)))
                HStack(spacing: 10) {
                    ForEach(Array([("Listening now", "\(2 + n % 3)"), ("Auto-updates", "On"), ("Your data", "Yours")].enumerated()), id: \.offset) { i, kv in
                        Rise(delay: 1.8 + Double(i) * 0.15) {
                            Glass {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(kv.0).font(.caption2).opacity(0.7)
                                    Text(kv.1).font(.headline).contentTransition(.numericText())
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(12)
                            }
                        }
                    }
                }
            }
            .frame(maxWidth: 440)
            .task {
                while !Task.isCancelled {
                    try? await Task.sleep(for: .milliseconds(900))
                    withAnimation { n += 1 }
                }
            }
        }
    }
}

/// A terminal line that types itself out.
private struct TypedLine: View {
    let text: String
    let delay: Double
    let color: Color
    @State private var shown = 0
    var body: some View {
        Text(String(text.prefix(shown))).font(.system(.footnote, design: .monospaced)).foregroundStyle(color).lineLimit(1)
            .task {
                try? await Task.sleep(for: .milliseconds(Int(delay * 1000)))
                while shown < text.count && !Task.isCancelled {
                    shown += 1
                    try? await Task.sleep(for: .milliseconds(22))
                }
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
