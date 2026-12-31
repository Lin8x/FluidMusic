import Foundation
import FluidVault
import Network
import Observation

/// What this device heard announced on the network; the Rust code then checks it (server/src/nearby.rs).
struct LanHint: Codable, Equatable {
    var id: String
    var name: String
    var version: String
    var app: Bool
    var urls: [String]
}

/// A FluidMusic server or app on this network.
struct NearbyDevice: Codable, Identifiable, Equatable {
    let id: String
    let name: String
    let url: String
    let version: String
    /// Another FluidMusic app, not a server.
    let app: Bool
    /// False: it's there, but its firewall doesn't let this device in.
    let reachable: Bool
}

/// Finds FluidMusic servers and apps on the local network: Bonjour hears them
/// announce themselves as `_fluidmusic._tcp` (TXT: id, name, version, app),
/// and as some networks drop that, the Rust code also asks around. Needs
/// NSBonjourServices and NSLocalNetworkUsageDescription.
@MainActor
@Observable
final class LanBrowser {
    enum State: Equatable { case idle, searching, denied, failed }

    /// How many times it looks before waiting for "Look again".
    private static let rounds = 10

    var found: [NearbyDevice] = []
    var state: State = .idle

    @ObservationIgnored private var heard: [String: LanHint] = [:]
    @ObservationIgnored private var browser: NWBrowser?
    @ObservationIgnored private var search: Task<Void, Never>?
    @ObservationIgnored private var resolving: [String: NWConnection] = [:]

    /// `ownId`: this device's own library, which isn't listed.
    func start(ownId: String = "") {
        stop()
        state = .searching
        let params = NWParameters()
        params.includePeerToPeer = false
        let b = NWBrowser(for: .bonjourWithTXTRecord(type: "_fluidmusic._tcp", domain: nil), using: params)
        b.stateUpdateHandler = { [weak self] st in
            MainActor.assumeIsolated { self?.browserState(st) }
        }
        b.browseResultsChangedHandler = { [weak self] results, _ in
            MainActor.assumeIsolated { self?.update(results) }
        }
        browser = b
        b.start(queue: .main)
        search = Task { [weak self] in
            for _ in 0..<Self.rounds {
                guard let hints = self?.heard.values.map({ $0 }) else { return }
                let now = await Task.detached { () -> [NearbyDevice]? in
                    guard let json = try? JSONEncoder().encode(hints),
                          let r = try? findNearby(hints: String(decoding: json, as: UTF8.self), ownId: ownId) else { return nil }
                    return try? JSONDecoder().decode([NearbyDevice].self, from: Data(r.utf8))
                }.value
                if Task.isCancelled { return }
                if let now { self?.found = now }
                try? await Task.sleep(for: .seconds(2))
                if Task.isCancelled { return }
            }
            self?.stop()
        }
    }

    func stop() {
        search?.cancel()
        search = nil
        browser?.cancel()
        browser = nil
        for c in resolving.values {
            c.stateUpdateHandler = nil
            c.cancel()
        }
        resolving = [:]
        heard = [:]
        if state == .searching { state = .idle }
    }

    private func browserState(_ st: NWBrowser.State) {
        switch st {
        case let .failed(e), let .waiting(e):
            // Local Network access was turned off for FluidMusic in Settings.
            if case let .dns(code) = e, code == -65570 { state = .denied } else { state = .failed }
        case .ready:
            if browser != nil { state = .searching }
        default:
            break
        }
    }

    private func update(_ results: Set<NWBrowser.Result>) {
        for r in results {
            guard case let .service(name, _, _, _) = r.endpoint else { continue }
            var txt: [String: String] = [:]
            if case let .bonjour(record) = r.metadata { txt = record.dictionary }
            let h = Self.hint(txt, service: name)
            if heard[h.id] != nil || resolving[h.id] != nil { continue }
            resolve(r.endpoint, h, ipv4: true)
        }
    }

    nonisolated static func hint(_ txt: [String: String], service: String) -> LanHint {
        func t(_ k: String) -> String? { txt[k].flatMap { $0.isEmpty ? nil : $0 } }
        return LanHint(id: t("id") ?? service, name: t("name") ?? "FluidMusic", version: t("version") ?? "", app: t("app") == "1", urls: [])
    }

    /// Connects briefly to learn the address and port, then hangs up. One that
    /// can't be reached is kept without an address: it's there, but blocked.
    private func resolve(_ endpoint: NWEndpoint, _ hint: LanHint, ipv4: Bool) {
        let params = NWParameters.tcp
        if ipv4, let ip = params.defaultProtocolStack.internetProtocol as? NWProtocolIP.Options { ip.version = .v4 }
        let c = NWConnection(to: endpoint, using: params)
        resolving[hint.id] = c
        c.stateUpdateHandler = { [weak self] st in
            MainActor.assumeIsolated {
                guard let self else { return }
                switch st {
                case .ready:
                    var h = hint
                    if let remote = c.currentPath?.remoteEndpoint, let url = Self.url(remote) { h.urls = [url] }
                    self.heard[h.id] = h
                    self.finish(c, h.id)
                case .failed, .waiting:
                    self.finish(c, hint.id)
                    // No IPv4 address: try again with any address.
                    if ipv4 && self.browser != nil { self.resolve(endpoint, hint, ipv4: false) } else { self.heard[hint.id] = hint }
                case .cancelled:
                    if self.resolving[hint.id] === c { self.resolving[hint.id] = nil }
                default:
                    break
                }
            }
        }
        c.start(queue: .main)
    }

    private func finish(_ c: NWConnection, _ id: String) {
        c.stateUpdateHandler = nil
        c.cancel()
        if resolving[id] === c { resolving[id] = nil }
    }

    /// "http://192.168.1.20:8920" for a resolved endpoint (skips IPv6 link-local).
    nonisolated static func url(_ e: NWEndpoint) -> String? {
        guard case let .hostPort(host, port) = e else { return nil }
        let h: String
        switch host {
        case let .ipv4(a):
            h = a.rawValue.map { String($0) }.joined(separator: ".")
        case let .ipv6(a):
            if a.isLinkLocal { return nil }
            let s = a.debugDescription
            h = "[" + (s.split(separator: "%").first.map(String.init) ?? s) + "]"
        case let .name(n, _):
            h = n
        @unknown default:
            return nil
        }
        return "http://\(h):\(port.rawValue)"
    }
}

/// Lets other devices on the network find this one while Settings › Sync is
/// open. NetService, because the port is the one the Rust code listens on.
@MainActor
final class LanAnnouncer {
    private var service: NetService?
    private var said: NearbyVisible?

    func show(_ v: NearbyVisible, name: String, version: String) {
        if let said, said.id == v.id, said.port == v.port { return }
        stop()
        let s = NetService(domain: "", type: "_fluidmusic._tcp.", name: "\(name) \(v.id.prefix(4))", port: Int32(v.port))
        s.setTXTRecord(NetService.data(fromTXTRecord: [
            "id": Data(v.id.utf8), "name": Data(name.utf8), "version": Data(version.utf8), "app": Data("1".utf8),
        ]))
        s.publish()
        service = s
        said = v
    }

    func stop() {
        service?.stop()
        service = nil
        said = nil
    }
}
