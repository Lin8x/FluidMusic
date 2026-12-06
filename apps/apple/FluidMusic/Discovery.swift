import Foundation
import Observation

/// Mixes from your library plus songs you don't have yet through your server
/// (same rules as the desktop and Android apps): only genre and artist names
/// leave, every lookup is logged under Privacy, nothing in decoy mode.
@MainActor
@Observable
final class DiscoveryEngine {
    var suggestions: [Suggestion] = []
    @ObservationIgnored private let app: AppModel
    @ObservationIgnored private var loadedAt = Date.distantPast
    @ObservationIgnored private var busy = false

    init(app: AppModel) { self.app = app }

    var allowed: Bool { app.settings.discover && !app.inDecoy && app.api != nil && app.active != nil }

    func log(_ lookups: [Lookup]) {
        guard !lookups.isEmpty else { return }
        app.update { d in
            var c = d
            c.log = Array((lookups.map { LogEntry(at: Double($0.at) * 1000, to: "\($0.to) (through your server)", what: $0.what) } + (d.log ?? [])).prefix(200))
            return c
        }
    }

    func note(_ to: String, _ what: String) {
        app.update { d in
            var c = d
            c.log = Array(([LogEntry(at: app.now(), to: to, what: what)] + (d.log ?? [])).prefix(200))
            return c
        }
    }

    func clearLog() { app.update { d in var c = d; c.log = []; return c } }

    private func plays(_ t: Track) -> Int { app.viewData.plays?[app.trackKey(t)] ?? 0 }

    func recordPlay(_ t: Track) {
        guard t.external == nil, let a = app.active, !a.preview else { return }
        let k = app.trackKey(t)
        app.update { d in
            var c = d
            var p = d.plays ?? [:]
            p[k, default: 0] += 1
            c.plays = p
            return c
        }
    }

    private func genre(_ t: Track) -> String? {
        t.genre?.split(whereSeparator: { ",;/".contains($0) }).first.map { String($0).trimmingCharacters(in: .whitespaces) }
    }

    private func top(_ items: [Track], _ n: Int, _ key: (Track) -> String?) -> [String] {
        var count: [String: Int] = [:]
        for t in items { if let k = key(t), !k.isEmpty { count[k, default: 0] += 1 } }
        return count.sorted { $0.value > $1.value }.prefix(n).map(\.key)
    }

    func tastes() -> ([String], [String]) {
        let weighted = app.visibleTracks.flatMap { t in Array(repeating: t, count: 1 + min(20, plays(t))) }
        return (top(weighted, 3, genre), top(weighted, 2) { $0.artist })
    }

    struct Mix: Identifiable { var id: String { name }; let name: String; let sub: String; let tracks: [Track]; let newToYou: Int }

    func mixes() -> [Mix] {
        let list = app.visibleTracks
        guard !list.isEmpty else { return [] }
        let extra = allowed ? suggestions.map(\.track) : []
        func artists(_ ts: [Track]) -> String {
            let a = top(ts, 2) { $0.artist }
            if a.isEmpty { return "Your library" }
            return a.joined(separator: ", ") + (Set(ts.compactMap(\.artist)).count > 2 ? " and more" : "")
        }
        func withNew(_ own: [Track], _ g: String?) -> ([Track], Int) {
            let fresh = Array(extra.filter { g == nil || ($0.external?.because.hasSuffix(g!) ?? false) }.prefix(3))
            var out = own
            for (i, f) in fresh.enumerated() { out.insert(f, at: min(out.count, (i + 1) * 4)) }
            return (out, fresh.count)
        }
        var out: [Mix] = []
        for g in top(list, 3, genre) {
            let own = Array(list.filter { genre($0) == g }.shuffled().prefix(40))
            let (ts, n) = withNew(own, g)
            out.append(Mix(name: "\(g) mix", sub: artists(own), tracks: ts, newToYou: n))
        }
        let played = list.filter { plays($0) > 0 }.sorted { plays($0) > plays($1) }
        if played.count >= 3 { out.append(Mix(name: "On repeat", sub: "Songs you play the most", tracks: Array(played.prefix(30)), newToYou: 0)) }
        let deep = Array(list.filter { plays($0) == 0 }.shuffled().prefix(30))
        if deep.count >= 3 {
            let (ts, n) = withNew(deep, nil)
            out.append(Mix(name: "Deep cuts", sub: "Songs you rarely play", tracks: ts, newToYou: n))
        }
        return out
    }

    func load(force: Bool = false) async {
        guard let a = app.api, allowed, !busy else { return }
        if !force && Date().timeIntervalSince(loadedAt) < 6 * 3600 && !suggestions.isEmpty { return }
        let (genres, artists) = tastes()
        guard !genres.isEmpty || !artists.isEmpty else { return }
        busy = true
        defer { busy = false }
        if let r = try? await a.discover(genres: genres, artists: artists) {
            suggestions = r.suggestions
            loadedAt = Date()
            log(r.lookups)
        }
    }

    func songMix(_ t: Track) async -> [Track] {
        let own = app.visibleTracks.filter { $0.id != t.id && ((t.artist != nil && $0.artist == t.artist) || (t.genre != nil && $0.genre == t.genre)) }
        let local = [t] + Array(own.shuffled().prefix(24))
        guard let a = app.api, allowed, t.external == nil else { return local }
        guard let r = try? await a.discover(genres: genre(t).map { [$0] } ?? [], artists: t.artist.map { [$0] } ?? [], limit: 6) else { return local }
        note("your server", "Asked for songs like “\(t.displayTitle)” (genres and artist names only)")
        log(r.lookups)
        var out = local
        for (i, f) in r.suggestions.map(\.track).enumerated() { out.insert(f, at: min(out.count, 2 + i * 4)) }
        return out
    }
}
