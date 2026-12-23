import Foundation

// Recent searches: what you typed in Search, newest first. They're saved
// encrypted with the profile on this device only: they don't sync, and nothing
// is kept in decoy mode. Same rules as the desktop app
// (apps/desktop/src/lib/searchHistory.ts).

struct SearchEntry: Codable, Equatable, Hashable {
    var q: String
    /// When it was last searched, in milliseconds since 1970.
    var at: Int64
}

let searchesMax = 200
/// How many Search lists.
let recentShown = 5
/// A search counts once you stop typing for this long, press Search or leave the screen.
let searchSettleNs: UInt64 = 2_000_000_000
/// Typing more of the newest search within this time replaces it ("daft", then "daft punk").
private let sameSearchMs: Int64 = 60_000

private func clean(_ s: String) -> String {
    String(s.split(whereSeparator: \.isWhitespace).joined(separator: " ").prefix(200))
}

private func searchKey(_ s: String) -> String { clean(s).lowercased() }

/// Puts a search first. The same words again move up instead of being listed twice.
func addSearch(_ list: [SearchEntry], _ typed: String, at: Int64) -> [SearchEntry] {
    let q = clean(typed)
    guard q.count >= 2 else { return list }
    let k = searchKey(q)
    var rest = list
    if let newest = list.first, at - newest.at < sameSearchMs, k.hasPrefix(searchKey(newest.q)) { rest.removeFirst() }
    return Array(([SearchEntry(q: q, at: at)] + rest.filter { searchKey($0.q) != k }).prefix(searchesMax))
}

/// The newest searches, or while you type, those with a word that starts that way.
func recentFor(_ list: [SearchEntry], _ typed: String, n: Int = recentShown) -> [SearchEntry] {
    let k = searchKey(typed)
    return Array(list.filter { e in
        let have = searchKey(e.q)
        return k.isEmpty || (have != k && " \(have)".contains(" \(k)"))
    }.prefix(n))
}

extension AppModel {
    /// The searches the app shows (none in decoy mode).
    var searches: [SearchEntry] { inDecoy ? [] : data.searches ?? [] }

    func rememberSearch(_ q: String) {
        guard active != nil, !inDecoy else { return }
        let was = data.searches ?? []
        let list = addSearch(was, q, at: Int64(Date().timeIntervalSince1970 * 1000))
        if list != was { saveSearches(list) }
    }

    func forgetSearch(_ q: String) {
        if !inDecoy { saveSearches((data.searches ?? []).filter { $0.q != q }) }
    }

    func clearSearches() {
        if !inDecoy { saveSearches(nil) }
    }

    /// Doesn't stamp the data for sync: searches stay on this device.
    private func saveSearches(_ list: [SearchEntry]?) {
        var d = data
        d.searches = list
        replace(d)
    }
}
