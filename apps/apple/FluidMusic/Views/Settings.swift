import SwiftUI
import UniformTypeIdentifiers
import FluidVault

/// A row label in the iOS Settings style: a white symbol on a coloured
/// rounded tile, then the title.
struct SettingsLabel: View {
    let title: String
    let symbol: String
    let tint: Color

    var body: some View {
        Label {
            Text(title)
        } icon: {
            Image(systemName: symbol)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 29, height: 29)
                .background(LitSurface(color: tint, shape: RoundedRectangle(cornerRadius: 7, style: .continuous)))
        }
    }
}

struct SettingsView: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        Form {
            // Your profile at the top, like the Apple Account row in iOS Settings.
            if let p = app.activeProfile {
                Section {
                    NavigationLink { ProfileSettings() } label: {
                        HStack(spacing: 14) {
                            AvatarView(name: p.name, color: p.color, photo: p.photo, size: 56)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(p.name).font(.title3.weight(.semibold))
                                Text("Name, photo and profiles on this device").font(.footnote).foregroundStyle(.secondary)
                            }
                        }
                        .padding(.vertical, 4)
                    }
                }
            }
            Section {
                NavigationLink { LockSettings() } label: { SettingsLabel(title: "Lock and decoy", symbol: "lock.fill", tint: Color(hex: "#8E8E93")) }
                NavigationLink { PrivacySettings() } label: { SettingsLabel(title: "Privacy", symbol: "hand.raised.fill", tint: Color(hex: "#64D2FF")) }
                if !app.inDecoy {
                    NavigationLink { ServicesSettings() } label: { SettingsLabel(title: "Services", symbol: "square.grid.2x2.fill", tint: Color(hex: "#00B8A9")) }
                    NavigationLink { PluginsSettings() } label: { SettingsLabel(title: "Plugins", symbol: "puzzlepiece.extension.fill", tint: Color(hex: "#A2845E")) }
                }
            }
            Section("Listening") {
                NavigationLink { PlaybackSettings() } label: { SettingsLabel(title: "Playback", symbol: "play.fill", tint: Color(hex: "#FF375F")) }
                NavigationLink { AppearanceSettings() } label: { SettingsLabel(title: "Appearance", symbol: "paintpalette.fill", tint: Color(hex: "#BF5AF2")) }
                if !app.inDecoy {
                    NavigationLink { BringView {} } label: { SettingsLabel(title: "Bring your music", symbol: "square.and.arrow.down.fill", tint: Color(hex: "#FF9F0A")) }
                }
            }
            if !app.inDecoy {
                Section("Your data") {
                    NavigationLink { SyncSettings() } label: { SettingsLabel(title: "Sync", symbol: "arrow.triangle.2.circlepath", tint: Color(hex: "#0A84FF")) }
                    NavigationLink { BackupSettings() } label: { SettingsLabel(title: "Backups", symbol: "externaldrive.fill.badge.checkmark", tint: Color(hex: "#30D158")) }
                }
            }
            Section("Server and app") {
                NavigationLink { ServerSettings() } label: {
                    HStack {
                        SettingsLabel(title: "Server", symbol: "server.rack", tint: Color(hex: "#636366"))
                        Spacer()
                        if let name = app.health?.name { Text(name).foregroundStyle(.secondary).lineLimit(1) }
                    }
                }
                NavigationLink { AboutUpdatesView() } label: { SettingsLabel(title: "About and updates", symbol: "info.circle.fill", tint: Color(hex: "#3D7DD8")) }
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
    /// The PIN or password typed on this screen, kept only while it's open,
    /// so Face ID / Touch ID can be turned on without typing it again.
    @State private var justSet: String?
    @State private var bioSecret = ""
    @State private var bioAsking = false
    @State private var bioErr = ""
    @State private var bioBusy = false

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
                            justSet = nil
                            rev += 1
                            app.showToast("Lock off. Decoy mode is off too, because it needs a lock.")
                        }
                        Text("Playback keeps going while locked.").font(.footnote).foregroundStyle(.secondary)
                        Picker("Ask again after", selection: Binding(get: { app.lockAfter }, set: { app.lockAfter = $0 })) {
                            Text("1 minute").tag(1)
                            Text("5 minutes").tag(5)
                            Text("1 hour").tag(60)
                            Text("Never").tag(0)
                        }
                        Text("How long FluidMusic stays open after you leave it.").font(.footnote).foregroundStyle(.secondary)
                    }
                } header: { Text(kind == "pin" ? "Your PIN" : "Your password") }
                if p.lock != nil && Biometrics.available {
                    biometricSection(p, kw: kw)
                }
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

    @ViewBuilder private func biometricSection(_ p: ProfileRecord, kw: String) -> some View {
        let name = Biometrics.name
        let on = rev >= 0 && Biometrics.isOn(p.id)
        Section {
            Toggle("Unlock with \(name)", isOn: Binding(get: { on || bioAsking }, set: { want in
                bioErr = ""
                if !want {
                    Biometrics.remove(p.id)
                    bioAsking = false
                    rev += 1
                    app.showToast("\(name) unlock off")
                } else if let s = justSet {
                    turnOnBiometrics(p.id, secret: s, name: name)
                } else {
                    bioAsking = true
                }
            }))
            if bioAsking && !on {
                Text("Type your \(kw) to turn on \(name).").font(.footnote).foregroundStyle(.secondary)
                SecretField(kind: p.lock ?? "pin", value: $bioSecret) { confirmBiometrics(p.id, name: name, kw: kw) }
                if !bioErr.isEmpty { Text(bioErr).foregroundStyle(.red) }
                Button(bioBusy ? "Checking…" : "Turn on") { confirmBiometrics(p.id, name: name, kw: kw) }
                    .disabled(bioSecret.isEmpty || bioBusy)
            } else if !bioErr.isEmpty {
                Text(bioErr).foregroundStyle(.red)
            }
        } header: { Text(name) } footer: {
            Text("Uses \(name) on this device. Your face or fingerprint never leaves the device. It only opens your normal profile, never decoy mode. Changing or turning off your \(kw) turns it off.")
        }
    }

    private func turnOnBiometrics(_ id: String, secret: String, name: String) {
        do {
            try Biometrics.store(id, secret: secret)
            bioAsking = false
            bioSecret = ""
            rev += 1
            app.showToast("\(name) unlock on")
        } catch {
            bioErr = "Couldn’t turn on \(name). Check that this device has a passcode and \(name) set up."
        }
    }

    private func confirmBiometrics(_ id: String, name: String, kw: String) {
        guard !bioSecret.isEmpty, !bioBusy else { return }
        let typed = bioSecret
        bioBusy = true
        Task {
            let ok = await app.verifyNormalSecret(typed)
            bioBusy = false
            if ok {
                justSet = typed
                turnOnBiometrics(id, secret: typed, name: name)
            } else {
                bioSecret = ""
                bioErr = "That isn’t your \(kw)."
            }
        }
    }

    private func saveLock(kw: String) {
        if let code = try? validateSecret(lockKind: kind, secret: secret), !code.isEmpty { err = ruleText(code); return }
        do {
            let had = app.activeProfile?.lock != nil
            try app.setLock(kind: kind, secret: secret)
            // The lock changed, so Face ID / Touch ID was turned off; it can be
            // turned back on right away with what was just typed.
            justSet = secret
            bioAsking = false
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

/// For music on this device: the server that carries sync, server backups and Play on.
struct SyncServerPicker: View {
    @Environment(AppModel.self) private var app
    @State private var url = ""
    @State private var token = ""
    @State private var err = ""

    var body: some View {
        Section {
            if let cur = app.syncServer {
                HStack {
                    Text(cur.name ?? cur.url)
                    Spacer()
                    Button("Remove", role: .destructive) {
                        if app.data.sync != nil { app.showToast("Turn off sync first") } else { app.chooseSyncServer(nil) }
                    }
                }
            } else {
                TextField("nas.home.lan:8920", text: $url).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                SecureField("Token from that server", text: $token).textInputAutocapitalization(.never)
                if !err.isEmpty { Text(err).foregroundStyle(.red) }
                Button("Connect") { connect() }
            }
        } header: { Text("Sync server") } footer: {
            Text("Your music lives on this device. To sync, back up to a server and use Play on, connect a FluidMusic server here. Your music stays where it is.")
        }
    }

    private func connect() {
        let u = normaliseUrl(url)
        let t = token.trimmingCharacters(in: .whitespaces)
        guard !u.isEmpty, validToken(t) else { err = "Enter the server's address and a token from it."; return }
        Task {
            do {
                let c = ServerConn(url: u, token: t)
                let h = try await Api(conn: c).health()
                _ = try await Api(conn: c).me()
                app.chooseSyncServer(ServerConn(url: u, token: t, name: h.name))
                url = ""
                token = ""
                err = ""
            } catch {
                err = "Could not connect"
            }
        }
    }
}

struct SyncSettings: View {
    @Environment(AppModel.self) private var app
    @Environment(SyncEngine.self) private var sync
    @State private var devices: [Api.DeviceInfo] = []
    @State private var code = ""
    @State private var pending: SyncEngine.PendingLink?
    @State private var removing: Api.DeviceInfo?
    @State private var stopping = false
    @State private var server = false
    @State private var err = ""

    var body: some View {
        Form {
            if nearby, near?.nearby != true {
                Section { NearbySync { Task { devices = await sync.devices() } } } header: { Text("Sync with your other devices") }
            }
            if near?.nearby == true {
                Section {
                    Text("Syncs with “\(near?.name ?? "")”")
                    Button("Stop syncing", role: .destructive) { stopping = true }
                        .confirmationDialog("Stop syncing with “\(near?.name ?? "")”? Everything stays on this device.", isPresented: $stopping, titleVisibility: .visible) {
                            Button("Stop syncing", role: .destructive) { Task { await Nearby(app: app, sync: sync).leave() } }
                        }
                } footer: { Text("While FluidMusic is open on both, on the same network. Changes wait until then.") }
            }
            if app.conn?.local == true && !nearby { SyncServerPicker() }
            if nearby && near == nil {
                if server { SyncServerPicker() } else { Button("Other ways to sync") { server = true } }
            } else if near?.nearby != true || app.data.sync == nil {
                toggle
            }
            if let info = app.data.sync {
                state(info)
                linked(info)
                // The one the others sync through adds devices above.
                if near?.own != true && near?.nearby != true {
                    another
                    // The words need a server that's still there when every device is gone.
                    if !devices.isEmpty { RecoveryWordsSection(has: devices.contains { isRecovery($0.id) }) { Task { devices = await sync.devices() } } }
                }
            }
        }
        .navigationTitle("Sync")
        .task(id: app.data.sync?.epoch) { devices = await sync.devices() }
    }

    private var near: ServerConn? { app.syncServer }
    private var nearby: Bool {
        guard app.conn?.local == true, app.active?.mode == "normal" else { return false }
        return near == nil ? app.data.sync == nil : near?.own == true || near?.nearby == true
    }

    private var toggle: some View {
        Section {
            Toggle("Sync this profile", isOn: Binding(get: { app.data.sync != nil }, set: { on in
                if on && app.syncApi == nil { app.showToast("Connect a sync server first"); return }
                Task {
                    do {
                        if on { try await sync.enable() } else {
                            try await sync.disable()
                            if near?.own == true { app.chooseSyncServer(nil) }
                        }
                    } catch { app.showToast("Couldn't change sync") }
                }
            }))
        } footer: {
            Text("The same likes, playlists and settings on all your devices. Only your devices can read them.")
        }
    }

    private func state(_ info: SyncInfo) -> some View {
        Section {
            if sync.status == "waiting" {
                Text("Waiting for “\(near?.name ?? "")”")
                Text("It syncs when FluidMusic is open on both, on the same network.").font(.footnote).foregroundStyle(.secondary)
            } else {
                Text(sync.status == "syncing" ? "Syncing…" : info.lastError ?? "Synced")
            }
            Button("Sync now") { Task { await sync.syncNow(); devices = await sync.devices() } }
        }
    }

    @ViewBuilder private func linked(_ info: SyncInfo) -> some View {
        if !devices.isEmpty {
            Section {
                ForEach(devices) { d in
                    HStack {
                        Text(d.name + (d.id == info.device ? " · This device" : ""))
                        Spacer()
                        if d.id != info.device && near?.nearby != true {
                            Button("Remove", role: .destructive) { removing = d }
                        }
                    }
                }
            } header: { Text("Linked devices") }
            .confirmationDialog("Remove \(removing?.name ?? "")? It stops syncing. What’s already on it stays there.",
                                isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible, presenting: removing) { d in
                Button("Remove", role: .destructive) {
                    Task {
                        do {
                            try await sync.revoke(d.id)
                            try await Nearby(app: app, sync: sync).forget(d.id)
                        } catch { app.showToast("Couldn't remove it") }
                        devices = await sync.devices()
                    }
                }
            }
        }
    }

    private var another: some View {
        Section {
            if let link = pending {
                Text("Linking \(link.name). Check that it shows this code:")
                Text(link.verification).font(.system(.title, design: .monospaced).bold())
                Text("If the codes don't match, cancel: someone may be in the way.")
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
        } header: { Text("Add another device") } footer: {
            Text("On the other device, press “I already use FluidMusic”, then “On another phone or computer”. Type the code it shows here.")
        }
    }
}

/// A backup file for the system's save sheet.
struct BackupDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.data] }
    var data: Data
    init(data: Data) { self.data = data }
    init(configuration: ReadConfiguration) throws { data = configuration.file.regularFileContents ?? Data() }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: data) }
}

struct BackupSettings: View {
    @Environment(AppModel.self) private var app
    @Environment(\.backups) private var backups
    @State private var exportDoc: BackupDocument?
    @State private var exporting = false
    @State private var importing = false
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
                        Button("Save to a file") {
                            do {
                                exportDoc = BackupDocument(data: try b.createFile())
                                exporting = true
                            } catch { app.showToast("Couldn't make the backup") }
                        }
                        Button("Restore from a file") { importing = true }
                    } header: { Text("Backup file") } footer: {
                        Text("Save a backup anywhere you like (Files, iCloud Drive, a USB drive) and restore from one. No server needed.")
                    }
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
                                        guard let data = try await app.syncApi?.backupGet(c.ns, name: item.name) else { return }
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
        .fileExporter(isPresented: $exporting, document: exportDoc, contentType: .data, defaultFilename: backups?.fileName() ?? "FluidMusic.fmbackup") { result in
            if case .success = result { app.showToast("Backup saved") }
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.data, .item]) { result in
            guard case let .success(url) = result, let b = backups, let c = app.data.backups else { return }
            err = ""
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            do {
                opened = try b.open(try Data(contentsOf: url), password: c.password)
            } catch VaultError.WrongPassword {
                err = "Wrong backup password."
            } catch VaultError.NeedsPassword {
                err = "This backup is encrypted. Set the backup password it was made with above."
            } catch {
                err = "That isn't a FluidMusic backup, or it's damaged."
            }
        }
        .task(id: app.data.backups?.lastBackup) {
            if let c = app.data.backups { list = (try? await app.syncApi?.backupList(c.ns)) ?? [] }
        }
    }
}

/// The icon on the Home Screen. iOS keeps the choice, for the device rather than a profile.
struct AppIconSection: View {
    static let choices = ["Default", "Dark", "Light", "Minimal", "Ocean", "Sunset"]
    @State private var current = "Default"
    @State private var failed = false

    var body: some View {
        if UIApplication.shared.supportsAlternateIcons {
            Section {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 88))], spacing: 10) {
                    ForEach(Self.choices, id: \.self) { name in
                        Button { choose(name) } label: {
                            VStack(spacing: 6) {
                                Image("IconChoice-\(name)").resizable().frame(width: 60, height: 60)
                                Text(LocalizedStringKey(name)).font(.footnote.weight(.semibold))
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 10)
                            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(current == name ? Color.accentColor : .clear, lineWidth: 2))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(current == name ? .isSelected : [])
                    }
                }
                .onAppear { current = Self.choices.first { "AppIcon-\($0)" == UIApplication.shared.alternateIconName } ?? "Default" }
            } header: { Text("App icon") } footer: {
                Text(failed ? "iOS couldn’t change the icon. Try again." : "Changes the icon on your Home Screen; iOS shows a short message when it does. Default also follows the Home Screen’s dark and tinted looks.")
            }
        }
    }

    private func choose(_ name: String) {
        Task { @MainActor in
            do {
                try await UIApplication.shared.setAlternateIconName(name == "Default" ? nil : "AppIcon-\(name)")
                current = name
                failed = false
            } catch {
                failed = true
            }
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
                let ratio = FluidMusic.contrast(colors["ink"] ?? "#FFFFFF", colors["bg"] ?? "#000000")
                if ratio < 4.5 {
                    Text("Text and background are hard to tell apart (contrast \(String(format: "%.1f", ratio)):1). Aim for at least 4.5:1.").foregroundStyle(.orange)
                }
            } header: { Text("Custom colours") }
            AppIconSection()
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
            if !app.downloads.keys.isEmpty {
                Section {
                    Button("Remove all downloads", role: .destructive) { app.downloads.removeAll() }
                } header: { Text("Downloads") } footer: { Text("\(app.downloads.keys.count) songs kept on this device for listening offline.") }
            }
            Section {
                Picker("Streaming quality", selection: Binding(get: { canT ? app.settings.streamQ : "Original" }, set: { v in
                    if canT { app.updateSettings { $0.streamQ = v } }
                })) {
                    ForEach(["Original", "High", "Normal", "Data saver"], id: \.self) { Text($0) }
                }
            } header: { Text("Quality") } footer: {
                Text(canT ? "Original plays the file as it is. Lower settings use less data." : "Your server has no ffmpeg, so music always streams in its original format.")
            }
            Section {
                Toggle("Play similar songs", isOn: Binding(get: { app.settings.autoplay }, set: { v in app.updateSettings { $0.autoplay = v } }))
                Toggle("Download a new song", isOn: Binding(get: { app.settings.nextDownload }, set: { v in app.updateSettings { $0.nextDownload = v } }))
                Toggle("Start over", isOn: Binding(get: { app.settings.nextLoop }, set: { v in app.updateSettings { $0.nextLoop = v } }))
            } header: { Text("When the songs run out") } footer: {
                Text("Similar songs come from your playlists with the last song first, then the rest of your library. A new song by the same or a similar artist downloads in the background and plays next: it needs the YouTube downloader on your server, and sends the artist's name to YouTube and Deezer through it. When there's nothing else to play, the first song plays again. The Next button always plays something.")
            }
            Section {
                Toggle("Start the song over first", isOn: Binding(get: { app.settings.backRestarts }, set: { v in app.updateSettings { $0.backRestarts = v } }))
            } header: { Text("Back button") } footer: {
                Text("When a song is more than 3 seconds in, Back starts it over, and pressing it again goes to the previous song. Off always goes to the previous song.")
            }
            Section {
                Toggle("Gapless playback", isOn: Binding(get: { app.settings.gapless }, set: { v in app.updateSettings { $0.gapless = v } }))
                Picker("Crossfade", selection: Binding(get: { app.settings.crossfade }, set: { v in app.updateSettings { $0.crossfade = v } })) {
                    ForEach(CROSSFADES, id: \.self) { c in Text(c == 0 ? "Off" : "\(c) s").tag(c) }
                }
                Toggle("Even out volume", isOn: Binding(get: { app.settings.normalize }, set: { v in app.updateSettings { $0.normalize = v } }))
            } header: { Text("Between songs") } footer: {
                Text("Gapless leaves no silence between songs that run into each other. Crossfade blends one song into the next, also when you press a new one. Even out volume uses ReplayGain tags so every song plays at the same loudness.")
            }
            Section {
                Picker("Podcast speed", selection: Binding(get: { app.settings.podcastSpeed }, set: { v in app.updateSettings { $0.podcastSpeed = v } })) {
                    ForEach(PODCAST_SPEEDS, id: \.self) { v in Text(speedLabel(v)).tag(v) }
                }
                .pickerStyle(.segmented)
            } header: { Text("Podcast speed") } footer: { Text("Only for podcast episodes. Music always plays at normal speed.") }
            Section {
                Picker("Visual", selection: Binding(get: { app.settings.visual }, set: { v in app.updateSettings { $0.visual = v } })) {
                    ForEach(["Off", "Waves", "Bars", "Pulse", "Orbit"], id: \.self) { Text($0).tag($0) }
                }
                .pickerStyle(.segmented)
                Toggle("Calm motion", isOn: Binding(get: { app.settings.calm }, set: { v in app.updateSettings { $0.calm = v } }))
            } header: { Text("Motion") } footer: {
                Text("Visual moves with the music behind Now playing. Calm motion and your system’s reduce motion setting turn it off.")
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
                VStack(alignment: .leading, spacing: 2) {
                    Text(app.health?.name ?? "Server").font(.headline)
                    Text([app.conn?.linked == true ? nil : app.conn?.url, app.health.map { "version \($0.version)" }].compactMap { $0 }.joined(separator: " · ")).font(.footnote).foregroundStyle(.secondary)
                }
                LabeledContent("Transcoding", value: app.health?.transcoding == true ? "Available" : "Not available")
                if let onion = app.health?.onion_address {
                    LabeledContent("Onion address") { Text(onion).font(.footnote.monospaced()).textSelection(.enabled) }
                }
                Button("Refresh library") { app.refreshLibrary() }
            } header: { Text("Connected to") } footer: {
                if app.health?.transcoding != true { Text("Install ffmpeg on the server to stream at lower qualities.") }
            }
            if !app.inDecoy { ThisConnection() }
            if app.canManage {
                Section {
                    Toggle("Keep deleted songs from coming back", isOn: Binding(get: { app.settings.blockDeleted }, set: { v in app.updateSettings { $0.blockDeleted = v } }))
                } header: { Text("Deleting songs") } footer: {
                    Text("Turns that on for you whenever you delete a song, so downloads and synced folders don't add it again. You're still asked before anything is deleted.")
                }
            }
            if !app.inDecoy && app.me?.role == "admin" {
                Section {
                    if app.conn?.local != true {
                        NavigationLink("Linked devices") { LinkedDevicesView() }
                        NavigationLink("Connect away from home") { AwayView() }
                    }
                    NavigationLink("Music folders") { MusicFoldersView() }
                    NavigationLink("Backup copies") { BackupCopiesView() }
                } header: { Text("Manage this server") } footer: {
                    Text("Only people with an admin token see this.")
                }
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
