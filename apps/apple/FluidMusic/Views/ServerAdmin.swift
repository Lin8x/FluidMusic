import SwiftUI

// Server settings for admins: music folders (with a folder browser and Rescan
// now) and backup copies of the server (/api/targets). Only shown with an
// admin token, never in decoy mode.

private func when(_ secs: Int64) -> String {
    Date(timeIntervalSince1970: TimeInterval(secs)).formatted(date: .abbreviated, time: .shortened)
}

private func sizeText(_ bytes: Int64) -> String {
    ByteCountFormatter.string(fromByteCount: bytes, countStyle: .file)
}

// MARK: - Music folders

struct MusicFoldersView: View {
    @Environment(AppModel.self) private var app
    @State private var folders: [LibraryFolder] = []
    @State private var watching: Bool?
    @State private var loaded = false
    @State private var err = ""
    @State private var browsing = false
    @State private var scanning = false
    @State private var removing: LibraryFolder?

    var body: some View {
        Form {
            Section {
                if !loaded { ProgressView() }
                if loaded && folders.isEmpty { Text("No music folders yet.").foregroundStyle(.secondary) }
                ForEach(folders) { f in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(f.path).font(.body.monospaced()).lineLimit(2)
                        Text([
                            "\(f.songs) songs",
                            f.exists ? nil : "Missing on the server",
                            f.exists && !f.writable ? "Read only" : nil,
                            f.from_config ? "From the config file" : nil,
                        ].compactMap { $0 }.joined(separator: " · "))
                        .font(.caption).foregroundStyle(f.exists ? Color.secondary : Color.red)
                    }
                    .swipeActions {
                        if !f.from_config {
                            Button("Remove", role: .destructive) { removing = f }
                        }
                    }
                    .contextMenu {
                        if !f.from_config { Button("Remove from library", role: .destructive) { removing = f } }
                    }
                }
                Button("Add a folder") { browsing = true }
            } header: { Text("Music folders") } footer: {
                Text("Folders on your server that FluidMusic reads music from." +
                     (watching == true ? " New and changed files show up on their own." : "") +
                     " Removing a folder only takes its songs out of the library; the files are never touched.")
            }
            Section {
                Button(scanning ? "Scanning…" : "Rescan now") { rescan() }.disabled(scanning)
            } footer: { Text("Reads every music folder again and picks up new, changed and removed files.") }
            if !err.isEmpty { Section { Text(err).foregroundStyle(.red) } }
        }
        .navigationTitle("Music folders")
        .task { await load() }
        .refreshable { await load() }
        .sheet(isPresented: $browsing) {
            FolderBrowser { path in
                browsing = false
                Task { await add(path) }
            }
        }
        .confirmationDialog("Remove this folder from the library?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
                            titleVisibility: .visible, presenting: removing) { f in
            Button("Remove \(f.songs) songs from the library", role: .destructive) { Task { await remove(f) } }
        } message: { _ in
            Text("The files stay on the server. Add the folder again to bring them back.")
        }
    }

    private func load() async {
        guard let a = app.api else { return }
        do {
            let r = try await a.libraries()
            folders = r.libraries
            watching = r.watching
            err = ""
        } catch {
            err = (error as? ApiError)?.message ?? "Couldn’t load the music folders."
        }
        loaded = true
    }

    private func add(_ path: String) async {
        guard let a = app.api else { return }
        do {
            try await a.addLibrary(path)
            app.showToast("Added \(path). Scanning it now.")
            await load()
            // Songs show up as the scan goes; refresh the library a little later.
            try? await Task.sleep(nanoseconds: 5_000_000_000)
            app.refreshLibrary()
            await load()
        } catch {
            err = (error as? ApiError)?.message ?? "Couldn’t add that folder."
        }
    }

    private func remove(_ f: LibraryFolder) async {
        guard let a = app.api else { return }
        do {
            let r = try await a.removeLibrary(f.path)
            app.showToast("Removed \(r.removed_songs ?? f.songs) songs from the library. The files weren’t touched.")
            app.refreshLibrary()
            await load()
        } catch {
            err = (error as? ApiError)?.message ?? "Couldn’t remove that folder."
        }
    }

    private func rescan() {
        guard let a = app.api else { return }
        scanning = true
        Task {
            defer { scanning = false }
            do {
                let r = try await a.scan()
                let added = r.libraries.reduce(0) { $0 + $1.added }
                let updated = r.libraries.reduce(0) { $0 + $1.updated }
                let removed = r.libraries.reduce(0) { $0 + $1.removed }
                app.showToast("Scan done: \(added) added, \(updated) updated, \(removed) removed")
                app.refreshLibrary()
                await load()
            } catch {
                err = (error as? ApiError)?.message ?? "The scan didn’t finish."
            }
        }
    }
}

/// Folders on the server, for picking one.
struct FolderBrowser: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    var title = "Choose a folder"
    var action = "Add this folder"
    let onPick: (String) -> Void
    @State private var listing: FsListing?
    @State private var path: String?
    @State private var err = ""
    @State private var typed = ""

    var body: some View {
        NavigationStack {
            List {
                if let l = listing {
                    Section {
                        Text(l.path).font(.body.monospaced())
                        if let parent = l.parent {
                            Button { path = parent } label: { Label("Up one folder", systemImage: "arrow.turn.left.up") }
                        }
                    }
                    Section {
                        if l.folders.isEmpty { Text("No folders inside.").foregroundStyle(.secondary) }
                        ForEach(l.folders) { d in
                            Button { path = d.path } label: {
                                HStack {
                                    Image(systemName: "folder")
                                    Text(d.name)
                                    Spacer()
                                    if d.songs > 0 { Text("\(d.songs) songs").font(.caption).foregroundStyle(.secondary) }
                                    Image(systemName: "chevron.right").font(.caption).foregroundStyle(.secondary)
                                }
                            }
                            .buttonStyle(.plain)
                        }
                    }
                } else if err.isEmpty {
                    ProgressView()
                }
                if !err.isEmpty { Text(err).foregroundStyle(.red) }
                Section {
                    TextField("/music", text: $typed).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .font(.body.monospaced())
                        .onSubmit { if !typed.isEmpty { path = typed } }
                } header: { Text("Or type a full path") }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(action) { if let p = listing?.path { onPick(p) } }.disabled(listing == nil)
                }
            }
            .task(id: path ?? "") {
                guard let a = app.api else { return }
                do {
                    listing = try await a.browse(path)
                    err = ""
                } catch {
                    err = (error as? ApiError)?.message ?? "Couldn’t open that folder."
                }
            }
        }
    }
}

// MARK: - Backup copies

struct BackupCopiesView: View {
    @Environment(AppModel.self) private var app
    @State private var targets: [BackupTarget] = []
    @State private var loaded = false
    @State private var err = ""
    @State private var editing: BackupTarget?
    @State private var adding = false
    @State private var running: String?
    @State private var deleting: BackupTarget?

    var body: some View {
        Form {
            Section {
                if !loaded { ProgressView() }
                if loaded && targets.isEmpty { Text("No backup copies yet.").foregroundStyle(.secondary) }
                ForEach(targets) { t in row(t) }
                Button("Add a destination") { adding = true }
            } header: { Text("Destinations") } footer: {
                Text("Copies of the server’s data (library database, settings, synced profiles and backups) to a folder or USB drive on the server, S3 storage, WebDAV or SFTP. Copies are encrypted with their own password.")
            }
            if !err.isEmpty { Section { Text(err).foregroundStyle(.red) } }
        }
        .navigationTitle("Backup copies")
        .task { await load() }
        .refreshable { await load() }
        .sheet(isPresented: $adding) { TargetForm(existing: nil) { await load() } }
        .sheet(item: $editing) { t in TargetForm(existing: t) { await load() } }
        .confirmationDialog("Delete this destination?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                            titleVisibility: .visible, presenting: deleting) { t in
            Button("Delete \(t.name)", role: .destructive) { Task { await delete(t) } }
        } message: { _ in
            Text("Copies already made there stay where they are.")
        }
    }

    private func row(_ t: BackupTarget) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(t.name).font(.headline)
                Spacer()
                Text(t.kind).font(.caption.bold()).foregroundStyle(.secondary)
            }
            Text(t.dest.summary).font(.caption.monospaced()).foregroundStyle(.secondary).lineLimit(1)
            Text(scheduleText(t.schedule) + (t.encrypted ? " · Encrypted" : " · Not encrypted")).font(.caption)
                .foregroundStyle(t.encrypted ? Color.secondary : Color.orange)
            if let last = t.history.first {
                Text((last.ok ? "Last copy: " : "Last try failed: ") + when(last.at) + (last.note.isEmpty ? "" : " · \(last.note)")
                     + (last.ok && (last.size ?? 0) > 0 ? " · \(sizeText(last.size ?? 0))" : ""))
                    .font(.caption).foregroundStyle(last.ok ? Color.secondary : Color.red)
            }
            if let n = t.next { Text("Next: \(when(n))").font(.caption).foregroundStyle(.secondary) }
            HStack {
                Button(running == t.id ? "Copying…" : "Copy now") { copyNow(t) }.disabled(running != nil)
                Spacer()
                Button("Edit") { editing = t }
                Button("Delete", role: .destructive) { deleting = t }
            }
            .buttonStyle(.borderless)
            .font(.subheadline.bold())
        }
        .padding(.vertical, 4)
    }

    private func load() async {
        guard let a = app.api else { return }
        do {
            targets = try await a.targets()
            err = ""
        } catch {
            err = (error as? ApiError)?.message ?? "Couldn’t load the destinations."
        }
        loaded = true
    }

    private func copyNow(_ t: BackupTarget) {
        guard let a = app.api else { return }
        running = t.id
        Task {
            defer { running = nil }
            do {
                let r = try await a.runTarget(t.id)
                app.showToast(r.ok ? "Copied to \(t.name)" + (r.note.isEmpty ? "" : ": \(r.note)") : "Copy failed: \(r.note)")
            } catch {
                app.showToast("Copy failed: \((error as? ApiError)?.message ?? "the server didn’t answer")")
            }
            await load()
        }
    }

    private func delete(_ t: BackupTarget) async {
        guard let a = app.api else { return }
        do {
            try await a.deleteTarget(t.id)
            app.showToast("Deleted \(t.name)")
        } catch {
            err = (error as? ApiError)?.message ?? "Couldn’t delete it."
        }
        await load()
    }
}

func scheduleText(_ s: String) -> String {
    switch s {
    case "hourly": return "Every hour"
    case "daily": return "Every day at 3:30 (server time, UTC)"
    case "weekly": return "Every Sunday at 3:30 (UTC)"
    case "manual": return "Only when you press Copy now"
    default: return "Custom: \(s) (UTC)"
    }
}

/// Add or edit a destination. Secrets come back blank from the server; leaving
/// them blank keeps the stored ones.
struct TargetForm: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let existing: BackupTarget?
    let onDone: () async -> Void

    @State private var name = ""
    @State private var dest = TargetDest(kind: "folder")
    @State private var preset = "s3"
    @State private var schedule = "daily"
    @State private var cron = ""
    @State private var retention = TargetRetention()
    @State private var encrypt = true
    @State private var password = ""
    @State private var portText = "22"
    @State private var err = ""
    @State private var busy = false
    @State private var testNote = ""
    @State private var picking = false
    @State private var started = false

    private var editing: Bool { existing != nil }

    private func text(_ kp: WritableKeyPath<TargetDest, String?>) -> Binding<String> {
        Binding(get: { dest[keyPath: kp] ?? "" }, set: { dest[keyPath: kp] = $0 })
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Name, e.g. USB drive", text: $name)
                    Picker("Kind", selection: $dest.kind) {
                        Text("Folder or drive").tag("folder")
                        Text("S3 storage").tag("s3")
                        Text("WebDAV or Nextcloud").tag("webdav")
                        Text("SFTP").tag("sftp")
                    }
                    .disabled(editing)
                }
                kindFields
                Section {
                    Picker("When", selection: $schedule) {
                        Text("Every hour").tag("hourly")
                        Text("Every day").tag("daily")
                        Text("Every week").tag("weekly")
                        Text("Only when I press Copy now").tag("manual")
                        Text("Custom (cron)").tag("custom")
                    }
                    if schedule == "custom" {
                        TextField("30 3 * * *", text: $cron).font(.body.monospaced()).textInputAutocapitalization(.never).autocorrectionDisabled()
                    }
                } header: { Text("Schedule") } footer: {
                    Text(schedule == "custom" ? "Minute, hour, day, month, weekday, in the server’s time (UTC)." : "Times are the server’s (UTC). A copy is skipped when nothing changed.")
                }
                Section {
                    Stepper("Keep the last \(retention.last)", value: $retention.last, in: 1...100)
                    Stepper("Daily copies: \(retention.daily)", value: $retention.daily, in: 0...365)
                    Stepper("Weekly copies: \(retention.weekly)", value: $retention.weekly, in: 0...104)
                    Stepper("Monthly copies: \(retention.monthly)", value: $retention.monthly, in: 0...120)
                } header: { Text("Copies to keep") } footer: { Text("A copy stays if any of these keeps it. Older copies are deleted.") }
                Section {
                    Toggle("Encrypt copies", isOn: $encrypt)
                    if encrypt {
                        SecureField(editing && existing?.encrypted == true ? "Backup password (blank keeps it)" : "Backup password, 8 to 64 characters", text: $password)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                    }
                } header: { Text("Encryption") } footer: {
                    Text(encrypt ? "You need this password to restore. Keep it somewhere safe: nobody can recover it." : "Anyone who can read the destination can read the copies.")
                }
                Section {
                    Button(busy ? "Testing…" : "Test") { Task { await test() } }.disabled(busy)
                    if !testNote.isEmpty { Text(testNote).foregroundStyle(.green) }
                    if !err.isEmpty { Text(err).foregroundStyle(.red) }
                }
            }
            .navigationTitle(editing ? "Edit destination" : "Add a destination")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button(busy ? "Saving…" : "Save") { Task { await save() } }.disabled(busy) }
            }
            .sheet(isPresented: $picking) {
                FolderBrowser(title: "Backup folder", action: "Use this folder") { p in
                    dest.path = p
                    picking = false
                }
            }
            .onAppear(perform: start)
        }
    }

    @ViewBuilder private var kindFields: some View {
        switch dest.kind {
        case "s3":
            let p = S3_PRESETS.first { $0.id == preset } ?? S3_PRESETS[0]
            Section {
                Picker("Service", selection: $preset) {
                    ForEach(S3_PRESETS) { Text($0.name).tag($0.id) }
                }
                .onChange(of: preset) { _, id in
                    guard let np = S3_PRESETS.first(where: { $0.id == id }) else { return }
                    dest.endpoint = np.endpoint
                    dest.region = np.region
                    dest.path_style = np.pathStyle
                }
                TextField("Endpoint", text: text(\.endpoint)).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                TextField("Region", text: text(\.region)).textInputAutocapitalization(.never).autocorrectionDisabled()
                TextField("Bucket", text: text(\.bucket)).textInputAutocapitalization(.never).autocorrectionDisabled()
                TextField("Folder in the bucket (optional)", text: text(\.prefix)).textInputAutocapitalization(.never).autocorrectionDisabled()
                TextField(p.keyLabel, text: text(\.access_key)).textInputAutocapitalization(.never).autocorrectionDisabled()
                SecureField(editing ? "\(p.secretLabel) (blank keeps it)" : p.secretLabel, text: text(\.secret_key))
                Toggle("Path-style addresses", isOn: Binding(get: { dest.path_style ?? false }, set: { dest.path_style = $0 }))
            } header: { Text("S3 storage") } footer: { Text("Path-style is for MinIO and most self-hosted S3.") }
        case "webdav":
            Section {
                TextField("https://cloud.example.org/remote.php/dav/files/you/", text: text(\.url)).keyboardType(.URL)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                TextField("Username", text: text(\.username)).textInputAutocapitalization(.never).autocorrectionDisabled()
                SecureField(editing ? "App password (blank keeps it)" : "App password", text: text(\.password))
            } header: { Text("WebDAV or Nextcloud") }
        case "sftp":
            Section {
                TextField("Host, e.g. backup.example.org", text: text(\.host)).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                TextField("Port", text: $portText).keyboardType(.numberPad)
                TextField("Username", text: text(\.username)).textInputAutocapitalization(.never).autocorrectionDisabled()
                SecureField(editing ? "Password (blank keeps it)" : "Password", text: text(\.password))
                TextField(editing ? "Private key (blank keeps it)" : "Private key (optional, instead of a password)", text: text(\.private_key), axis: .vertical)
                    .font(.caption.monospaced()).lineLimit(1...6).textInputAutocapitalization(.never).autocorrectionDisabled()
                SecureField("Key passphrase (optional)", text: text(\.passphrase))
                TextField("Folder, e.g. /srv/backups/fluid", text: text(\.path)).textInputAutocapitalization(.never).autocorrectionDisabled()
                if let fp = dest.fingerprint, !fp.isEmpty {
                    Text("Server key: \(fp)").font(.caption.monospaced()).foregroundStyle(.secondary)
                }
            } header: { Text("SFTP") } footer: { Text("The server’s key is remembered on the first connection, so a different server can’t pretend to be it.") }
        default:
            Section {
                TextField("/backups", text: text(\.path)).font(.body.monospaced()).textInputAutocapitalization(.never).autocorrectionDisabled()
                Button("Choose a folder on the server") { picking = true }
            } header: { Text("Folder or drive") } footer: { Text("A folder on the server, or a USB drive mounted on it. Use a full path.") }
        }
    }

    private func start() {
        guard !started else { return }
        started = true
        guard let t = existing else {
            dest.endpoint = S3_PRESETS[0].endpoint
            dest.region = S3_PRESETS[0].region
            return
        }
        name = t.name
        dest = t.dest
        retention = t.retention
        encrypt = t.encrypted
        portText = String(t.dest.port ?? 22)
        if ["hourly", "daily", "weekly", "manual"].contains(t.schedule) {
            schedule = t.schedule
        } else {
            schedule = "custom"
            cron = t.schedule
        }
        if t.dest.kind == "s3" {
            preset = S3_PRESETS.first { $0.endpoint == t.dest.endpoint }?.id ?? "s3"
        }
    }

    private var built: TargetDest {
        var d = dest
        if d.kind == "sftp" { d.port = Int(portText.trimmingCharacters(in: .whitespaces)) ?? 22 }
        return d.cleaned
    }

    private func test() async {
        guard let a = app.api else { return }
        busy = true
        defer { busy = false }
        err = ""
        testNote = ""
        do {
            let r = try await a.testTarget(built)
            testNote = "It works." + ((r.fingerprint ?? "").isEmpty ? "" : " Server key: \(r.fingerprint ?? "")")
        } catch {
            err = (error as? ApiError)?.message ?? "The test didn’t work."
        }
    }

    private func save() async {
        guard let a = app.api else { return }
        let n = name.trimmingCharacters(in: .whitespaces)
        if n.isEmpty { err = "Name it first."; return }
        if encrypt && !(editing && existing?.encrypted == true && password.isEmpty) {
            let len = password.count
            if len < 8 || len > 64 { err = "The backup password must be 8 to 64 characters."; return }
        }
        let sched = schedule == "custom" ? cron.trimmingCharacters(in: .whitespaces) : schedule
        if sched.isEmpty { err = "Type a schedule, like 30 3 * * *."; return }
        let body = TargetBody(name: n, dest: built, schedule: sched, retention: retention, password: encrypt ? password : "", encrypt: encrypt)
        busy = true
        defer { busy = false }
        err = ""
        do {
            if let t = existing {
                _ = try await a.updateTarget(t.id, body)
            } else {
                _ = try await a.createTarget(body)
            }
            app.showToast(editing ? "Saved \(n)" : "Added \(n). It was tested first.")
            await onDone()
            dismiss()
        } catch {
            err = (error as? ApiError)?.message ?? "Couldn’t save it."
        }
    }
}
