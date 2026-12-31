import SwiftUI

// First start: one screen with one big button. Pressing it always ends in the
// app, with nothing to choose, type or allow. The profile is called "Me" until
// someone names it; its name, photo and PIN are in Settings.

/// The name of a profile nobody has named yet.
let UNNAMED_PROFILE = "Me"

/// What to call the person on Home: nothing until they choose a name.
func greetedName(_ name: String?) -> String {
    guard let name, name != UNNAMED_PROFILE else { return "" }
    return ", \(name)"
}

/// The one button that stands out on its screen.
struct BigButton: View {
    @Environment(\.pal) private var pal
    let title: String
    var light = false
    var enabled = true
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title).font(.title3.bold()).multilineTextAlignment(.center)
                .padding(.horizontal, 24).padding(.vertical, 16)
                .frame(maxWidth: 320, minHeight: 60)
                .background(light ? Color.white : pal.accent, in: Capsule())
                .foregroundStyle(light ? Color(red: 0.03, green: 0.03, blue: 0.05) : .white)
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
    }
}

/// A quiet way out, under the button.
struct QuietLink: View {
    @Environment(\.pal) private var pal
    let title: String
    var light = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title).font(.body.weight(.semibold)).frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(light ? .white : pal.accentInk)
    }
}

struct WelcomeView: View {
    private enum Step { case welcome, have, device, server }
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var step = Step.welcome
    @State private var busy = false
    @State private var failed = false

    var body: some View {
        switch step {
        case .welcome: welcome
        case .have: have
        case .device: LinkFromDeviceView { step = .have }
        case .server:
            ConnectView(server: true) { step = .have }
                // Connected to a server: that's all it needs.
                .onChange(of: app.conn?.url) { _, url in if url != nil { startAsMe() } }
                .onAppear { if app.conn != nil { startAsMe() } }
        }
    }

    private var welcome: some View {
        ZStack {
            Color(red: 0.03, green: 0.03, blue: 0.05).ignoresSafeArea()
            LiquidBackground(palette: heroColors, still: still).ignoresSafeArea()
            GeometryReader { g in
                ScrollView {
                    VStack(spacing: 8) {
                        IntroRing()
                        Text("FluidMusic").font(.system(size: 50, weight: .black)).tracking(-2).lineLimit(1).minimumScaleFactor(0.6)
                        Text("Your music, all in one place.").font(.body).multilineTextAlignment(.center)
                        BigButton(title: busy ? "Opening…" : "Start listening", light: true, enabled: !busy) { start() }
                            .padding(.top, 18)
                        if failed { Text("That didn’t work. Press Start listening to try again.").font(.subheadline.bold()).multilineTextAlignment(.center) }
                        QuietLink(title: "I already use FluidMusic", light: true) { step = .have }.disabled(busy)
                    }
                    .padding(24)
                    .frame(maxWidth: .infinity, minHeight: g.size.height)
                }
                .scrollBounceBehavior(.basedOnSize)
            }
        }
        .foregroundStyle(.white)
    }

    private var have: some View {
        Backdrop {
            Text("Where do you use it now?").font(.title.bold()).multilineTextAlignment(.center)
            choice("On another phone or computer", "Brings your playlists and likes here.", main: true) { step = .device }
            choice("On a home server", "If someone set one up for you.", main: false) { step = .server }
            QuietLink(title: "Back") { step = .welcome }
        }
    }

    private func choice(_ title: String, _ sub: String, main: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.headline)
                Text(sub).font(.subheadline)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(18)
            .foregroundStyle(main ? Color.white : pal.ink)
            .background(main ? pal.accent : pal.ctl, in: RoundedRectangle(cornerRadius: 16))
        }
        .buttonStyle(.plain)
    }

    private func start() {
        busy = true
        failed = false
        Task {
            do {
                if app.conn == nil { try await app.useThisDevice() }
                startAsMe()
            } catch { failed = true }
            busy = false
        }
    }

    /// Opens the app for someone new, without asking anything.
    private func startAsMe() {
        guard app.profiles.isEmpty else { return }
        do {
            try app.createProfile(name: UNNAMED_PROFILE, color: PROFILE_COLORS[0], photo: nil, lockKind: nil, secret: nil)
        } catch { failed = true }
    }
}
