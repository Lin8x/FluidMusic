import SwiftUI

// Settings › Sync, when the music is on this device: sync with a computer,
// phone or tablet on the same network. No server, address or token. The words
// and the order are the ones in the computer app (NearbySync.tsx).

struct NearbySync: View {
    @Environment(AppModel.self) private var app
    @Environment(SyncEngine.self) private var sync
    @Environment(\.scenePhase) private var phase
    /// On a new device, which has no profile to share yet and gets one from the other.
    var fresh = false
    var onChange: () -> Void = {}
    @State private var lan = LanBrowser()
    @State private var announcer = LanAnnouncer()
    @State private var asks: [LinkRequest] = []
    @State private var seen: Set<String> = []
    @State private var asked: Asked?
    @State private var busy = ""
    @State private var cancelled = false
    @State private var err = ""

    struct Asked: Identifiable {
        let device: NearbyDevice
        let digits: String
        var id: String { device.id }
    }

    private var near: Nearby { Nearby(app: app, sync: sync) }
    /// This device already is the one the others sync through.
    private var hub: Bool { app.syncServer?.own == true }
    private var apps: [NearbyDevice] { lan.found.filter(\.app) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if fresh {
                Text("On the device where you already use FluidMusic, open Settings › Sync, on the same network. Then choose it here.").foregroundStyle(.secondary)
            } else if hub {
                Text("To add another device, open Settings › Sync on it and choose “\(near.me)”.").foregroundStyle(.secondary)
            } else {
                Text("Get the same likes and playlists on your phone and computer.").foregroundStyle(.secondary)
                Step(n: 1, text: "Open FluidMusic on your other device, on the same Wi-Fi.")
                Step(n: 2, text: "There, open Settings › Sync.")
                Step(n: 3, text: "Tap its name when it shows up here.")
            }
            if !hub { list }
            if !err.isEmpty { Text(err).foregroundStyle(.red) }
        }
        .font(.subheadline)
        .task(id: app.conn?.url) { await show() }
        .onAppear { look() }
        // The library's own id is known a moment after it starts.
        .onChange(of: app.health?.id) { look() }
        .onChange(of: phase) { if phase == .active { look() } }
        .onDisappear {
            lan.stop()
            announcer.stop()
        }
        .sheet(item: $asked) { a in digits(a) }
        .sheet(item: Binding(get: { asked == nil ? asks.first : nil }, set: { _ in })) { r in
            NearbyApprove(request: r, near: near) {
                seen.insert(r.id)
                asks.removeAll { $0.id == r.id }
                onChange()
            }
        }
    }

    @ViewBuilder private var list: some View {
        HStack {
            Text("On this network").bold()
            Spacer()
            if lan.state == .searching { ProgressView() } else { Button("Look again") { look() }.buttonStyle(.borderless) }
        }
        ForEach(apps) { d in
            Button { ask(d) } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(d.name).font(.body.weight(.semibold)).foregroundStyle(.primary)
                    if !d.reachable {
                        Text("A firewall on “\(d.name)” blocks this device. Choose “\(near.me)” on “\(d.name)” instead.").font(.caption).foregroundStyle(.secondary)
                    } else {
                        Text(busy == d.id ? "Asking…" : "Tap to sync").font(.caption).foregroundStyle(.secondary)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 6).contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .disabled(!busy.isEmpty || !d.reachable)
        }
        if lan.state == .denied {
            Text("To find your devices, allow Local Network for FluidMusic in the Settings app.").foregroundStyle(.secondary)
        } else if apps.isEmpty {
            if lan.state == .searching {
                Text("Devices show up here in a few seconds.").foregroundStyle(.secondary)
            } else {
                Text("Nothing found yet. Check that both devices are on the same Wi-Fi, not a guest network, and that Settings › Sync is open on the other one.").foregroundStyle(.secondary)
            }
        }
        Text("This one shows up as “\(near.me)”.").font(.caption).foregroundStyle(.secondary)
    }

    private func digits(_ a: Asked) -> some View {
        NavigationStack {
            Form {
                Section {
                    Digits(digits: a.digits)
                    Text("If it does, choose “Yes, it’s the same” on “\(a.device.name)”. This one goes on by itself.")
                    Button("Cancel", role: .cancel) {
                        cancelled = true
                        Task { await near.cancel() }
                    }
                } header: { Text("Does “\(a.device.name)” show this number?").font(.headline).textCase(nil) }
            }
        }
        .presentationDetents([.medium])
        .interactiveDismissDisabled()
    }

    private func look() {
        if !hub { lan.start(ownId: app.health?.id ?? "") }
    }

    /// While this page is open, other devices can find this one.
    private func show() async {
        guard !fresh else { return }
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""
        while !Task.isCancelled {
            if let v = try? await near.visible(), !Task.isCancelled {
                announcer.show(v, name: near.me, version: version)
                asks = v.requests.filter { !seen.contains($0.id) }
            }
            try? await Task.sleep(for: .seconds(1.5))
        }
    }

    /// Goes on if the page is left, so the two sides can't end up half linked.
    private func ask(_ d: NearbyDevice) {
        err = ""
        busy = d.id
        cancelled = false
        let near = self.near, app = self.app
        Task {
            do {
                asked = Asked(device: d, digits: try await near.ask(d))
                let name = try await near.finish(fresh: fresh)
                app.showToast("Syncing with “\(name)”")
                onChange()
            } catch {
                if !cancelled { err = linkError(error) }
            }
            asked = nil
            busy = ""
        }
    }
}

private struct NearbyApprove: View {
    @Environment(AppModel.self) private var app
    let request: LinkRequest
    let near: Nearby
    let done: () -> Void
    @State private var busy = false
    @State private var err = ""

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("Check that it shows this number.")
                    Digits(digits: request.digits)
                    Text("Your likes, playlists and settings become the same on both. Nothing you have is lost.")
                        .font(.footnote).foregroundStyle(.secondary)
                    if !err.isEmpty { Text(err).foregroundStyle(.red) }
                    Button(busy ? "Linking…" : "Yes, it’s the same") { yes() }.disabled(busy)
                    Button("No, it’s different", role: .destructive) {
                        Task { await near.deny(request) }
                        done()
                    }
                    .disabled(busy)
                } header: { Text("Sync with “\(request.name)”?").font(.headline).textCase(nil) }
            }
        }
        .interactiveDismissDisabled()
    }

    private func yes() {
        busy = true
        err = ""
        Task {
            do {
                try await near.approve(request)
                app.showToast("Syncing with “\(request.name)”")
                done()
            } catch {
                err = linkError(error)
                busy = false
            }
        }
    }
}
