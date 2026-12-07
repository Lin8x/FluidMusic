import Foundation
import Observation
import UIKit

/// "Play on" between FluidMusic devices: this device as a target (registers,
/// reports, follows commands) and as a controller of another one.
@MainActor
@Observable
final class RemoteEngine {
    var others: [RemotePlayer] = []
    var target: RemotePlayer?
    var targetState: PlayerState?

    @ObservationIgnored private let app: AppModel
    @ObservationIgnored weak var player: Player?
    @ObservationIgnored let playerId: String
    @ObservationIgnored private var lastSeq: Int64 = 0
    @ObservationIgnored private var loopTask: Task<Void, Never>?
    @ObservationIgnored private var pollTask: Task<Void, Never>?

    let name = "FluidMusic on \(UIDevice.current.name)"
    private var kind: String { UIDevice.current.userInterfaceIdiom == .pad ? "tablet" : "phone" }

    init(app: AppModel) {
        self.app = app
        if let id = UserDefaults.standard.string(forKey: "fm.playerId"), id.count == 32 {
            playerId = id
        } else {
            let id = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
            UserDefaults.standard.set(id, forKey: "fm.playerId")
            playerId = id
        }
        Task { [weak self] in
            while true {
                guard let self else { return }
                let ready = self.app.syncConn != nil && self.app.active != nil
                if ready, self.loopTask == nil { self.loopTask = Task { await self.run() } }
                if !ready { self.loopTask?.cancel(); self.loopTask = nil }
                if ready {
                    try? await self.app.syncApi?.registerPlayer(id: self.playerId, name: self.name, kind: self.kind)
                    self.report()
                }
                try? await Task.sleep(nanoseconds: 15_000_000_000)
            }
        }
    }

    func report() {
        guard let a = app.syncApi, target == nil, let p = player else { return }
        let t = p.current
        let st = PlayerState(track_id: t?.isLibrary == true ? t?.id : nil, title: t?.title, artist: t?.artist,
                             position_ms: Int64(p.position * 1000), duration_ms: Int64(p.duration * 1000), playing: p.playing, volume: 1)
        Task { try? await a.reportPlayer(playerId, state: st) }
    }

    private func run() async {
        guard let a = app.syncApi else { return }
        try? await a.registerPlayer(id: playerId, name: name, kind: kind)
        // Commands sent while the app was closed aren't replayed.
        let old = (try? await a.takeCommands(playerId, after: 0, wait: 0)) ?? []
        lastSeq = old.compactMap { ($0["seq"] as? NSNumber)?.int64Value }.max() ?? 0
        while !Task.isCancelled {
            do {
                for c in try await a.takeCommands(playerId, after: lastSeq) {
                    lastSeq = max(lastSeq, (c["seq"] as? NSNumber)?.int64Value ?? 0)
                    apply(c)
                }
                report()
            } catch {
                try? await Task.sleep(nanoseconds: 5_000_000_000)
                try? await a.registerPlayer(id: playerId, name: name, kind: kind)
            }
        }
    }

    private func apply(_ c: [String: Any]) {
        guard let p = player else { return }
        switch c["action"] as? String {
        case "load":
            let ids = (c["track_ids"] as? [NSNumber])?.map(\.int64Value) ?? []
            let byId = Dictionary(app.tracks.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
            let wanted = ids.compactMap { byId[$0] }
            // In decoy mode, only songs in the decoy play here.
            let list = wanted.filter { app.albumVisible($0.album_id) }
            guard !list.isEmpty else { return }
            let idx = (c["index"] as? NSNumber)?.intValue ?? 0
            let first = wanted.indices.contains(idx) ? wanted[idx] : wanted[0]
            p.play(list, start: list.firstIndex { $0.id == first.id } ?? 0, fromRemote: true)
            if let ms = (c["position_ms"] as? NSNumber)?.doubleValue, ms > 0 { p.seek(ms / 1000, fromRemote: true) }
            if (c["play"] as? Bool) == false, p.playing { p.toggle(fromRemote: true) }
        case "play": if !p.playing { p.toggle(fromRemote: true) }
        case "pause": if p.playing { p.toggle(fromRemote: true) }
        case "next": p.next(fromRemote: true)
        case "previous": p.previous(fromRemote: true)
        case "seek": if let ms = (c["position_ms"] as? NSNumber)?.doubleValue { p.seek(ms / 1000, fromRemote: true) }
        default: break
        }
    }

    /// Follows the other device's state. Servers that know `rev` answer as soon
    /// as it changes (a long poll of up to 25 s); older ones are polled every 2 s.
    private func watch(_ p: RemotePlayer) async {
        var rev: Int64?
        var misses = 0
        while !Task.isCancelled {
            guard let a = app.syncApi else { return }
            let started = Date()
            do {
                let got: RemotePlayer
                if let r = rev { got = try await a.player(p.id, after: r) } else { got = try await a.player(p.id) }
                if Task.isCancelled || target?.id != p.id { return }
                targetState = got.state
                misses = 0
                if let r = got.rev {
                    // Don't spin if a server answers at once without anything new.
                    if r == rev && Date().timeIntervalSince(started) < 1 { try? await Task.sleep(nanoseconds: 2_000_000_000) }
                    rev = r
                } else {
                    rev = nil
                    try? await Task.sleep(nanoseconds: 2_000_000_000)
                }
            } catch {
                if Task.isCancelled || target?.id != p.id { return }
                misses += 1
                let gone = (error as? ApiError)?.status == 404
                if gone || misses >= 3 {
                    app.showToast("\(p.name) isn't answering")
                    select(nil)
                    return
                }
                // A long poll that timed out on the way: ask again without waiting.
                rev = nil
                try? await Task.sleep(nanoseconds: 1_000_000_000)
            }
        }
    }

    func refreshOthers() async {
        others = ((try? await app.syncApi?.players()) ?? []).filter { $0.id != playerId }
    }

    func send(_ c: [String: Any]) {
        guard let a = app.syncApi, let t = target else { return }
        Task {
            do { try await a.sendCommand(t.id, c) } catch { app.showToast("Can't reach \(t.name)") }
        }
    }

    func load(_ list: [Track], start: Int, positionMs: Int64 = 0, play: Bool = true) {
        let own = list.filter { $0.isLibrary }
        guard !own.isEmpty else { return }
        let first = list.indices.contains(start) ? list[start] : own[0]
        send(["action": "load", "track_ids": own.map(\.id), "index": max(0, own.firstIndex { $0.id == first.id } ?? 0),
              "position_ms": positionMs, "play": play])
    }

    /// Moves playback to another device (or back here with nil), keeping your place.
    func select(_ p: RemotePlayer?) {
        pollTask?.cancel()
        guard let player else { return }
        let prev = target
        if let p {
            target = p
            targetState = nil
            let rest = player.queue.indices.contains(player.index) ? Array(player.queue[player.index...]) : []
            load(rest, start: 0, positionMs: Int64(player.position * 1000), play: player.playing)
            if player.playing { player.toggle(fromRemote: true) }
            pollTask = Task { [weak self] in await self?.watch(p) }
            app.showToast("Now playing on \(p.name)")
            return
        }
        let st = targetState
        target = nil
        targetState = nil
        if let prev, let st, let id = st.track_id, let t = app.tracks.first(where: { $0.id == id }) {
            let a = app.syncApi
            Task { try? await a?.sendCommand(prev.id, ["action": "pause"]) }
            player.play([t], fromRemote: true)
            player.seek(Double(st.position_ms) / 1000, fromRemote: true)
            if !st.playing { player.toggle(fromRemote: true) }
        }
    }
}
