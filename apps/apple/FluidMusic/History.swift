import Foundation

// Listening history: one entry per play that counted (30 seconds, or half the
// song if that's sooner). It is saved encrypted with the profile, syncs between
// your devices and feeds Rewind. Same JSON and merge rules as the desktop and
// Android apps (apps/desktop/src/lib/history.ts):
//   "history": [{ "id", "track_id", "title", "artist", "album", "at", "ms_played" }],
//   "history_cleared_at": ms

struct HistoryEntry: Codable, Equatable, Hashable {
    /// Random, made when the play counted.
    var id: String
    /// The library song, or nil for things that aren't (suggestions, radio, episodes).
    var track_id: Int64?
    var title: String?
    var artist: String?
    var album: String?
    /// When the play started, in milliseconds since 1970.
    var at: Int64
    /// How long it was listened to, in milliseconds.
    var ms_played: Int64

    init(id: String, track_id: Int64?, title: String?, artist: String?, album: String?, at: Int64, ms_played: Int64) {
        self.id = id
        self.track_id = track_id
        self.title = title
        self.artist = artist
        self.album = album
        self.at = at
        self.ms_played = ms_played
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        track_id = try? c.decodeIfPresent(Int64.self, forKey: .track_id)
        title = try? c.decodeIfPresent(String.self, forKey: .title)
        artist = try? c.decodeIfPresent(String.self, forKey: .artist)
        album = try? c.decodeIfPresent(String.self, forKey: .album)
        // The desktop app writes plain numbers; take them whole.
        at = (try? c.decode(Int64.self, forKey: .at)) ?? Int64((try? c.decode(Double.self, forKey: .at)) ?? 0)
        ms_played = (try? c.decode(Int64.self, forKey: .ms_played)) ?? Int64((try? c.decode(Double.self, forKey: .ms_played)) ?? 0)
    }
}

let historyMax = 5000
let countAfterS = 30.0

func countsAsPlay(_ playedS: Double, _ durationS: Double) -> Bool {
    playedS >= countAfterS || (durationS > 0 && playedS >= durationS / 2)
}

/// Newest first, nothing at or before `clearedAt`, at most `historyMax`.
func tidyHistory(_ list: [HistoryEntry], clearedAt: Int64 = 0) -> [HistoryEntry] {
    Array(list.filter { $0.at > clearedAt }.sorted { $0.at != $1.at ? $0.at > $1.at : $0.id < $1.id }.prefix(historyMax))
}

private func sortKey(_ e: HistoryEntry) -> String {
    let enc = JSONEncoder()
    enc.outputFormatting = [.sortedKeys]
    return (try? String(data: enc.encode(e), encoding: .utf8)) ?? ""
}

/// Merges two devices' history; returns the list and the clear time to keep.
func mergeHistory(_ a: [HistoryEntry]?, _ b: [HistoryEntry]?, _ clearedA: Int64?, _ clearedB: Int64?) -> (list: [HistoryEntry], cleared: Int64) {
    let cleared = max(clearedA ?? 0, clearedB ?? 0)
    var byId: [String: HistoryEntry] = [:]
    for e in (a ?? []) + (b ?? []) {
        guard let have = byId[e.id] else { byId[e.id] = e; continue }
        if e.ms_played != have.ms_played {
            if e.ms_played > have.ms_played { byId[e.id] = e }
        } else if sortKey(e) > sortKey(have) {
            byId[e.id] = e
        }
    }
    return (tidyHistory(Array(byId.values), clearedAt: cleared), cleared)
}

func newHistoryId() -> String {
    (0..<12).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined()
}

func entryFor(_ t: Track, at: Int64, msPlayed: Int64, id: String = newHistoryId()) -> HistoryEntry {
    HistoryEntry(
        id: id,
        track_id: t.isLibrary ? t.id : nil,
        title: t.title,
        artist: t.podcast?.show ?? t.artist ?? t.album_artist,
        album: t.album,
        at: at,
        ms_played: max(0, msPlayed)
    )
}

/// Adds a play (newest first), keeping the newest `historyMax`.
func addEntry(_ list: [HistoryEntry]?, _ e: HistoryEntry, clearedAt: Int64 = 0) -> [HistoryEntry] {
    if e.at <= clearedAt { return list ?? [] }
    return tidyHistory([e] + (list ?? []).filter { $0.id != e.id }, clearedAt: clearedAt)
}

/// Updates how long a play was listened to (only ever upwards), or nil when nothing changes.
func setPlayed(_ list: [HistoryEntry]?, _ id: String, _ ms: Int64) -> [HistoryEntry]? {
    guard var l = list, let i = l.firstIndex(where: { $0.id == id }), l[i].ms_played < ms else { return nil }
    l[i].ms_played = ms
    return l
}

/// Follows what plays and decides when a play counts. Only time actually
/// listened counts: seeking ahead doesn't.
final class ListenTracker {
    private struct Cur {
        let track: Track
        let at: Int64
        var played = 0.0
        var last: Double?
        var id: String?
    }

    private var cur: Cur?
    private let now: () -> Int64
    private let counted: (Track, Int64, Int64) -> String?
    private let played: (String, Int64) -> Void

    init(now: @escaping () -> Int64, counted: @escaping (Track, Int64, Int64) -> String?, played: @escaping (String, Int64) -> Void) {
        self.now = now
        self.counted = counted
        self.played = played
    }

    var playedS: Double { cur?.played ?? 0 }

    func isFor(_ t: Track?) -> Bool {
        guard let c = cur else { return t == nil }
        return c.track == t
    }

    func start(_ t: Track?) {
        end()
        cur = t.map { Cur(track: $0, at: now()) }
    }

    /// The play position moved to `pos` seconds.
    func progress(_ pos: Double, _ durationS: Double) {
        guard var c = cur else { return }
        if let last = c.last {
            let d = pos - last
            // Ordinary playback moves a fraction of a second at a time; bigger jumps are seeks.
            if d > 0 && d < 3 { c.played += d }
        }
        c.last = pos
        if c.id == nil && countsAsPlay(c.played, durationS) {
            c.id = counted(c.track, c.at, Int64(c.played * 1000)) ?? ""
        }
        cur = c
    }

    /// Paused: save the time so far, and don't count the gap when it resumes.
    func pause() {
        guard var c = cur else { return }
        c.last = nil
        cur = c
        if let id = c.id, !id.isEmpty { played(id, Int64(c.played * 1000)) }
    }

    func end() {
        if let c = cur, let id = c.id, !id.isEmpty { played(id, Int64(c.played * 1000)) }
        cur = nil
    }
}
