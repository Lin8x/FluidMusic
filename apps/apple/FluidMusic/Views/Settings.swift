import SwiftUI
import FluidVault

struct SettingsView: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        Form {
            Section { NavigationLink("Profile") { ProfileSettings() } }
            Section { NavigationLink("Lock") { LockSettings() } }
            if !app.inDecoy {
                Section { NavigationLink("Sync") { SyncSettings() } }
                Section { NavigationLink("Backups") { BackupSettings() } }
            }
            Section { NavigationLink("Appearance") { AppearanceSettings() } }
            Section { NavigationLink("Playback") { PlaybackSettings() } }
            Section { NavigationLink("Privacy") { PrivacySettings() } }
            Section { NavigationLink("Server") { ServerSettings() } }
            Section("About") {
                Text("FluidMusic 0.1.0")
                Text("A local-first, self-hostable music app. Free software under the Apache License 2.0. Your library, your servers, no accounts with us.")
                    .font(.footnote).foregroundStyle(.secondary)
            }
        }
        .scrollContentBackground(.hidden)
        .navigationTitle("Settings")
    }
}

struct ProfileSettings: View {
    @Environment(AppModel.self) private var app
    @State private var name = ""
    @State private var color = PROFILE_COLORS[0]
    @State private var photo: String?
    @State private var err = ""

    var body: some View {
        Form {
            if let p = app.activeProfile {
                Section {
                    HStack {
                        Spacer()
                        AvatarView(name: name.isEmpty ? p.name : name, color: color, photo: photo, size: 72)
                        Spacer()
                    }
                    TextField("Name", text: $name)
                    Swatches(color: $color)
                    PhotoButton(photo: $photo)
                    if !err.isEmpty { Text(err).foregroundStyle(.red) }
                    Button("Save") {
                        let n = name.trimmingCharacters(in: .whitespaces)
                        if n.isEmpty { err = "Type a name first"; return }
                        if app.profiles.contains(where: { $0.id != p.id && $0.name.lowercased() == n.lowercased() }) {
                            err = "Someone on this device already uses that name"
                            return
                        }
                        do {
                            try app.setPublic(name: n, color: color, photo: photo)
                            err = ""
                            app.showToast("Profile saved")
                        } catch { err = "Couldn't save" }
                    }
                    .disabled(app.inDecoy || (name == p.name && color == p.color && photo == p.photo))
                }
                Section("Profiles on this device") {
                    Text("Each profile has its own lock, decoy mode, likes and settings. Profiles stay on this device and your own servers.")
                        .font(.footnote).foregroundStyle(.secondary)
                    Button("Switch profile") { app.switchProfile() }
                }
                if !app.inDecoy {
                    Section {
                        Button("Remove my profile", role: .destructive) { try? app.removeActiveProfile() }
                            .disabled(app.profiles.count == 1)
                        if app.profiles.count == 1 {
                            Text("This is the only profile. Add another one before removing it.").font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                }
            }
        }
        .navigationTitle("Profile")
        .onAppear {
            if let p = app.activeProfile {
                name = p.name
                color = p.color
                photo = p.photo
            }
        }
    }
}

struct LockSettings: View {
    @Environment(AppModel.self) private var app
    @State private var kind = "pin"
    @State private var secret = ""
    @State private var decoySecret = ""
    @State private var err = ""
    @State private var decoyErr = ""
    @State private var rev = 0
    @State private var decoyEditing = false

    var body: some View {
        Form {
            if app.active?.mode == "decoy" {
                Section {
                    Button("Lock now") { app.lockNow() }
                    Text("Playback keeps going while locked.").font(.footnote).foregroundStyle(.secondary)
                }
            } else if let p = app.activeProfile {
                let kw = kind == "pin" ? "PIN" : "password"
                let decoyOn = rev >= 0 && app.decoyOn()
                Section {
                    KindSeg(kind: $kind).onChange(of: kind) { _, _ in secret = ""; err = "" }
                    Text("A PIN uses numbers only. A password can use letters, numbers and symbols. Switching clears your old one and your decoy one.")
                        .font(.footnote).foregroundStyle(.secondary)
                } header: { Text("Lock with") }
                Section {
                    Text(p.lock == kind ? "Set. Type a new one to change it." + (decoyOn ? " It has to be different from your decoy \(kw)." : "")
                         : p.lock != nil ? "Now using a \(kw). Set a new one to turn the lock back on."
                         : "No lock yet. Anyone who uses this device can open your profile.")
                        .font(.footnote).foregroundStyle(.secondary)
                    SecretField(kind: kind, value: $secret)
                    if !err.isEmpty { Text(err).foregroundStyle(.red) }
                    Button("Save") { saveLock(kw: kw) }.disabled(secret.isEmpty)
                    if p.lock != nil {
                        Button("Lock now") { app.lockNow() }
                        Button("Turn off lock", role: .destructive) {
                            try? app.setLock(kind: nil, secret: nil)
                            rev += 1
                            app.showToast("Lock off. Decoy mode is off too, because it needs a lock.")
                        }
                        Text("Playback keeps going while locked.").font(.footnote).foregroundStyle(.secondary)
                    }
                } header: { Text(kind == "pin" ? "Your PIN" : "Your password") }
                Section {
                    Toggle("Decoy mode", isOn: Binding(get: { decoyOn || decoyEditing }, set: { on in
                        if p.lock == nil { app.showToast("Turn on the lock first. Decoy mode only works with a lock."); return }
                        if !on && decoyOn {
                            try? app.setDecoy(nil)
                            decoyEditing = false
                            rev += 1
                            app.showToast("Decoy mode off")
                        } else {
                            decoyEditing = on
                        }
                    }))
                    Text(p.lock != nil ? "A second PIN or password opens FluidMusic with only the music you choose. Nothing on screen says it's a decoy."
                         : "Decoy mode needs an app lock. Turn on the lock above first.")
                        .font(.footnote).foregroundStyle(.secondary)
                    if p.lock != nil && (decoyOn || decoyEditing) {
                        Text(decoyOn ? "Set. Type a new one to change it. It has to be different from your \(kw)." : "Now set a decoy \(kw). It has to be different from your \(kw).")
                            .font(.footnote).foregroundStyle(.secondary)
                        SecretField(kind: kind, value: $decoySecret, label: "Decoy \(kw)")
                        if !decoyErr.isEmpty { Text(decoyErr).foregroundStyle(.red) }
                        Button("Save decoy \(kw)") { saveDecoy(kw: kw, wasOn: decoyOn) }.disabled(decoySecret.isEmpty)
                    }
                } header: { Text("Decoy mode") }
                if decoyOn, let d = app.readDecoyData() {
                    Section {
                        Button("Preview decoy mode") { app.startPreview() }
                        Text("See exactly what someone sees with your decoy \(kw). Nothing gets locked.").font(.footnote).foregroundStyle(.secondary)
                        Button("Copy my normal setup") {
                            var c = d
                            c.settings = app.data.settings
                            try? app.writeDecoyData(c)
                            rev += 1
                            app.showToast("Decoy mode now looks and plays like your normal mode. Its music stays separate.")
                        }
                    }
                    Section {
                        let chosen = Set(d.show?[app.serverKey] ?? [])
                        ForEach(app.albums) { a in
                            Button {
                                var n = chosen
                                if n.contains(a.id) { n.remove(a.id) } else { n.insert(a.id) }
                                var c = d
                                var show = c.show ?? [:]
                                show[app.serverKey] = Array(n)
                                c.show = show
                                try? app.writeDecoyData(c)
                                rev += 1
                            } label: {
                                HStack {
                                    Image(systemName: chosen.contains(a.id) ? "checkmark.circle.fill" : "circle")
                                    CoverView(trackId: a.cover_track_id, seed: a.title, size: 36, radius: 4)
                                    VStack(alignment: .leading) {
                                        Text(a.title).lineLimit(1)
                                        Text(a.album_artist ?? "Unknown artist").font(.caption).foregroundStyle(.secondary)
                                    }
                                }
                            }
                        }
                    } header: { Text("What decoy mode shows") } footer: { Text("Search, artists and the queue only show what's in the decoy.") }
                }
            }
        }
        .navigationTitle("Lock")
        .onAppear { kind = app.activeProfile?.lock ?? "pin" }
    }

    private func saveLock(kw: String) {
        if let code = try? validateSecret(lockKind: kind, secret: secret), !code.isEmpty { err = ruleText(code); return }
        do {
            let had = app.activeProfile?.lock != nil
            try app.setLock(kind: kind, secret: secret)
            secret = ""
            err = ""
            rev += 1
            app.showToast(had ? "Changed" : "Lock on")
        } catch VaultError.DecoySame {
            err = "It has to be different from your decoy \(kw)."
        } catch {
            err = "Couldn't save"
        }
    }

    private func saveDecoy(kw: String, wasOn: Bool) {
        if let code = try? validateSecret(lockKind: kind, secret: decoySecret), !code.isEmpty { decoyErr = ruleText(code); return }
        do {
            try app.setDecoy(decoySecret)
            decoySecret = ""
            decoyErr = ""
            decoyEditing = false
            rev += 1
            app.showToast(wasOn ? "Decoy \(kw) changed" : "Decoy mode on")
        } catch VaultError.DecoySame {
            decoyErr = "It has to be different from your \(kw)."
        } catch {
            decoyErr = "Couldn't save"
        }
    }
}

struct SyncSettings: View {
    @Environment(AppModel.self) private var app
    @Environment(SyncEngine.self) private var sync
    @State private var devices: [Api.DeviceInfo] = []
    @State private var code = ""
    @State private var pending: SyncEngine.PendingLink?
    @State private var err = ""

    var body: some View {
        Form {
            Section {
                Toggle("Sync this profile", isOn: Binding(get: { app.data.sync != nil }, set: { on in
                    Task {
                        do { if on { try await sync.enable() } else { try await sync.disable() } } catch { app.showToast("Couldn't change sync") }
                    }
                }))
            } footer: {
                Text("Likes, playlists and settings, on every device you link. Sync is end-to-end encrypted with X25519 and ML-KEM-768, so your servers store them but can't read them. Decoy mode never syncs.")
            }
            if let info = app.data.sync {
                Section {
                    Text(sync.status == "syncing" ? "Syncing…" : info.lastError ?? "Synced")
                    Button("Sync now") { Task { await sync.syncNow(); devices = await sync.devices() } }
                }
                Section {
                    ForEach(devices) { d in
                        HStack {
                            Text(d.name + (d.id == info.device ? " · This device" : ""))
                            Spacer()
                            if d.id != info.device {
                                Button("Revoke", role: .destructive) {
                                    Task {
                                        do { try await sync.revoke(d.id) } catch { app.showToast("Couldn't revoke") }
                                        devices = await sync.devices()
                                    }
                                }
                            }
                        }
                    }
                } header: { Text("Linked devices") } footer: { Text("Revoking a device stops it from syncing and rotates your sync keys.") }
                Section {
                    if let link = pending {
                        Text("Linking \(link.name). Check that it shows this code:")
                        Text(link.verification).font(.system(.title, design: .monospaced).bold())
                        Text("If the codes match, the other device gets your sync key. If they don't, cancel: someone may be in the way.")
                            .font(.footnote).foregroundStyle(.secondary)
                        Button("The codes match") {
                            Task {
                                do {
                                    try await sync.approve(link)
                                    pending = nil
                                    code = ""
                                    app.showToast("\(link.name) is linked")
                                    devices = await sync.devices()
                                } catch { err = "Could not link" }
                            }
                        }
                        Button("Cancel", role: .cancel) { pending = nil }
                    } else {
                        TextField("Code from the other device, e.g. K7Q2-M9XD", text: $code)
                            .textInputAutocapitalization(.characters).autocorrectionDisabled()
                        Button("Link") {
                            Task {
                                err = ""
                                do { pending = try await sync.lookUp(code) } catch { err = "That code isn't waiting on your server. Codes last 10 minutes." }
                            }
                        }
                        .disabled(code.trimmingCharacters(in: .whitespaces).count < 8)
                    }
                    if !err.isEmpty { Text(err).foregroundStyle(.red) }
                } header: { Text("Link another device") } footer: {
                    Text("On the other device, choose “Add a profile”, then “Get it from another device”, and type the code it shows.")
                }
            }
        }
        .navigationTitle("Sync")
        .task(id: app.data.sync?.epoch) { devices = await sync.devices() }
    }
}

struct BackupSettings: View {
    @Environment(AppModel.self) private var app
    @Environment(\.backups) private var backups
    @State private var pw = ""
    @State private var list: [Api.BackupItem] = []
    @State private var opened: BackupPayload?
    @State private var err = ""

    var body: some View {
        Form {
            if let b = backups {
                if let c = app.data.backups {
                    Section {
                        Text(c.password != nil ? "On · XChaCha20-Poly1305 with a key from your backup password (Argon2id)." : "Off · backups can be read by anyone who has the file.")
                            .font(.footnote).foregroundStyle(.secondary)
                        SecretField(kind: "password", value: $pw, label: c.password != nil ? "New backup password" : "Backup password")
                        Button("Save") {
                            b.setConf { $0.password = pw }
                            pw = ""
                            app.showToast("Backups are encrypted again")
                        }
                        .disabled(pw.unicodeScalars.count < 8)
                    } header: { Text("Encryption") }
                    Section {
                        Picker("Schedule", selection: Binding(get: { c.schedule }, set: { v in b.setConf { $0.schedule = v } })) {
                            ForEach(["Off", "Daily", "Weekly"], id: \.self) { Text($0) }
                        }
                        Stepper("Keep \(c.keep) backups", value: Binding(get: { c.keep }, set: { v in b.setConf { $0.keep = min(100, max(1, v)) } }), in: 1...100)
                        Button("Back up now") {
                            Task {
                                do {
                                    try await b.backupToServer()
                                    app.showToast("Backed up to \(app.health?.name ?? "your server")")
                                } catch { app.showToast("Backup failed") }
                            }
                        }
                        if let e = c.lastError { Text("Last try failed: \(e)").foregroundStyle(.red) }
                    } footer: { Text("Runs while FluidMusic is open. iOS decides when apps in the background may run, so a backup can be a little late.") }
                    Section {
                        if let p = opened {
                            Text(b.summary(p))
                            Button("Restore") { Task { await b.restore(p); opened = nil } }
                            Button("Cancel", role: .cancel) { opened = nil }
                        }
                        if !err.isEmpty { Text(err).foregroundStyle(.red) }
                        if list.isEmpty { Text("No backups yet.").foregroundStyle(.secondary) }
                        ForEach(list) { item in
                            Button(item.name.replacingOccurrences(of: ".fmbackup", with: "")) {
                                Task {
                                    err = ""
                                    do {
                                        guard let data = try await app.api?.backupGet(c.ns, name: item.name) else { return }
                                        opened = try b.open(data, password: c.password)
                                    } catch VaultError.WrongPassword {
                                        err = "Wrong backup password."
                                    } catch VaultError.NeedsPassword {
                                        err = "This backup is encrypted. Set the backup password it was made with above."
                                    } catch {
                                        err = "Couldn't open that backup."
                                    }
                                }
                            }
                        }
                    } header: { Text("Recent backups") } footer: {
                        Text("What's in a backup: your likes, playlists and settings, compressed with zstd. Decoy mode is never included.")
                    }
                } else {
                    Section {
                        Button("Set up backups") { b.setConf { _ in } }
                    } footer: { Text("Keep copies of your likes, playlists and settings on your server, encrypted with a password.") }
                }
            }
        }
        .navigationTitle("Backups")
        .task(id: app.data.backups?.lastBackup) {
            if let c = app.data.backups { list = (try? await app.api?.backupList(c.ns)) ?? [] }
        }
    }
}

struct AppearanceSettings: View {
    @Environment(AppModel.self) private var app
    @State private var open: String?

    var body: some View {
        let s = app.settings
        let colors = themeColors(s.theme, s.themeCustom)
        Form {
            Section {
                Picker("Appearance", selection: Binding(get: { s.appear }, set: { v in app.updateSettings { $0.appear = v } })) {
                    ForEach(["Dark", "Light", "Match system"], id: \.self) { Text($0) }
                }
                .pickerStyle(.segmented)
            } footer: { Text("Light and dark apply to every theme. The accent colour stays yours.") }
            Section("Theme") {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 120))], spacing: 10) {
                    ForEach(THEMES) { t in
                        Button { app.updateSettings { $0.theme = t.id; $0.themeCustom = [:] } } label: {
                            ZStack(alignment: .bottomLeading) {
                                RoundedRectangle(cornerRadius: 10).fill(Color(hex: t.c["bg"]!))
                                HStack(spacing: 0) { Rectangle().fill(Color(hex: t.c["side"]!)).frame(width: 34); Spacer() }
                                Circle().fill(Color(hex: t.c["accent"]!)).frame(width: 16, height: 16).offset(x: 44, y: -46)
                                Text(t.name).font(.footnote.bold()).foregroundStyle(Color(hex: t.c["ink"]!)).padding(.leading, 44).padding(.bottom, 10)
                            }
                            .frame(height: 80)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                            .overlay(RoundedRectangle(cornerRadius: 10).stroke(s.theme == t.id ? Color.primary : .clear, lineWidth: 2))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            Section {
                ForEach(THEME_PARTS, id: \.0) { item in
                    let part = item.0
                    let label = item.1
                    let hex = colors[part] ?? "#000000"
                    ColorPicker(selection: Binding(get: { Color(hex: hex) }, set: { c in
                        if let h = c.hex { app.updateSettings { $0.themeCustom[part] = h } }
                    }), supportsOpacity: false) {
                        HStack { Text(label); Spacer(); Text(hex).font(.caption.monospaced()).foregroundStyle(.secondary) }
                    }
                }
                if !s.themeCustom.isEmpty {
                    Button("Reset to \(THEMES.first { $0.id == s.theme }?.name ?? "theme")") { app.updateSettings { $0.themeCustom = [:] } }
                }
                let ratio = contrast(colors["ink"] ?? "#FFFFFF", colors["bg"] ?? "#000000")
                if ratio < 4.5 {
                    Text("Text and background are hard to tell apart (contrast \(String(format: "%.1f", ratio)):1). Aim for at least 4.5:1.").foregroundStyle(.orange)
                }
            } header: { Text("Custom colours") }
        }
        .navigationTitle("Appearance")
    }
}

extension Color {
    /// `#RRGGBB` for this colour (sRGB), or nil if it can't be read.
    var hex: String? {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        guard UIColor(self).getRed(&r, green: &g, blue: &b, alpha: &a) else { return nil }
        func c(_ v: CGFloat) -> Int { min(255, max(0, Int((v * 255).rounded()))) }
        return hexString((c(r) << 16) | (c(g) << 8) | c(b))
    }
}

struct PlaybackSettings: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        let canT = app.health?.transcoding ?? false
        Form {
            Section {
                Picker("Streaming quality", selection: Binding(get: { canT ? app.settings.streamQ : "Original" }, set: { v in
                    if canT { app.updateSettings { $0.streamQ = v } }
                })) {
                    ForEach(["Original", "High", "Normal", "Data saver"], id: \.self) { Text($0) }
                }
            } footer: {
                Text(canT ? "Original plays the file as it is. Lower settings use less data." : "Your server has no ffmpeg, so music always streams in its original format.")
            }
        }
        .navigationTitle("Playback")
    }
}

struct ServerSettings: View {
    @Environment(AppModel.self) private var app
    @State private var url = ""
    @State private var token = ""
    @State private var err = ""

    var body: some View {
        Form {
            Section {
                Text(app.health?.name ?? "Server")
                Text("\(app.conn?.url ?? "")\(app.health.map { " · version \($0.version)" } ?? "")").font(.footnote).foregroundStyle(.secondary)
                Button("Refresh") { app.refreshLibrary() }
                Text(app.health?.transcoding == true ? "Transcoding: available" : "Transcoding: not available (install ffmpeg on the server)")
                    .font(.footnote).foregroundStyle(.secondary)
                if let onion = app.health?.onion_address { Text("Onion address: \(onion)").font(.footnote) }
            }
            if !app.inDecoy {
                Section {
                    ForEach(app.backupServers, id: \.url) { s in
                        HStack {
                            Text(s.name ?? s.url)
                            Spacer()
                            Button("Remove", role: .destructive) { app.removeBackupServer(s.url) }
                        }
                    }
                    TextField("nas.home.lan:8920", text: $url).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                    SecureField("Token from that server", text: $token).textInputAutocapitalization(.never)
                    if !err.isEmpty { Text(err).foregroundStyle(.red) }
                    Button("Add") { add() }
                } header: { Text("Backup servers") } footer: {
                    Text("Other FluidMusic servers that mirror this one. When the main server can't be reached, FluidMusic uses the first one that answers." +
                         (app.usingBackup.map { " Now using \($0.name ?? $0.url)." } ?? ""))
                }
                Section {
                    Button("Sign out", role: .destructive) { app.disconnect() }
                } footer: { Text("Forget this server on this device. Your music stays on the server.") }
            }
        }
        .navigationTitle("Server")
    }

    private func add() {
        let u = normaliseUrl(url)
        let t = token.trimmingCharacters(in: .whitespaces)
        guard !u.isEmpty, validToken(t) else { err = "Enter the server's address and a token from it."; return }
        Task {
            do {
                let c = ServerConn(url: u, token: t)
                let h = try await Api(conn: c).health()
                _ = try await Api(conn: c).me()
                app.addBackupServer(ServerConn(url: u, token: t, name: h.name))
                url = ""
                token = ""
                err = ""
            } catch {
                err = "Could not connect"
            }
        }
    }
}
