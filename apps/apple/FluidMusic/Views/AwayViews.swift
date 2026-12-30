import SwiftUI
import UIKit

// Settings › Server › Connect away from home. The order and the words are the
// ones in mockups/connections, the same as in the computer and Android apps.

private func count(_ n: Int, _ of: Int) -> some View {
    Text("Step \(n) of \(of)").font(.footnote).foregroundStyle(.secondary)
}

private struct Problem: View {
    let text: String

    var body: some View {
        if !text.isEmpty { Text(text).foregroundStyle(.red) }
    }
}

private struct Care: View {
    let text: String

    var body: some View {
        Label(text, systemImage: "exclamationmark.triangle").font(.subheadline).foregroundStyle(.orange)
    }
}

/// Opens a page in the browser.
private struct Out: View {
    let title: String
    let to: String

    var body: some View {
        if let url = URL(string: to) { Link(destination: url) { Label(title, systemImage: "arrow.up.right.square") } }
    }
}

private struct CopyRow: View {
    let label: String
    let value: String

    var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(label).font(.caption).foregroundStyle(.secondary)
                Text(value).font(.callout.monospaced()).textSelection(.enabled)
            }
            Spacer()
            Button("Copy") { UIPasteboard.general.string = value }.buttonStyle(.borderless)
        }
    }
}

private struct Choice: View {
    let on: Bool
    let title: String
    let sub: String
    let pick: () -> Void

    var body: some View {
        Button(action: pick) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).foregroundStyle(.primary)
                    Text(sub).font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                if on { Image(systemName: "checkmark") }
            }
        }
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// For whoever may manage this server.
struct AwayView: View {
    @Environment(AppModel.self) private var app
    @State private var st: AwayState?
    @State private var err = ""
    @State private var adding = false
    @State private var open: AwayWay?

    var body: some View {
        Form {
            if let st {
                Section {
                    ForEach(st.ways) { w in
                        Button { open = w } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(w.name).foregroundStyle(.primary)
                                Text(w.working == false ? w.problem ?? "Not working" : w.url).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                    Button(st.ways.isEmpty ? "Set up" : "Add another way to connect") { adding = true }
                } footer: {
                    Text(st.ways.isEmpty
                        ? "Not set up. Play your music and sync on any internet connection."
                        : "Your devices use your home network when they can, and switch by themselves.")
                }
            }
            if !err.isEmpty { Section { Problem(text: err) } }
        }
        .navigationTitle("Connect away from home")
        .task { await load() }
        .refreshable { await load() }
        .sheet(isPresented: $adding, onDismiss: { Task { await load() } }) { NavigationStack { ConnectAway() } }
        .sheet(item: $open, onDismiss: { Task { await load() } }) { w in NavigationStack { AwayWayView(way: w) } }
    }

    private func load() async {
        guard let api = app.api else { return }
        do {
            st = try await api.away()
            err = ""
        } catch {
            switch (error as? ApiError)?.status {
            case 404: err = "Your server is too old for this. Update it first."
            case 403: err = "You can only change this from your home network, or from a linked device with the full app."
            default: err = linkError(error)
            }
        }
    }
}

private struct AwayWayView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let way: AwayWay
    @State private var rows: [LinkTest]?
    @State private var off = false
    @State private var left: AwayLeft?
    @State private var sure = false
    @State private var busy = false
    @State private var err = ""

    var body: some View {
        Form {
            if off {
                Section {
                    if let left {
                        Text("In Cloudflare these do nothing now. You can delete them:")
                        Text("The tunnel “\(left.tunnel)”")
                        Text("The address \(left.address)")
                        if left.gate { Text("The security rule “FluidMusic: only linked devices”") }
                    } else {
                        Text("Your devices no longer use that address.")
                    }
                } header: { Text("\(way.name) is off").textCase(nil) }
            } else {
                Section {
                    CopyRow(label: "Address", value: way.url)
                    Problem(text: way.problem ?? "")
                    Problem(text: err)
                }
                Section {
                    if let rows { TestRows(rows: rows) }
                    Button(busy ? "Testing…" : "Test") { act { rows = try await $0.awayTest(way.kind, patient: false) } }.disabled(busy)
                }
                Section {
                    Button("Turn off", role: .destructive) { sure = true }.disabled(busy)
                } footer: { Text("Devices away from home can’t reach this server this way any more. At home nothing changes.") }
            }
        }
        .navigationTitle(way.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        .confirmationDialog("Turn off \(way.name)?", isPresented: $sure, titleVisibility: .visible) {
            Button("Turn off", role: .destructive) {
                act {
                    left = try await $0.awayOff(way.kind)
                    off = true
                }
            }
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
}

/// The whole guide.
private struct ConnectAway: View {
    private enum Page { case start, methods, easy, done, method(AwayMethod) }

    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var guide: AwayGuide?
    @State private var st: AwayState?
    @State private var page = Page.start
    @State private var pick = "cloudflare"
    @State private var err = ""

    var body: some View {
        Form { content }
            .navigationTitle("Connect away from home")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { close() } } }
            .task { await load() }
    }

    @ViewBuilder private var content: some View {
        if let guide, let st {
            switch page {
            case .start: ProgressView()
            case .methods: methods(guide, st)
            case .easy: EasyAway(guide: guide, onOther: { page = .methods }, onDone: { page = .done })
            case let .method(m): ByHand(method: m, onBack: { page = .methods }, onDone: { page = .done })
            case .done:
                Section {
                    Text("Your linked devices know already. You don’t need to change anything on them.")
                    Button("Done") { dismiss() }
                } header: { Text("You can now use FluidMusic anywhere").font(.headline).textCase(nil) }
            }
        } else {
            Section {
                if err.isEmpty { ProgressView() }
                Problem(text: err)
            }
        }
    }

    @ViewBuilder private func methods(_ g: AwayGuide, _ st: AwayState) -> some View {
        Section {
            ForEach(g.methods.filter { $0.id != "cloudflare" || st.no_easy == nil }) { m in
                Choice(on: m.id == pick, title: [m.name, m.tag].compactMap { $0 }.joined(separator: " · "), sub: m.line) { pick = m.id }
            }
        } header: { Text("Choose how to connect").font(.headline).textCase(nil) } footer: {
            if let why = st.no_easy { Text("The easy Cloudflare setup can’t run here. \(why)") }
        }
        Section {
            Button("Continue") {
                if pick == "home" { dismiss() }
                else if pick == "cloudflare" { page = .easy }
                else if let m = g.methods.first(where: { $0.id == pick }) { page = .method(m) }
            }
        }
    }

    private func load() async {
        guard let api = app.api, guide == nil else { return }
        err = await trying {
            let s = try await api.away()
            guide = try await api.awayGuide()
            st = s
            if s.no_easy != nil { pick = "cfmanual" }
            // Straight to the easy setup, unless it can't run or something is set up already.
            page = AwayEasy.kept != nil || (s.no_easy == nil && s.ways.isEmpty) ? .easy : .methods
        }
    }

    private func close() {
        // The server forgets the setup token now, not in an hour.
        if let kept = AwayEasy.kept, kept.step != .making, let api = app.api { Task { try? await api.awayForget() } }
        AwayEasy.kept = nil
        dismiss()
    }
}

private struct ByHand: View {
    @Environment(AppModel.self) private var app
    let method: AwayMethod
    let onBack: () -> Void
    let onDone: () -> Void
    /// -1 is the overview; after the last step comes the address.
    @State private var n = -1
    @State private var url = ""
    @State private var busy = false
    @State private var err = ""

    private var steps: [AwayStep] { method.steps ?? [] }

    var body: some View {
        if n < 0 {
            Section {
                Text(method.line)
                if let w = method.warn { Care(text: w) }
                LabeledContent("You need", value: method.need)
                LabeledContent("Takes", value: method.time)
            } header: { Text(method.name).font(.headline).textCase(nil) }
            Section {
                Problem(text: err)
                Button("Start") {
                    act {
                        // A tunnel or proxy needs the server's remote listener; a VPN doesn't.
                        if method.kind != "vpn" { try await $0.awayReady() }
                        n = 0
                    }
                }
                .disabled(busy)
                Button("Back", action: onBack)
            }
        } else if n < steps.count {
            let s = steps[n]
            Section {
                count(n + 1, steps.count + 1)
                Text(s.text)
                ForEach(Array((s.copy ?? []).enumerated()), id: \.offset) { _, c in
                    if c.count == 2 { CopyRow(label: c[0], value: c[1]) }
                }
                if let o = s.open, o.count == 2 { Out(title: o[0], to: o[1]) }
            } header: { Text(s.title).font(.headline).textCase(nil) } footer: { Text(s.why ?? "") }
            Section {
                Button("Next") { n += 1 }
                Button("Back") { n -= 1 }
            }
        } else {
            Section {
                count(n + 1, steps.count + 1)
                TextField(method.address ?? "", text: $url)
                    .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                    .accessibilityLabel("Address")
                Problem(text: err)
            } header: { Text("Give FluidMusic the address").font(.headline).textCase(nil) } footer: {
                Text("It’s added once your server answers there.")
            }
            Section {
                Button(busy ? "Checking…" : "Check and add") {
                    act {
                        try await $0.awayAdd(method.kind ?? "", url: url.trimmingCharacters(in: .whitespaces))
                        onDone()
                    }
                }
                .disabled(busy || url.trimmingCharacters(in: .whitespaces).isEmpty)
                Button("Back") { n -= 1 }
            }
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
}

/// Cloudflare, with a one-time setup token.
private struct EasyAway: View {
    @Environment(AppModel.self) private var app
    let guide: AwayGuide
    let onOther: () -> Void
    let onDone: () -> Void
    @State private var e = AwayEasy.kept ?? AwayEasy()
    @State private var secret = ""
    @State private var tooMuch = false
    @State private var busy = false
    @State private var err = ""
    @State private var job: AwayJob?
    @State private var rows: [LinkTest]?

    var body: some View {
        Group { page }.onAppear { AwayEasy.kept = e }
    }

    @ViewBuilder private var page: some View {
        switch e.step {
        case .account: account
        case .create: create
        case .paste: paste
        case .domain: domain
        case .key: key
        case .list: list
        case .making: making
        case .test: test
        case .clean: clean
        }
    }

    private func title(_ s: String) -> some View { Text(s).font(.headline).textCase(nil) }

    private func secretField(_ label: String) -> some View {
        SecureField(label, text: $secret).textInputAutocapitalization(.never).autocorrectionDisabled()
    }

    @ViewBuilder private var account: some View {
        Section {
            count(1, 4)
            Text(guide.easy[0].text)
            Out(title: "Open Cloudflare", to: guide.links.account)
        } header: { title(guide.easy[0].title) } footer: { Text(guide.easy[0].why ?? "") }
        Section {
            Button("My passkey is on") { go(.create) }
            Button("More options") { finish(onOther) }
        }
    }

    @ViewBuilder private var create: some View {
        Section {
            count(2, 4)
            Text(guide.easy[1].text)
            ForEach(guide.token, id: \.what) { b in
                Label {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(b.what)
                        Text(b.name).font(.caption).foregroundStyle(.secondary)
                    }
                } icon: { Image(systemName: "checkmark").foregroundStyle(.green) }
            }
            Out(title: "Open the token page", to: guide.links.setup)
        } header: { title(guide.easy[1].title) } footer: { Text(guide.easy[1].why ?? "") }
        Section { Button("I copied it") { go(.paste) } }
    }

    @ViewBuilder private var paste: some View {
        Section {
            count(3, 4)
            secretField("Setup token")
            Problem(text: err)
            if !err.isEmpty { Out(title: "Make a new token", to: guide.links.setup) }
        } header: { title("Paste your setup token") } footer: { Text("It’s only used for this setup. Your server never writes it down.") }
        Section {
            Button(busy ? "Checking…" : "Continue") {
                act {
                    let r = try await $0.awayToken(secret.trimmingCharacters(in: .whitespacesAndNewlines))
                    e.domains = r.domains
                    e.domain = r.domains.first ?? ""
                    e.more = r.more
                    go(.domain)
                }
            }
            .disabled(busy || secret.isEmpty)
        }
    }

    @ViewBuilder private var domain: some View {
        Section {
            count(3, 4)
            if e.more { Care(text: "This token can do more than it needs to. It works, but be sure to delete it at the end.") }
            ForEach(e.domains, id: \.self) { d in
                Choice(on: d == e.domain, title: d, sub: "Your apps will use music-api.\(d)") { e.domain = d }
            }
            Problem(text: err)
            if !err.isEmpty { Out(title: "Make a new token", to: guide.links.setup) }
        } header: { title("Which domain should it use?") }
        Section {
            Button(busy ? "Checking…" : "Continue") {
                act {
                    e.host = try await $0.awayDomain(e.domain)
                    go(.key)
                }
            }
            .disabled(busy)
            if !err.isEmpty { Button("Paste another token") { go(.paste) } }
        }
    }

    @ViewBuilder private var key: some View {
        Section {
            count(3, 4)
            Text("Create a small key that can only add and remove device passes. Pick only \(e.domain) on that page, then paste the key here.")
            Out(title: "Open the token page", to: guide.links.small)
            secretField("Device pass key").onChange(of: secret) { tooMuch = false }
            if tooMuch { Care(text: "This key can do more than it needs to. A smaller one is safer, because your server keeps it.") }
            Problem(text: err)
        } header: { title("Let your server manage device passes") } footer: {
            Text("Your server keeps it, encrypted, to give each device its own pass and to cut off a lost one.")
        }
        Section {
            Button(busy ? "Checking…" : tooMuch ? "Use it anyway" : "Continue") {
                let anyway = tooMuch
                act {
                    let more = try await $0.awayKey(e.domain, token: secret.trimmingCharacters(in: .whitespacesAndNewlines), anyway: anyway)
                    if more && !anyway {
                        tooMuch = true
                    } else {
                        e.gate = true
                        go(.list)
                    }
                }
            }
            .disabled(busy || secret.isEmpty)
            Button("Continue without a gate") {
                e.gate = false
                go(.list)
            }
        }
    }

    @ViewBuilder private var list: some View {
        Section {
            count(3, 4)
            LabeledContent("A tunnel called FluidMusic", value: "No open doors on your router")
            LabeledContent(e.host, value: "The address your apps use")
            if e.gate { LabeledContent("A gate on that address", value: "Only devices you linked get through") }
            else { LabeledContent("No gate", value: "Your server turns strangers away itself") }
            Problem(text: err)
        } header: { title("Here’s what we’ll add") } footer: { Text("Nothing else in your account is changed or deleted.") }
        Section {
            Button("Set it up") {
                act {
                    try await $0.awayStart(e.domain, host: e.host, gate: e.gate)
                    job = nil
                    go(.making)
                }
            }
            .disabled(busy)
        }
    }

    /// The setup itself worked; only the first connection is late.
    private var late: Bool { job?.problem != nil && job?.step == "connect" }
    private var failed: Bool { job?.problem != nil && !late }

    @ViewBuilder private var making: some View {
        Section {
            count(3, 4)
            ForEach(awayProgress(job, gate: e.gate), id: \.step) { l in
                Label { Text(name(l.step)) } icon: { mark(l.mark) }.accessibilityElement(children: .combine)
            }
            Problem(text: job?.problem ?? "")
        } header: { title(job?.done == true ? "All set up" : failed ? "That didn’t work" : "Setting it up…") } footer: {
            if failed { Text("Everything we added was taken back.") }
        }
        .task { await watch() }
        Section {
            if failed { Button("Try again") { go(.list) } }
            if job?.done == true || late {
                Button("Test it") {
                    go(.test)
                    runTest()
                }
            }
        }
    }

    private func name(_ step: String) -> String {
        switch step {
        case "tunnel": "A tunnel called FluidMusic"
        case "gate": "A gate on that address"
        case "address": e.host
        default: "Your server is connected"
        }
    }

    @ViewBuilder private func mark(_ m: AwayMark) -> some View {
        switch m {
        case .done: Image(systemName: "checkmark").foregroundStyle(.green).accessibilityLabel("Done")
        case .now: ProgressView()
        case .failed: Image(systemName: "xmark").foregroundStyle(.red).accessibilityLabel("Failed")
        case .waiting: Image(systemName: "minus").foregroundStyle(.secondary).accessibilityLabel("Not yet")
        }
    }

    @ViewBuilder private var test: some View {
        let good = rows.map { r in !r.isEmpty && r.allSatisfy { $0.ok == true } } ?? false
        Section {
            count(4, 4)
            if busy { ProgressView() }
            Problem(text: err)
            if let rows { TestRows(rows: rows) }
        } header: { title(busy ? "Testing…" : good ? "It works" : "Something needs fixing") } footer: {
            Text("This connects the way your phone does when you’re out. A new address can take a minute.")
        }
        if !busy {
            Section {
                Button(good ? "Continue" : "Fix it later") { go(.clean) }
                Button("Test again") { runTest() }
            }
        }
    }

    @ViewBuilder private var clean: some View {
        Section {
            count(4, 4)
            Text("We’re done with it, and your server forgets it. Delete it in Cloudflare too, so nobody can use it.")
            Out(title: "Open the token page", to: guide.links.tokens)
        } header: { title("Now delete the setup token") } footer: {
            if e.gate { Text("Your server keeps the separate, smaller key. It can only add and remove device passes. It’s encrypted and never shown.") }
        }
        Section {
            Button("I deleted it") { finish(onDone) }
            Button("I’ll do it later") { finish(onDone) }
        }
    }

    private func go(_ s: AwayEasy.Step) {
        err = ""
        secret = ""
        tooMuch = false
        e.step = s
        AwayEasy.kept = e
    }

    private func finish(_ then: () -> Void) {
        if let api = app.api { Task { try? await api.awayForget() } }
        AwayEasy.kept = nil
        then()
    }

    private func watch() async {
        guard let api = app.api else { return }
        while !Task.isCancelled {
            if let s = try? await api.away() { job = s.job }
            if job?.done == true || job?.problem != nil { return }
            try? await Task.sleep(for: .seconds(1))
        }
    }

    private func runTest() {
        rows = nil
        act { rows = try await $0.awayTest("cloudflare", patient: true) }
    }

    private func act(_ f: @escaping @MainActor (Api) async throws -> Void) {
        guard let api = app.api else { return }
        busy = true
        err = ""
        Task {
            var forgotten = false
            let said = await trying {
                do { try await f(api) } catch {
                    forgotten = (error as? ApiError)?.status == 410
                    throw error
                }
            }
            if forgotten { go(.paste) }
            err = said
            busy = false
        }
    }
}
