import SwiftUI
import UniformTypeIdentifiers

// Settings › Plugins: what's installed, the catalog, and plugins from a file.
// Your server runs them in a sandbox; only an admin can add or change them.

private struct PluginTile: View {
    let p: PluginView
    var size: CGFloat = 29

    var body: some View {
        Text(String(p.name.prefix(1)))
            .font(.system(size: size * 0.5, weight: .bold))
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(Color(hex: p.color), in: RoundedRectangle(cornerRadius: size * 0.24, style: .continuous))
    }
}

private struct StatusText: View {
    let p: PluginView

    var body: some View {
        let (text, st) = pluginStatus(p)
        Text(text).font(.footnote.weight(.semibold)).foregroundStyle(st == .on ? Color.green : st == .off ? Color.secondary : st == .stopped ? Color.red : Color.orange)
    }
}

private struct Perms: View {
    let p: PluginView

    var body: some View {
        let all = [pluginKindLabel(p.kind)] + p.perms + [p.reviewed ? "Comes with FluidMusic" : "From a file, not reviewed"]
        VStack(alignment: .leading, spacing: 4) {
            ForEach(all, id: \.self) { Label($0, systemImage: "checkmark.shield").font(.footnote).foregroundStyle(.secondary) }
        }
    }
}

/// Loads, changes and reloads the server's plugins.
@MainActor @Observable
final class PluginsStore {
    var list: PluginList?
    var error = ""

    func reload(_ app: AppModel) async {
        guard let a = app.api else { return }
        do {
            list = try await a.plugins()
            error = ""
        } catch {
            let e = error as? ApiError
            self.error = e?.status == 404 ? "Your server needs updating to use plugins." : e?.message ?? "Couldn’t load plugins."
        }
    }

    func act(_ app: AppModel, done: String? = nil, _ f: @escaping (Api) async throws -> Void) {
        guard let a = app.api else { return }
        Task {
            do {
                try await f(a)
                if let done { app.showToast(done) }
            } catch {
                app.showToast((error as? ApiError)?.message ?? "That didn’t work.")
            }
            await reload(app)
        }
    }
}

struct PluginsSettings: View {
    @Environment(AppModel.self) private var app
    @State private var store = PluginsStore()

    private var admin: Bool { app.conn?.local == true || app.me?.role == "admin" }

    var body: some View {
        Form {
            if app.inDecoy {
                Text("Plugins aren’t used in this mode.").foregroundStyle(.secondary)
            } else if let l = store.list {
                Section {
                    if l.installed.isEmpty { Text("No plugins yet.").foregroundStyle(.secondary) }
                    ForEach(l.installed) { p in
                        NavigationLink { PluginPage(id: p.id, store: store, admin: admin) } label: {
                            HStack(spacing: 12) {
                                PluginTile(p: p)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(p.name)
                                    Text(([pluginKindLabel(p.kind)] + p.perms).joined(separator: " · ")).font(.footnote).foregroundStyle(.secondary).lineLimit(2)
                                    StatusText(p: p)
                                }
                            }
                        }
                    }
                } footer: {
                    Text("Plugins add import tools, free music sources and lyrics sites. Your server runs them in a sandbox, each one can only reach the sites it lists, and every lookup is listed under Privacy." + (admin ? "" : " Only an admin of this server can add or change them."))
                }
                if admin {
                    Section {
                        NavigationLink("Browse plugins") { PluginCatalog(store: store) }
                        NavigationLink("Install from a file") { PluginFromFile(store: store) }
                    }
                }
            } else {
                Text(store.error.isEmpty ? "Loading plugins…" : store.error).foregroundStyle(.secondary)
            }
        }
        .navigationTitle("Plugins")
        .task { if !app.inDecoy { await store.reload(app) } }
    }
}

private struct PluginPage: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let id: String
    let store: PluginsStore
    let admin: Bool
    @State private var vals: [String: String] = [:]

    var body: some View {
        Form {
            if let p = store.list?.installed.first(where: { $0.id == id }) {
                Section {
                    HStack(spacing: 14) {
                        PluginTile(p: p, size: 44)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(p.name).font(.title3.bold())
                            Text(p.version + (p.by.isEmpty ? "" : " · by \(p.by)")).font(.footnote).foregroundStyle(.secondary)
                            StatusText(p: p)
                        }
                    }
                    Text(p.about).foregroundStyle(.secondary)
                    Perms(p: p)
                }
                Section {
                    Toggle("Use \(p.name)", isOn: Binding(get: { p.on }, set: { on in store.act(app) { try await $0.setPlugin(p.id, PluginChange(on: on)) } }))
                        .disabled(!admin)
                    if pluginStatus(p).1 == .stopped && admin {
                        Button("Try again") { store.act(app, done: "\(p.name) is on again") { try await $0.setPlugin(p.id, PluginChange(on: true)) } }
                    }
                } footer: { Text(admin ? "For everyone who uses this server." : "Only an admin of this server can change this.") }
                if !p.settings.isEmpty {
                    Section {
                        ForEach(p.settings) { f in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(f.label + (f.secret && f.set ? " (saved, type to replace)" : "")).font(.footnote).foregroundStyle(.secondary)
                                let b = Binding(get: { vals[f.key] ?? (f.secret ? "" : f.value ?? "") }, set: { vals[f.key] = $0 })
                                if f.secret { SecureField(f.label, text: b).disabled(!admin) } else { TextField(f.label, text: b).autocorrectionDisabled().disabled(!admin) }
                                if let h = f.help { Text(h).font(.caption).foregroundStyle(.secondary) }
                            }
                        }
                        if admin {
                            Button("Save") {
                                // Secrets left empty stay as they are.
                                let out = vals.filter { kv in !(p.settings.first { $0.key == kv.key }?.secret == true && kv.value.isEmpty) }
                                store.act(app, done: "Saved") { try await $0.setPlugin(p.id, PluginChange(settings: out)) }
                                vals = [:]
                            }
                            .disabled(vals.isEmpty)
                        }
                    } header: { Text("Settings") } footer: { Text("Kept on your server only.") }
                }
                if admin {
                    Section {
                        Button("Remove", role: .destructive) {
                            store.act(app, done: "\(p.name) removed") { try await $0.removePlugin(p.id) }
                            dismiss()
                        }
                    } footer: { Text(p.reviewed ? "You can add it back from Browse plugins." : "Deletes the plugin file from your server.") }
                }
            } else {
                Text("This plugin was removed.").foregroundStyle(.secondary)
            }
        }
        .navigationTitle(store.list?.installed.first { $0.id == id }?.name ?? "Plugin")
    }
}

private struct PluginCatalog: View {
    @Environment(AppModel.self) private var app
    let store: PluginsStore

    var body: some View {
        Form {
            Section {
                let cat = store.list?.catalog ?? []
                if cat.isEmpty { Text("You have them all.").foregroundStyle(.secondary) }
                ForEach(cat) { p in
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 12) {
                            PluginTile(p: p)
                            Text(p.name).font(.headline)
                            Spacer()
                            Button("Add") { store.act(app, done: "\(p.name) added") { try await $0.installPlugin(p.id) } }
                                .buttonStyle(.borderedProminent)
                        }
                        Text(p.about).font(.footnote).foregroundStyle(.secondary)
                        Perms(p: p)
                    }
                    .padding(.vertical, 4)
                }
            } footer: { Text("Plugins that come with FluidMusic. Each was reviewed, and works without an account.") }
        }
        .navigationTitle("Browse plugins")
    }
}

private struct PluginFromFile: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let store: PluginsStore
    @State private var picking = false
    @State private var busy = false
    @State private var err = ""
    @State private var file: (Data, PluginView)?

    var body: some View {
        Form {
            Section {
                Label {
                    Text("Only install plugins from people you trust. A plugin from a file hasn’t been reviewed. It runs in a sandbox on your server, can only reach the sites it lists, and is stopped if it runs too long, but it sees the searches, links and songs you give it.")
                } icon: { Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(.orange) }
                Button(busy ? "Reading…" : "Choose a .wasm file") { picking = true }.disabled(busy)
                if !err.isEmpty { Text(err).foregroundStyle(.red) }
            }
            if let f = file {
                let bytes = f.0, p = f.1
                Section {
                    HStack(spacing: 12) {
                        PluginTile(p: p, size: 40)
                        VStack(alignment: .leading) {
                            Text("Install \(p.name)?").font(.headline)
                            Text(p.version + (p.by.isEmpty ? "" : " · by \(p.by)")).font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                    Text(p.about).foregroundStyle(.secondary)
                    ForEach(p.perms, id: \.self) { Label($0, systemImage: "checkmark.shield") }
                    Button("Install") {
                        store.act(app, done: "\(p.name) installed") { _ = try await $0.pluginFile(bytes, confirm: true) }
                        dismiss()
                    }
                    Button("Cancel", role: .cancel) { file = nil }
                } header: { Text("It will be able to") }
            }
        }
        .navigationTitle("Install from a file")
        .fileImporter(isPresented: $picking, allowedContentTypes: [.item], allowsMultipleSelection: false) { res in
            if case let .success(urls) = res, let u = urls.first { read(u) } else { err = "That file couldn’t be opened." }
        }
    }

    private func read(_ u: URL) {
        err = ""
        file = nil
        let scoped = u.startAccessingSecurityScopedResource()
        defer { if scoped { u.stopAccessingSecurityScopedResource() } }
        guard let data = try? Data(contentsOf: u) else { err = "That file couldn’t be opened."; return }
        if data.count > 16 * 1024 * 1024 { err = "That file is too big for a plugin (more than 16 MB)."; return }
        guard let a = app.api else { return }
        busy = true
        Task {
            defer { busy = false }
            do {
                let r = try await a.pluginFile(data, confirm: false)
                file = (data, r.plugin)
            } catch {
                err = (error as? ApiError)?.message ?? "That isn’t a FluidMusic plugin."
            }
        }
    }
}
