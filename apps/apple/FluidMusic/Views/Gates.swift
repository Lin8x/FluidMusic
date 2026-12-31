import PhotosUI
import SwiftUI
import FluidVault

struct Backdrop<Content: View>: View {
    @Environment(\.pal) private var pal
    @ViewBuilder let content: Content

    var body: some View {
        ZStack {
            pal.bg.ignoresSafeArea()
            RadialGradient(colors: [pal.accent.opacity(0.3), .clear], center: .topLeading, startRadius: 0, endRadius: 700).ignoresSafeArea()
            ScrollView {
                VStack(spacing: 14) { content }
                    .frame(maxWidth: 460)
                    .padding(24)
                    .frame(maxWidth: .infinity)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
        .foregroundStyle(pal.ink)
    }
}

struct Swatches: View {
    @Environment(\.pal) private var pal
    @Binding var color: String

    var body: some View {
        HStack(spacing: 10) {
            ForEach(PROFILE_COLORS, id: \.self) { c in
                Button { color = c } label: {
                    Circle().fill(Color(hex: c)).frame(width: 32, height: 32)
                        .overlay(Circle().stroke(c == color ? pal.ink : .clear, lineWidth: 3))
                }
                .buttonStyle(.plain)
                .accessibilityLabel(c)
                .accessibilityAddTraits(c == color ? .isSelected : [])
            }
        }
    }
}

/// Picks a photo, then opens the crop editor; the result is a 256 px square JPEG data URL.
struct PhotoButton: View {
    @Environment(AppModel.self) private var app
    @Binding var photo: String?
    @State private var item: PhotosPickerItem?
    @State private var editing: EditablePhoto?

    var body: some View {
        HStack {
            PhotosPicker(selection: $item, matching: .images) {
                Label(photo == nil ? "Add a photo" : "Change photo", systemImage: "camera")
                    .font(.subheadline.bold())
            }
            if photo != nil { FMButton(title: "Remove photo") { photo = nil } }
        }
        .onChange(of: item) { _, it in
            guard let it else { return }
            item = nil
            Task {
                guard let data = try? await it.loadTransferable(type: Data.self), let img = UIImage(data: data) else {
                    app.showToast("That image could not be opened")
                    return
                }
                editing = EditablePhoto(image: img.uprightForCrop())
            }
        }
        .fullScreenCover(item: $editing) { e in
            PhotoCropView(image: e.image, onDone: { photo = $0; editing = nil }, onCancel: { editing = nil })
        }
    }
}

struct EditablePhoto: Identifiable {
    let id = UUID()
    let image: UIImage
}

extension UIImage {
    /// Upright (EXIF rotation applied) and at most 2048 px on the long side, so dragging stays smooth.
    func uprightForCrop() -> UIImage {
        let k = min(1, 2048 / max(size.width, size.height))
        let target = CGSize(width: (size.width * k).rounded(), height: (size.height * k).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: target, format: format).image { _ in draw(in: CGRect(origin: .zero, size: target)) }
    }
}

struct SetupView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    let onCancel: () -> Void
    @State private var step = "name"
    @State private var name = ""
    @State private var color = PROFILE_COLORS[0]
    @State private var photo: String?
    @State private var kind = "pin"
    @State private var secret = ""
    @State private var err = ""

    private var device: String { UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone" }

    var body: some View {
        if step == "link" {
            LinkFromDeviceView { step = "name" }
        } else {
            Backdrop {
                AvatarView(name: name.isEmpty ? "?" : name, color: color, photo: photo, size: 84)
                Text("Add a profile").font(.largeTitle.bold()).multilineTextAlignment(.center)
                if step == "name" {
                    Text("What should we call you? Each person who uses this \(device) gets their own profile, with their own likes, settings and PIN.")
                        .multilineTextAlignment(.center).foregroundStyle(pal.muted)
                    TextField("Your name", text: $name)
                        .multilineTextAlignment(.center).font(.title3)
                        .padding(.horizontal, 16).frame(height: 52)
                        .background(pal.ctl, in: RoundedRectangle(cornerRadius: 12))
                        .onChange(of: name) { _, v in if v.count > 40 { name = String(v.prefix(40)) } }
                    Swatches(color: $color)
                    PhotoButton(photo: $photo)
                    if !err.isEmpty { Text(err).foregroundStyle(.red) }
                    HStack {
                        FMButton(title: "Cancel", action: onCancel)
                        FMButton(title: "Continue", primary: true) {
                            let n = name.trimmingCharacters(in: .whitespaces)
                            if n.isEmpty { err = "Type a name first" } else if app.profiles.contains(where: { $0.name.lowercased() == n.lowercased() }) {
                                err = "Someone on this device already uses that name"
                            } else {
                                err = ""
                                step = "pin"
                            }
                        }
                    }
                    Text("Your name stays on this device and your own servers. FluidMusic has no accounts with us.")
                        .font(.caption).foregroundStyle(pal.muted).multilineTextAlignment(.center)
                    Button("Already use FluidMusic on another device? Get your profile from it") { step = "link" }
                        .font(.footnote.weight(.semibold)).foregroundStyle(pal.accentInk)
                } else {
                    Text("Add a PIN or password?").font(.headline)
                    Text("A PIN or password keeps this profile private. A PIN uses numbers only. A password can use letters, numbers and symbols. You can change it later in Settings.")
                        .multilineTextAlignment(.center).foregroundStyle(pal.muted)
                    KindSeg(kind: $kind).onChange(of: kind) { _, _ in secret = ""; err = "" }
                    SecretField(kind: kind, value: $secret)
                    if !err.isEmpty { Text(err).foregroundStyle(.red) }
                    HStack {
                        FMButton(title: "Back") { step = "name" }
                        FMButton(title: secret.isEmpty ? "Skip for now" : "Continue", primary: true) { finish() }
                    }
                }
            }
        }
    }

    private func finish() {
        if !secret.isEmpty, let code = try? validateSecret(lockKind: kind, secret: secret), !code.isEmpty {
            err = ruleText(code)
            return
        }
        do {
            try app.createProfile(name: name.trimmingCharacters(in: .whitespaces), color: color, photo: photo,
                                  lockKind: secret.isEmpty ? nil : kind, secret: secret.isEmpty ? nil : secret)
        } catch {
            err = "Something went wrong"
        }
    }
}

struct PickerView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    let onAdd: () -> Void

    var body: some View {
        Backdrop {
            Text("Who's listening?").font(.largeTitle.bold())
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 110))], spacing: 20) {
                ForEach(app.profiles) { p in
                    Button { app.choose(p.id) } label: {
                        VStack(spacing: 6) {
                            AvatarView(name: p.name, color: p.color, photo: p.photo, size: 92)
                            Text(p.name).font(.subheadline.bold())
                            Text(p.lock == "pin" ? "PIN" : p.lock == "password" ? "Password" : " ").font(.caption).foregroundStyle(pal.muted)
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(p.name)
                }
                Button(action: onAdd) {
                    VStack(spacing: 6) {
                        Circle().fill(pal.ctl).frame(width: 92, height: 92).overlay(Image(systemName: "plus").font(.title))
                        Text("Add a profile").font(.subheadline.bold())
                        Text(" ").font(.caption)
                    }
                }
                .buttonStyle(.plain)
            }
            Text("Each profile has its own lock, decoy mode, likes and settings on this device. Add everyone who listens here. Profiles stay on this device and your own servers.")
                .font(.caption).foregroundStyle(pal.muted).multilineTextAlignment(.center)
        }
    }
}

struct LockView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    let id: String
    @State private var secret = ""
    @State private var msg: String?
    @State private var busy = false
    @State private var now = Date()
    private let timer = Timer.publish(every: 1, on: .main, in: .common).autoconnect()

    var body: some View {
        if let p = app.profiles.first(where: { $0.id == id }), let kind = p.lock {
            let kw = kind == "pin" ? "PIN" : "password"
            let wait = max(0, (p.locked_until ?? 0) - Int64(now.timeIntervalSince1970))
            Backdrop {
                AvatarView(name: p.name, color: p.color, photo: p.photo, size: 88)
                Text(p.name).font(.title2.bold())
                Text(busy ? "Unlocking…" : wait > 0 ? "Too many tries. Try again in \(waitText(wait))." : msg ?? "Enter your \(kw)")
                    .foregroundStyle(pal.ink2).multilineTextAlignment(.center)
                SecretField(kind: kind, value: $secret) { submit(kw: kw, wait: wait) }
                Text(kind == "pin" ? "Type your PIN, then press Unlock" : "Type your password, then press Enter").font(.caption).foregroundStyle(pal.muted)
                HStack {
                    FMButton(title: "Switch profile") { app.unlocking = nil }
                    FMButton(title: "Unlock", primary: true, enabled: !secret.isEmpty && wait == 0 && !busy) { submit(kw: kw, wait: wait) }
                }
                // Offered, never started by itself: it only opens normal mode.
                if Biometrics.isOn(p.id) && Biometrics.available {
                    let name = Biometrics.name
                    Button { biometric(p, name: name) } label: {
                        Label("Unlock with \(name)", systemImage: Biometrics.kind == .touchID ? "touchid" : (Biometrics.kind == .opticID ? "opticid" : "faceid"))
                            .font(.subheadline.bold())
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(pal.accentInk)
                    .disabled(wait > 0 || busy)
                }
            }
            .onReceive(timer) { now = $0 }
        }
    }

    private func biometric(_ p: ProfileRecord, name: String) {
        guard !busy else { return }
        busy = true
        let id = p.id
        let reason = "Unlock \(p.name)"
        Task {
            let r = await Task.detached(priority: .userInitiated) { Biometrics.read(id, reason: reason) }.value
            switch r {
            case let .secret(s):
                let e = await app.unlockWithBiometrics(id, secret: s)
                busy = false
                if e != nil { msg = "\(name) didn’t work this time. Type your PIN or password, then turn \(name) on again in Settings › Lock." }
            case .gone:
                busy = false
                Biometrics.remove(id)
                msg = "\(name) changed on this device. Type your PIN or password, then turn \(name) on again in Settings › Lock."
            case .cancelled:
                busy = false
            }
        }
    }

    private func submit(kw: String, wait: Int64) {
        guard !secret.isEmpty, wait == 0, !busy else { return }
        let typed = secret
        busy = true
        Task {
            let e = await app.unlock(id, secret: typed)
            secret = ""
            busy = false
            if case let .Wrong(waitSecs) = e, waitSecs == 0 { msg = "Wrong \(kw). Try again." } else { msg = nil }
        }
    }
}

func waitText(_ secs: Int64) -> String {
    if secs >= 60 {
        let m = (secs + 59) / 60
        return "\(m) minute\(m == 1 ? "" : "s")"
    }
    return "\(secs) second\(secs == 1 ? "" : "s")"
}

/// Shown when nothing is connected: play this device's music, or (behind a
/// link, or straight away with `server`) connect to a server.
struct ConnectView: View {
    var server = false
    var onBack: (() -> Void)?
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    @State private var url = ""
    @State private var token = ""
    @State private var err = ""
    @State private var busy = false
    @State private var lan = LanBrowser()
    @State private var toServer = false
    @State private var typed = false

    var body: some View {
        if !server && !toServer {
            here
        } else if !typed {
            LinkThisDevice(onBack: { if let onBack { onBack() } else { toServer = false } }, onToken: { typed = true })
        } else {
            tokenForm
        }
    }

    private var here: some View {
        Backdrop {
            Text("Welcome to FluidMusic").font(.largeTitle.bold()).multilineTextAlignment(.center)
            BigButton(title: busy ? "Opening…" : "Start listening", enabled: !busy) {
                busy = true
                Task {
                    do { try await app.useThisDevice() } catch { err = "That didn’t work. Press Start listening to try again." }
                    busy = false
                }
            }
            if !err.isEmpty { Text(err).foregroundStyle(.red) }
            QuietLink(title: "Connect to a server") { err = ""; toServer = true }
        }
    }

    private var tokenForm: some View {
        Backdrop {
            Text("Connect to a server").font(.title.bold()).multilineTextAlignment(.center)
            Text("Type the address and token you got from the person who set it up.")
                .multilineTextAlignment(.center).foregroundStyle(pal.muted)
            LanList(lan: lan, url: $url)
            TextField("fluid.home.lan:8920", text: $url)
                .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                .padding(.horizontal, 16).frame(height: 48).background(pal.ctl, in: RoundedRectangle(cornerRadius: 12))
            SecureField("Token (fm_…)", text: $token)
                .textInputAutocapitalization(.never).autocorrectionDisabled()
                .padding(.horizontal, 16).frame(height: 48).background(pal.ctl, in: RoundedRectangle(cornerRadius: 12))
            Text("On a new server, the first token is in the file admin-token in the server's data folder. Make a separate token for each device in Settings › Server.")
                .font(.caption).foregroundStyle(pal.muted)
            if !err.isEmpty { Text(err).foregroundStyle(.red) }
            FMButton(title: busy ? "Connecting…" : "Connect", primary: true, enabled: !busy) { connect() }
            QuietLink(title: "Back") { err = ""; typed = false }
        }
        .onAppear { lan.start() }
        .onDisappear { lan.stop() }
    }

    private func connect() {
        let u = normaliseUrl(url)
        let t = token.trimmingCharacters(in: .whitespaces)
        if u.isEmpty { err = "Enter your server's address, for example fluid.home.lan:8920."; return }
        if !validToken(t) { err = "That doesn't look like a FluidMusic token. It starts with fm_."; return }
        busy = true
        Task {
            defer { busy = false }
            do {
                let api = Api(conn: ServerConn(url: u, token: t))
                let h = try await api.health()
                _ = try await api.me()
                app.connect(ServerConn(url: u, token: t, name: h.name))
            } catch let e as ApiError {
                err = e.status == 401
                    ? "The server didn't accept that token. Copy it again, or ask the server's owner for a new one."
                    : "Can't reach a FluidMusic server at that address. Check the address and that the server is running."
            } catch {
                err = "Can't reach the server."
            }
        }
    }
}

struct LinkFromDeviceView: View {
    @Environment(AppModel.self) private var app
    @Environment(SyncEngine.self) private var sync
    @Environment(\.pal) private var pal
    let onCancel: () -> Void
    @State private var code: String?
    @State private var check: String?
    @State private var err = ""
    /// Uses a server; otherwise it first looks for the other device itself.
    @State private var manual: Bool?
    /// This device had no library or server yet.
    @State private var blank = false
    @State private var words = false

    var body: some View {
        if !(manual ?? (app.syncServer != nil || app.conn.map { $0.local != true } ?? false)) {
            Backdrop {
                Text("Get your profile from another device").font(.title.bold()).multilineTextAlignment(.center)
                if app.conn != nil { NearbySync(fresh: true) }
                FMButton(title: "My profile is on a server") { useServer() }
                FMButton(title: "Cancel") {
                    if blank { app.disconnect() }
                    onCancel()
                }
            }
            .task {
                manual = false
                guard app.conn == nil else { return }
                blank = true
                do { try await app.useThisDevice() } catch { useServer() }
            }
        } else if app.conn == nil {
            ConnectView(server: true, onBack: onCancel)
        } else if app.conn?.local == true && app.syncApi == nil {
            NavigationStack {
                Form { SyncServerPicker() }
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: onCancel) } }
            }
        } else if words {
            UseWords { words = false }
        } else {
            Backdrop {
                Text("Get your profile from another device").font(.title.bold()).multilineTextAlignment(.center)
                Text("On a device where you already use FluidMusic, open Settings › Sync, turn on sync, and type this code under “Link another device”.")
                    .multilineTextAlignment(.center).foregroundStyle(pal.muted)
                if let code {
                    Text(code).font(.system(size: 34, weight: .bold, design: .monospaced))
                        .padding(.horizontal, 18).padding(.vertical, 10).background(pal.ctl, in: RoundedRectangle(cornerRadius: 12))
                    Text("The other device then shows a check code. It should be:").foregroundStyle(pal.muted)
                    Text(check ?? "").font(.system(size: 26, weight: .bold, design: .monospaced))
                    Text("Waiting for the other device… The code works for 10 minutes.").font(.caption).foregroundStyle(pal.muted)
                } else if err.isEmpty {
                    Text("Getting a code from your server…").foregroundStyle(pal.muted)
                }
                if !err.isEmpty { Text(err).foregroundStyle(.red) }
                FMButton(title: "Use my recovery words") { words = true }
                FMButton(title: "Cancel", action: onCancel)
                Text("Shown as “\(sync.deviceName)” on your other devices.").font(.caption).foregroundStyle(pal.muted)
            }
            .task(id: app.syncConn?.url) {
                do {
                    let (c, v, wait) = try await sync.startLinking()
                    code = c
                    check = v
                    try await wait()
                } catch {
                    if !Task.isCancelled { err = "Linking stopped. Try again." }
                }
            }
        }
    }

    private func useServer() {
        if blank { app.disconnect() }
        manual = true
    }
}

/// FluidMusic servers on this network. Choosing one fills in its address, or links to it with `onLink`.
struct LanList: View {
    @Environment(\.pal) private var pal
    let lan: LanBrowser
    @Binding var url: String
    var onLink: (() -> Void)?

    private var servers: [NearbyDevice] { lan.found.filter { !$0.app && $0.reachable } }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("On your network").font(.subheadline.bold())
                Spacer()
                if lan.state == .searching { ProgressView() } else {
                    Button("Search again") { lan.start() }.font(.footnote.bold()).foregroundStyle(pal.accentInk)
                }
            }
            ForEach(servers) { f in
                Button {
                    url = f.url
                    onLink?()
                } label: {
                    HStack {
                        Image(systemName: "server.rack")
                        VStack(alignment: .leading) {
                            Text(f.name).font(.subheadline.weight(.semibold))
                            Text(f.url + (f.version.isEmpty ? "" : " · version \(f.version)")).font(.caption).foregroundStyle(pal.muted)
                        }
                        Spacer()
                        if normaliseUrl(url) == f.url { Image(systemName: "checkmark").foregroundStyle(pal.accentInk) }
                    }
                    .padding(12).background(pal.ctl, in: RoundedRectangle(cornerRadius: 12))
                }
                .buttonStyle(.plain)
                .accessibilityLabel(onLink == nil ? "Use \(f.name), \(f.url)" : "Link to \(f.name), \(f.url)")
            }
            if lan.state == .denied {
                Text("To find servers here, allow Local Network for FluidMusic in the Settings app.").font(.caption).foregroundStyle(pal.muted)
            } else if servers.isEmpty {
                Text(lan.state == .searching ? "Looking for FluidMusic servers…" : "No servers found. Type the address instead.").font(.caption).foregroundStyle(pal.muted)
            }
        }
    }
}
