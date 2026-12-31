import SwiftUI

// Linking and the encrypted connection. The words and the order are the ones
// in mockups/connections, the same as in the computer and Android apps.

private func permission(_ p: String) -> String {
    switch p {
    case "full": "The full app"
    case "listen": "Browse and play"
    case "sync": "Sync data and backups"
    default: "Backups only"
    }
}

private func ago(_ at: Int64) -> String {
    Date(timeIntervalSince1970: TimeInterval(at)).formatted(.relative(presentation: .named))
}

struct Digits: View {
    let digits: String

    var body: some View {
        Text(digits).font(.system(size: 40, weight: .bold)).monospacedDigit()
            .frame(maxWidth: .infinity).padding(.vertical, 12)
    }
}

/// Runs `f` and returns what went wrong, or "" (also when "Confirm it's you" was cancelled).
@MainActor
func trying(_ f: () async throws -> Void) async -> String {
    do {
        try await f()
        return ""
    } catch {
        return (error as? ApiError)?.status == 428 ? "" : linkError(error)
    }
}

// MARK: - First connection

/// Address and code, then the number to compare.
struct LinkThisDevice: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    let onBack: () -> Void
    var onToken: (() -> Void)?
    @State private var address = ""
    @State private var code = ""
    @State private var digits = ""
    @State private var scanning = false
    @State private var err = ""
    @State private var busy = false
    @State private var lan = LanBrowser()

    var body: some View {
        Backdrop {
            if scanning {
                QrScanner { text in
                    scanning = false
                    go("", to: text)
                }
                FMButton(title: "Cancel") { scanning = false }
            } else if !digits.isEmpty {
                Text("Does the other screen show this number?").font(.title.bold()).multilineTextAlignment(.center)
                Digits(digits: digits)
                Text("If it does, choose “Yes, it’s the same” there. This screen goes on by itself.")
                    .font(.subheadline).multilineTextAlignment(.center).foregroundStyle(pal.muted)
            } else {
                Text("Link to a server").font(.title.bold()).multilineTextAlignment(.center)
                Text("On a device that’s connected already, open Settings › Server and choose “Link a device”. Then scan its QR code, or choose your server here.")
                    .font(.subheadline).multilineTextAlignment(.center).foregroundStyle(pal.muted)
                if QrScanner.hasCamera {
                    FMButton(title: busy ? "Connecting…" : "Scan the QR code", primary: true, enabled: !busy) {
                        err = ""
                        scanning = true
                    }
                }
                // From the list there's no code: someone still has to approve it.
                LanList(lan: lan, url: $address) { go("") }
                Text("Or type the address and code").font(.footnote).foregroundStyle(pal.muted)
                TextField("Address", text: $address)
                    .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                    .padding(.horizontal, 16).frame(height: 48).background(pal.ctl, in: RoundedRectangle(cornerRadius: 12))
                TextField("Code", text: $code)
                    .textInputAutocapitalization(.characters).autocorrectionDisabled()
                    .padding(.horizontal, 16).frame(height: 48).background(pal.ctl, in: RoundedRectangle(cornerRadius: 12))
                if !err.isEmpty { Text(err).foregroundStyle(.red) }
                FMButton(title: busy ? "Connecting…" : "Continue", primary: true, enabled: !busy && !address.isEmpty && !code.isEmpty) { go(code) }
            }
            FMButton(title: "Back", action: onBack)
            if let onToken, digits.isEmpty { QuietLink(title: "Use a token from an older server", action: onToken) }
        }
        .onAppear { lan.start() }
        .onDisappear { lan.stop() }
    }

    private func go(_ code: String, to scanned: String? = nil) {
        guard !busy else { return }
        busy = true
        err = ""
        let to = scanned ?? address.trimmingCharacters(in: .whitespaces)
        Task {
            do {
                digits = try await askLink(to, code: code).digits
                try await app.finishLink()
            } catch {
                digits = ""
                err = linkError(error)
            }
            busy = false
        }
    }
}

/// Says what other devices did away from home.
struct LinkNewsView: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        Form {
            Section {
                ForEach(Array(app.linkNews.enumerated()), id: \.offset) { _, n in
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(n.who) \(n.what)")
                        Text(ago(n.at)).font(.caption).foregroundStyle(.secondary)
                    }
                }
            } footer: { Text("If that wasn’t you, open Settings › Server › Linked devices and remove that device.") }
        }
        .navigationTitle("Done away from home")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { app.linkNews = [] } } }
    }
}

// MARK: - Linked devices

/// Settings › Server, for admins and linked devices with the full app.
struct LinkedDevicesView: View {
    @Environment(AppModel.self) private var app
    @State private var list: [LinkedDevice] = []
    @State private var err = ""
    @State private var mine = ""
    @State private var adding = false
    @State private var open: LinkedDevice?

    var body: some View {
        Form {
            Section {
                ForEach(list) { d in
                    Button { open = d } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(d.id == mine ? "\(d.name) · This device" : d.name).foregroundStyle(.primary)
                            Text([permission(d.permission), d.last_seen.map { "last seen \(ago($0))" }].compactMap { $0 }.joined(separator: " · "))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
                Button("Link a device") { adding = true }
            } footer: { Text("Each one has its own key. Remove one at any time and only that one stops working.") }
            if !err.isEmpty { Section { Text(err).foregroundStyle(.red) } }
        }
        .navigationTitle("Linked devices")
        .task { await load() }
        .refreshable { await load() }
        .sheet(isPresented: $adding, onDismiss: { Task { await load() } }) { NavigationStack { LinkADevice() } }
        .sheet(item: $open, onDismiss: { Task { await load() } }) { d in NavigationStack { LinkedDeviceView(device: d, mine: d.id == mine) } }
    }

    private func load() async {
        guard let api = app.api else { return }
        do {
            list = try await api.linkedDevices()
            err = ""
        } catch {
            switch (error as? ApiError)?.status {
            case 404: err = "Your server is too old for this. Update it first."
            case 403: err = "You can only manage linked devices from your home network, or from a linked device with the full app."
            default: err = linkError(error)
            }
        }
        if api.conn.linked == true { mine = (try? await api.connection().device) ?? "" }
    }
}

/// Shows a code, then asks to approve the device that used it.
private struct LinkADevice: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    private enum Step { case start, done, no }
    @State private var step = Step.start
    @State private var code: LinkCode?
    @State private var asks: LinkRequest?
    @State private var busy = false
    @State private var err = ""

    private var title: String {
        if let asks {
            switch step {
            case .start: return "Link “\(asks.name)”?"
            case .done: return "“\(asks.name)” is linked"
            case .no: return "Nothing was linked"
            }
        }
        return code == nil ? "Open FluidMusic on the new device" : "Type this on the new device"
    }

    var body: some View {
        Form {
            Section { content } header: { Text(title).font(.headline).textCase(nil) }
            if !err.isEmpty { Section { Text(err).foregroundStyle(.red) } }
        }
        .navigationTitle("Link a device")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        .task(id: code?.code) { await look() }
    }

    @ViewBuilder private var content: some View {
        if let a = asks {
            switch step {
            case .start:
                Text("Check that it shows this number.")
                Digits(digits: a.digits)
                Text("It may use: \(permission(a.wants))").foregroundStyle(.secondary)
                Button("Yes, it’s the same") { act { try await $0.approveLink(a.id, permission: a.wants); step = .done } }.disabled(busy)
                Button("No, it’s different", role: .destructive) { act { try await $0.denyLink(a.id); step = .no } }.disabled(busy)
            case .done:
                Text(permission(a.wants))
                Button("Done") { dismiss() }
            case .no:
                Text("A different number can mean that something on the network got in between. Start again with a new code.")
                Button("Start again") {
                    asks = nil
                    code = nil
                    step = .start
                }
            }
        } else if let c = code {
            Text("At home, choose this server in its list. If it isn’t there, type this:")
            if let address = c.addresses.first ?? (app.conn?.linked == true ? nil : app.conn?.url) {
                LabeledContent("Address") { Text(address).textSelection(.enabled) }
            } else {
                Text("For the address, use the one your server has at home, for example 192.168.1.20:8920.")
            }
            LabeledContent("Code") { Text(c.code).font(.title2.bold().monospaced()).textSelection(.enabled) }
            Text("Works once, for 10 minutes.").font(.footnote).foregroundStyle(.secondary)
            if let rows = c.qr_rows, !rows.isEmpty { DisclosureGroup("Show it as a QR code") { QrCode(rows: rows) } }
            HStack {
                ProgressView()
                Text("Waiting for the new device…").foregroundStyle(.secondary)
            }
        } else {
            Text("Choose “Link to a server” there. Then show it this code.")
            Button("Show the code") { act { code = try await $0.newLinkCode() } }.disabled(busy)
        }
    }

    private func act(_ f: @escaping @MainActor (Api) async throws -> Void) {
        guard let api = app.api else { return }
        busy = true
        Task {
            err = await trying { try await f(api) }
            busy = false
        }
    }

    /// While the code is up, looks for the device that used it.
    private func look() async {
        guard let c = code, let api = app.api else { return }
        let end = Date().addingTimeInterval(TimeInterval(c.seconds))
        var before: Set<String>?
        while asks == nil, !Task.isCancelled {
            if Date() > end {
                code = nil
                err = "That code ran out. Get a new one."
                return
            }
            if let now = try? await api.linkRequests() {
                let old = before ?? Set(now.map(\.id))
                before = old
                asks = newRequest(before: old, now: now)
            }
            try? await Task.sleep(for: .seconds(1.5))
        }
    }
}

private struct LinkedDeviceView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let device: LinkedDevice
    let mine: Bool
    @State private var name = ""
    @State private var gone = false
    @State private var err = ""

    private var route: String {
        switch device.route {
        case "home": "Home network"
        case "vpn": "VPN"
        case "public": "Away-from-home address"
        default: "Not yet"
        }
    }

    var body: some View {
        Form {
            if gone {
                Section {
                    Text("It can’t reach your server any more. You can undo this for 7 days.")
                    Button("Undo") {
                        act {
                            try await $0.restoreLinked(device.id)
                            app.showToast("It works again")
                            dismiss()
                        }
                    }
                } header: { Text("“\(device.name)” is cut off").textCase(nil) }
            } else {
                Section {
                    LabeledContent("Allowed to", value: permission(device.permission))
                    LabeledContent("Connected through", value: route)
                    LabeledContent("Key", value: device.key == "Security chip" ? "In its security chip" : "In a file on the device")
                    LabeledContent("Approved by", value: device.approved_by == "this server" ? "On the server, at home" : device.approved_by)
                    LabeledContent("Last seen", value: device.last_seen.map(ago) ?? "Not yet")
                }
                Section {
                    TextField("New name", text: $name)
                    Button("Rename") {
                        act {
                            try await $0.renameLinked(device.id, name: name.trimmingCharacters(in: .whitespaces))
                            dismiss()
                        }
                    }
                    .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty || name == device.name)
                }
                if !mine {
                    Section {
                        Button(["server", "script"].contains(device.kind) ? "Remove" : "I lost this device, or remove it", role: .destructive) {
                            act {
                                try await $0.removeLinked(device.id)
                                gone = true
                            }
                        }
                    }
                }
            }
            if !err.isEmpty { Section { Text(err).foregroundStyle(.red) } }
        }
        .navigationTitle(device.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        .onAppear { name = device.name }
    }

    private func act(_ f: @escaping @MainActor (Api) async throws -> Void) {
        guard let api = app.api else { return }
        Task { err = await trying { try await f(api) } }
    }
}

// MARK: - This device's own link

/// How this device reaches its server, or the offer to link it properly.
struct ThisConnection: View {
    @Environment(AppModel.self) private var app
    @State private var st: LinkConnection?
    @State private var busy = false
    @State private var err = ""

    var body: some View {
        if app.conn?.linked == true {
            Section {
                NavigationLink {
                    TestConnectionView()
                } label: {
                    LabeledContent("Test connection", value: st?.route ?? "Not connected right now")
                }
                Toggle("Never use a public address", isOn: Binding(get: { st?.never_public ?? false }, set: { v in
                    Task {
                        do { try await app.api?.setNeverPublic(v) } catch { app.showToast(linkError(error)) }
                        await load()
                    }
                }))
            } header: { Text("This device’s connection") } footer: {
                Text("Everything between this device and your server is encrypted, whatever carries it. If you never use a public address, this device needs your home network or a VPN.")
            }
            .task(id: app.conn?.url) { await load() }
        } else if app.conn?.local != true, app.me?.role == "admin", app.usingBackup == nil {
            // Only an admin's device may approve itself, on its main server.
            Section {
                Button(busy ? "Upgrading…" : "Upgrade security") { upgrade() }.disabled(busy)
                if !err.isEmpty { Text(err).foregroundStyle(.red) }
            } header: { Text("This device’s connection") } footer: {
                Text("Gives this device its own key and encrypts everything it sends. Downloads and settings stay.")
            }
        }
    }

    private func load() async { st = try? await app.api?.connection() }

    private func upgrade() {
        busy = true
        err = ""
        Task {
            do {
                try await upgradeLink(app)
                app.showToast("This device now has its own key")
            } catch {
                switch (error as? ApiError)?.status {
                case 404: err = "Your server is too old for this. Update it first."
                case 403: err = "Do this on your home network."
                default: err = linkError(error)
                }
            }
            busy = false
        }
    }
}

private struct TestConnectionView: View {
    @Environment(AppModel.self) private var app
    @State private var rows: [LinkTest]?
    @State private var err = ""

    private var title: String {
        guard let rows else { return err.isEmpty ? "Testing…" : "Something needs fixing" }
        return rows.contains { $0.what.hasPrefix("Connected through") } ? "It works" : "Something needs fixing"
    }

    var body: some View {
        Form {
            Section {
                if rows == nil && err.isEmpty { ProgressView() }
                if !err.isEmpty { Text(err).foregroundStyle(.red) }
                TestRows(rows: rows ?? [])
            } header: { Text(title).font(.headline).textCase(nil) }
            Section { Button("Test again") { Task { await run() } }.disabled(rows == nil && err.isEmpty) }
        }
        .navigationTitle("Test connection")
        .task { await run() }
    }

    private func run() async {
        rows = nil
        err = ""
        guard let api = app.api else { return }
        err = await trying { rows = try await api.testConnection() }
    }
}

/// The rows of a connection test.
struct TestRows: View {
    let rows: [LinkTest]

    var body: some View {
        ForEach(Array(rows.enumerated()), id: \.offset) { _, r in
            HStack(alignment: .top, spacing: 12) {
                mark(r.ok)
                VStack(alignment: .leading, spacing: 2) {
                    Text(r.what)
                    if !r.note.isEmpty { Text(r.note).font(.caption).foregroundStyle(.secondary) }
                }
            }
            .accessibilityElement(children: .combine)
        }
    }

    @ViewBuilder private func mark(_ ok: Bool?) -> some View {
        switch ok {
        case .some(true): Image(systemName: "checkmark").foregroundStyle(.green).accessibilityLabel("Works")
        case .some(false): Image(systemName: "xmark").foregroundStyle(.red).accessibilityLabel("Doesn’t work")
        case .none: Image(systemName: "minus").foregroundStyle(.secondary).accessibilityLabel("Not used")
        }
    }
}
