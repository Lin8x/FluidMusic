import Foundation

// Conflict-free merging of profile data between devices. Same rules as
// apps/desktop/src/lib/merge.ts and the Android app: each like, playlist and
// the settings carry a timestamp; positive = set at t, negative = removed at
// |t|; the later change wins.
//
// Radio favourites and followed podcasts work like likes, keyed by the
// station's uuid and the podcast's feed URL:
//   - the clock entry with the larger |t| wins (on a tie, the removal wins);
//   - an item is kept unless its winning clock entry is negative;
//   - when both devices have the item, the copy from the device whose clock
//     entry is newer is kept (on a tie, the one whose JSON sorts last);
//   - the list is ordered by added_at, newest first, then by key.
// Episode progress is a union where the larger `at` wins (on a tie: done
// beats not done, then the larger pos_s). Progress is never deleted.

struct SyncedProfile: Codable, Equatable {
    var name: String
    var color: String
    var photo: String?
    var t: Double = 0
}

struct SyncedData: Codable, Equatable {
    var v = 1
    var settings = Settings()
    var likes: [String] = []
    var playlists: [Playlist] = []
    var clock = Clock()
    var profile: SyncedProfile
    var stations: [SavedStation]?
    var podcasts: [PodcastSub]?
    var episodes: [String: EpisodeProgress]?
    var history: [HistoryEntry]?
    var history_cleared_at: Int64?
}

private func newer(_ a: Double?, _ b: Double?) -> Bool { abs(a ?? 0) >= abs(b ?? 0) }

func stamp(_ clock: Clock, before: ProfileData, after: ProfileData, t: Double) -> Clock {
    var c = clock
    let was = Set(before.likes), now = Set(after.likes)
    for k in now where !was.contains(k) { c.likes[k] = t }
    for k in was where !now.contains(k) { c.likes[k] = -t }
    let pb = Dictionary(uniqueKeysWithValues: before.playlists.map { ($0.id, $0) })
    let pa = Dictionary(uniqueKeysWithValues: after.playlists.map { ($0.id, $0) })
    for (id, p) in pa where pb[id] != p { c.playlists[id] = t }
    for id in pb.keys where pa[id] == nil { c.playlists[id] = -t }
    if before.settings != after.settings { c.settings = t }
    c.stations = stampKeyed(c.stations, before: (before.stations ?? []).map { ($0.uuid, canonicalJSON($0)) },
                            after: (after.stations ?? []).map { ($0.uuid, canonicalJSON($0)) }, t: t)
    c.podcasts = stampKeyed(c.podcasts, before: (before.podcasts ?? []).map { ($0.feed, canonicalJSON($0)) },
                            after: (after.podcasts ?? []).map { ($0.feed, canonicalJSON($0)) }, t: t)
    return c
}

/// Stamps keyed items (key, JSON): added or changed at t, removed at -t.
private func stampKeyed(_ clock: [String: Double], before: [(String, String)], after: [(String, String)], t: Double) -> [String: Double] {
    var out = clock
    var mb: [String: String] = [:]
    for (k, j) in before { mb[k] = j }
    var ma: [String: String] = [:]
    for (k, j) in after { ma[k] = j }
    for (k, j) in ma where mb[k] != j { out[k] = t }
    for k in mb.keys where ma[k] == nil { out[k] = -t }
    return out
}

/// The winning clock entry: larger |t|; on a tie, the removal.
func clockWinner(_ x: Double?, _ y: Double?) -> Double? {
    guard let x else { return y }
    guard let y else { return x }
    if abs(x) != abs(y) { return abs(x) > abs(y) ? x : y }
    return min(x, y)
}

/// JavaScript's string order (UTF-16 code units), so every app sorts the same.
func jsLess(_ a: String, _ b: String) -> Bool { a.utf16.lexicographicallyPrecedes(b.utf16) }

/// Something merged like a like: a key, when it was added, and its JSON.
protocol KeyedItem {
    var mergeKey: String { get }
    var added_at: Double { get }
    var json: String { get }
}

extension SavedStation: KeyedItem {
    var mergeKey: String { uuid }
    var json: String { canonicalJSON(self) }
}

extension PodcastSub: KeyedItem {
    var mergeKey: String { feed }
    var json: String { canonicalJSON(self) }
}

/// Merges two keyed lists (stations or podcasts) with their clocks. See the rules at the top.
func mergeKeyed<T: KeyedItem>(_ a: [T], _ b: [T], _ ca: [String: Double], _ cb: [String: Double]) -> (list: [T], clock: [String: Double]) {
    var clock: [String: Double] = [:]
    for k in Set(ca.keys).union(cb.keys) { clock[k] = clockWinner(ca[k], cb[k]) }
    var ma: [String: T] = [:]
    for x in a { ma[x.mergeKey] = x }
    var mb: [String: T] = [:]
    for x in b { mb[x.mergeKey] = x }
    var out: [T] = []
    for k in Set(ma.keys).union(mb.keys) {
        if let t = clock[k], t < 0 { continue }
        if let xa = ma[k], let xb = mb[k] {
            let ta = abs(ca[k] ?? 0), tb = abs(cb[k] ?? 0)
            if ta != tb {
                out.append(ta > tb ? xa : xb)
            } else {
                out.append(jsLess(xa.json, xb.json) ? xb : xa)
            }
        } else if let x = ma[k] ?? mb[k] {
            out.append(x)
        }
    }
    out.sort { x, y in
        if x.added_at != y.added_at { return x.added_at > y.added_at }
        return jsLess(x.mergeKey, y.mergeKey)
    }
    return (out, clock)
}

/// Merges episode progress: the newest `at` wins; on a tie, done, then the larger position.
func mergeEpisodes(_ a: [String: EpisodeProgress]?, _ b: [String: EpisodeProgress]?) -> [String: EpisodeProgress] {
    let x = a ?? [:], y = b ?? [:]
    var out: [String: EpisodeProgress] = [:]
    for k in Set(x.keys).union(y.keys) {
        guard let p = x[k] else { out[k] = y[k]; continue }
        guard let q = y[k] else { out[k] = p; continue }
        if p.at != q.at {
            out[k] = p.at > q.at ? p : q
        } else if p.done != q.done {
            out[k] = p.done ? p : q
        } else {
            out[k] = p.pos_s >= q.pos_s ? p : q
        }
    }
    return out
}

// MARK: - JSON as JavaScript's JSON.stringify writes it (for tie-breaks)

/// A JSON string literal escaped like JSON.stringify.
func jsString(_ s: String) -> String {
    var out = "\""
    for u in s.unicodeScalars {
        switch u {
        case "\"": out += "\\\""
        case "\\": out += "\\\\"
        case "\n": out += "\\n"
        case "\r": out += "\\r"
        case "\t": out += "\\t"
        case "\u{08}": out += "\\b"
        case "\u{0C}": out += "\\f"
        default:
            if u.value < 0x20 {
                out += String(format: "\\u%04x", u.value)
            } else {
                out.unicodeScalars.append(u)
            }
        }
    }
    return out + "\""
}

/// A number as JavaScript prints it (integers without ".0").
func jsNumber(_ d: Double) -> String {
    if d.isFinite && d == d.rounded() && abs(d) < 1e15 { return String(Int64(d)) }
    return "\(d)"
}

private func jsOpt(_ s: String?) -> String { s.map(jsString) ?? "null" }

/// Same key order as the web app's `toSaved`.
func canonicalJSON(_ s: SavedStation) -> String {
    let tags = "[" + s.tags.map(jsString).joined(separator: ",") + "]"
    return "{\"uuid\":\(jsString(s.uuid)),\"name\":\(jsString(s.name)),\"tags\":\(tags),\"country\":\(jsOpt(s.country)),"
        + "\"codec\":\(jsOpt(s.codec)),\"bitrate\":\(s.bitrate.map { String($0) } ?? "null"),\"homepage\":\(jsOpt(s.homepage)),"
        + "\"added_at\":\(jsNumber(s.added_at))}"
}

func canonicalJSON(_ p: PodcastSub) -> String {
    "{\"feed\":\(jsString(p.feed)),\"title\":\(jsString(p.title)),\"author\":\(jsOpt(p.author)),\"added_at\":\(jsNumber(p.added_at))}"
}

func merge(_ a: SyncedData, _ b: SyncedData) -> SyncedData {
    var likeClock: [String: Double] = [:]
    for k in Set(a.clock.likes.keys).union(b.clock.likes.keys) {
        likeClock[k] = newer(a.clock.likes[k], b.clock.likes[k]) ? a.clock.likes[k] : b.clock.likes[k]
    }
    var liked: [String] = []
    var seen = Set<String>()
    for k in a.likes + b.likes where seen.insert(k).inserted {
        if let t = likeClock[k], t <= 0 { continue }
        liked.append(k)
    }
    for (k, t) in likeClock where t > 0 && seen.insert(k).inserted { liked.append(k) }
    let likes = liked.sorted { abs(likeClock[$0] ?? 0) > abs(likeClock[$1] ?? 0) }

    var plClock: [String: Double] = [:]
    for id in Set(a.clock.playlists.keys).union(b.clock.playlists.keys) {
        plClock[id] = newer(a.clock.playlists[id], b.clock.playlists[id]) ? a.clock.playlists[id] : b.clock.playlists[id]
    }
    var order: [String] = []
    var byId: [String: Playlist] = [:]
    for (src, other) in [(a, b), (b, a)] {
        for p in src.playlists where byId[p.id] == nil {
            if let t = plClock[p.id], t < 0 { continue }
            let inOther = other.playlists.first { $0.id == p.id }
            let pick = (inOther != nil && !newer(src.clock.playlists[p.id], other.clock.playlists[p.id])) ? inOther! : p
            byId[p.id] = pick
            order.append(p.id)
        }
    }
    let st = mergeKeyed(a.stations ?? [], b.stations ?? [], a.clock.stations, b.clock.stations)
    let pc = mergeKeyed(a.podcasts ?? [], b.podcasts ?? [], a.clock.podcasts, b.clock.podcasts)
    let hist = mergeHistory(a.history, b.history, a.history_cleared_at, b.history_cleared_at)
    return SyncedData(
        settings: a.clock.settings >= b.clock.settings ? a.settings : b.settings,
        likes: likes,
        playlists: order.compactMap { byId[$0] },
        clock: Clock(likes: likeClock, playlists: plClock, settings: max(a.clock.settings, b.clock.settings),
                     stations: st.clock, podcasts: pc.clock),
        profile: a.profile.t >= b.profile.t ? a.profile : b.profile,
        stations: st.list,
        podcasts: pc.list,
        episodes: mergeEpisodes(a.episodes, b.episodes),
        history: hist.list,
        history_cleared_at: hist.cleared
    )
}
