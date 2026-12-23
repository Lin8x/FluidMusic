import Foundation

// Your taste, for ranking searches: the artists you play most, and artists
// that sound like them. At most once a day while the app is open, your server
// asks Deezer who sounds like your top artists; only those names are sent, and
// the lookups are in the Privacy log. Same rules as Android's SearchTaste.kt.

private let tasteMax = 100
private let seedsMax = 5
private let lookEvery: TimeInterval = 24 * 3600

private func nameKey(_ s: String) -> String {
    s.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil).filter { $0.isLetter || $0.isNumber }
}

/// Your artists, most first: each song counts once, plus how often you play it.
func tasteArtists(_ tracks: [Track], plays: (Track) -> Int, max: Int = tasteMax) -> [String] {
    var score: [String: (name: String, n: Int)] = [:]
    for t in tracks {
        let w = 1 + min(20, plays(t))
        for a in t.artistNames {
            let k = nameKey(a)
            if !k.isEmpty { score[k] = (score[k]?.name ?? a, (score[k]?.n ?? 0) + w) }
        }
    }
    return score.values.sorted { $0.n != $1.n ? $0.n > $1.n : $0.name < $1.name }.prefix(max).map { $0.name }
}

@MainActor
final class SearchTaste {
    static let shared = SearchTaste()
    private var alike: [String] = []
    private var seeds: [String] = []
    private var checked = Date.distantPast

    private func mine(_ app: AppModel) -> [String] { tasteArtists(app.visibleTracks, plays: { app.plays($0) }) }

    /// The search, with your taste to rank it by.
    func with(_ req: ExternalRequest, app: AppModel) -> ExternalRequest {
        var r = req
        let taste = mine(app)
        r.taste = taste
        r.alike = Array(taste.prefix(seedsMax)) == seeds ? alike : []
        return r
    }

    /// Looks for artists like yours when that's due, for the next searches.
    func refresh(app: AppModel) async {
        guard let api = app.api, !app.inDecoy, app.settings.inSearch(ServiceIds.youtube) else { return }
        let top = Array(mine(app).prefix(seedsMax))
        if top.isEmpty || (top == seeds && Date().timeIntervalSince(checked) < lookEvery) { return }
        checked = Date()
        seeds = top
        alike = []
        do {
            let r = try await api.externalSimilar(SimilarRequest(artists: top))
            app.logLookups(r.lookups)
            if seeds == top { alike = r.artists.map(\.name) }
        } catch {
            // Typing on stops it: the next search looks again. An older server
            // can't say: only your own artists count then.
            if Task.isCancelled { checked = .distantPast }
        }
    }
}
