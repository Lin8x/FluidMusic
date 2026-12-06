import Foundation

// Conflict-free merging of profile data between devices. Same rules as
// apps/desktop/src/lib/merge.ts and the Android app: each like, playlist and
// the settings carry a timestamp; positive = set at t, negative = removed at
// |t|; the later change wins.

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
    return c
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
    return SyncedData(
        settings: a.clock.settings >= b.clock.settings ? a.settings : b.settings,
        likes: likes,
        playlists: order.compactMap { byId[$0] },
        clock: Clock(likes: likeClock, playlists: plClock, settings: max(a.clock.settings, b.clock.settings)),
        profile: a.profile.t >= b.profile.t ? a.profile : b.profile
    )
}
