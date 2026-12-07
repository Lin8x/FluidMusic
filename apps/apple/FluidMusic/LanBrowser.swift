import Foundation
import Network
import Observation

/// Finds FluidMusic servers on the local network: they announce themselves
/// with Bonjour as `_fluidmusic._tcp` (TXT: id, name, version), the same as
/// the desktop app's search. Each one is resolved to an address with a short
/// TCP connection. Needs NSBonjourServices and NSLocalNetworkUsageDescription.
@MainActor
@Observable
final class LanBrowser {
    struct Found: Identifiable, Equatable {
        var id: String
        var name: String
        var url: String
        var version: String
    }

    enum State: Equatable { case idle, searching, denied, failed }

    var found: [Found] = []
    var state: State = .idle

    @ObservationIgnored private var browser: NWBrowser?
    @ObservationIgnored private var resolving: [String: NWConnection] = [:]

    func start() {
        stop()
        found = []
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
        // Keep listening, but stop saying "looking" after a few seconds.
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: 6_000_000_000)
            guard let self, self.browser === b, self.state == .searching else { return }
            self.state = .idle
        }
    }

    func stop() {
        browser?.cancel()
        browser = nil
        for c in resolving.values {
            c.stateUpdateHandler = nil
            c.cancel()
        }
        resolving = [:]
        if state == .searching { state = .idle }
    }

    private func browserState(_ st: NWBrowser.State) {
        switch st {
        case let .failed(e), let .waiting(e):
            // Local Network access was turned off for FluidMusic in Settings.
            if case let .dns(code) = e, code == -65570 { state = .denied } else { state = .failed }
        case .cancelled:
            if state == .searching { state = .idle }
        default:
            break
        }
    }

    private func update(_ results: Set<NWBrowser.Result>) {
        for r in results {
            guard case let .service(name, _, _, _) = r.endpoint else { continue }
            var txt: [String: String] = [:]
            if case let .bonjour(record) = r.metadata { txt = record.dictionary }
            let id = (txt["id"].flatMap { $0.isEmpty ? nil : $0 }) ?? name
            if found.contains(where: { $0.id == id }) || resolving[id] != nil { continue }
            let shown = (txt["name"].flatMap { $0.isEmpty ? nil : $0 }) ?? "FluidMusic"
            resolve(r.endpoint, id: id, name: shown, version: txt["version"] ?? "", ipv4: true)
        }
    }

    /// Connects briefly to learn the server's address and port, then hangs up.
    private func resolve(_ endpoint: NWEndpoint, id: String, name: String, version: String, ipv4: Bool) {
        let params = NWParameters.tcp
        if ipv4, let ip = params.defaultProtocolStack.internetProtocol as? NWProtocolIP.Options { ip.version = .v4 }
        let c = NWConnection(to: endpoint, using: params)
        resolving[id] = c
        c.stateUpdateHandler = { [weak self] st in
            MainActor.assumeIsolated {
                guard let self else { return }
                switch st {
                case .ready:
                    if let remote = c.currentPath?.remoteEndpoint, let url = Self.url(remote) {
                        if !self.found.contains(where: { $0.id == id }) {
                            self.found.append(Found(id: id, name: name, url: url, version: version))
                            self.found.sort { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
                        }
                    }
                    self.finish(c, id)
                case .failed, .waiting:
                    self.finish(c, id)
                    // No IPv4 address: try again with any address.
                    if ipv4 && self.browser != nil { self.resolve(endpoint, id: id, name: name, version: version, ipv4: false) }
                case .cancelled:
                    if self.resolving[id] === c { self.resolving[id] = nil }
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
