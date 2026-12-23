import Foundation

// Rewind: your year in music, worked out on this device from your listening
// history. Nothing is uploaded. Same numbers as the desktop and Android apps.

struct RewindSong: Equatable {
    var title: String
    var artist: String
    var trackId: Int64?
    var plays: Int
    var minutes: Int
}

struct RewindCount: Equatable {
    var name: String
    var plays: Int
    var minutes: Int
    /// A song to take a cover from, when there is one.
    var trackId: Int64?
    /// For albums: who made it.
    var artist: String?
}

enum ListeningStyle: Int, CaseIterable {
    case night, morning, daytime, evening

    var name: String {
        switch self {
        case .night: "The Night Owl"
        case .morning: "The Early Bird"
        case .daytime: "The Daytime Soundtracker"
        case .evening: "The Evening Unwinder"
        }
    }
}

struct Rewind: Equatable {
    var year: Int
    var plays: Int
    var minutes: Int
    var songs: Int
    var artists: Int
    var topSongs: [RewindSong]
    var topArtists: [RewindCount]
    var topAlbums: [RewindCount]
    var topGenres: [RewindCount]
    /// Minutes listened in each month, January first.
    var months: [Int]
    /// 0-11, or -1 with no plays.
    var peakMonth: Int
    var style: ListeningStyle
    /// Share of plays (0-1) in that part of the day.
    var styleShare: Double

    var styleSub: String {
        let pct = Int((styleShare * 100).rounded())
        switch style {
        case .night: return "\(pct)% of your plays came after 9 PM."
        case .morning: return "\(pct)% of your plays came before 11 AM."
        case .daytime: return "\(pct)% of your plays came between 11 AM and 5 PM."
        case .evening: return "\(pct)% of your plays came between 5 and 9 PM."
        }
    }
}

private func parts(_ at: Int64, _ cal: Calendar) -> DateComponents {
    cal.dateComponents([.year, .month, .hour], from: Date(timeIntervalSince1970: Double(at) / 1000))
}

/// Years that have plays, newest first (local time).
func rewindYears(_ history: [HistoryEntry], calendar: Calendar = .current) -> [Int] {
    Array(Set(history.compactMap { parts($0.at, calendar).year })).sorted(by: >)
}

func partOfDay(_ hour: Int) -> ListeningStyle {
    if hour >= 21 || hour < 5 { return .night }
    if hour < 11 { return .morning }
    if hour < 17 { return .daytime }
    return .evening
}

private func firstGenre(_ g: String?) -> String? {
    guard let g else { return nil }
    let x = g.split(whereSeparator: { ",;/".contains($0) }).first.map { $0.trimmingCharacters(in: .whitespaces) } ?? ""
    return x.isEmpty ? nil : x
}

private final class Acc {
    let name: String
    let artist: String?
    var trackId: Int64?
    var plays = 0
    var minutes = 0.0
    init(_ name: String, _ artist: String?, _ trackId: Int64?) {
        self.name = name
        self.artist = artist
        self.trackId = trackId
    }
}

private func ranked(_ m: [String: Acc]) -> [(String, Acc)] {
    m.map { ($0.key, $0.value) }.sorted { x, y in
        if x.1.plays != y.1.plays { return x.1.plays > y.1.plays }
        if x.1.minutes != y.1.minutes { return x.1.minutes > y.1.minutes }
        return x.1.name < y.1.name
    }
}

private func trimmed(_ s: String?) -> String? {
    let x = s?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return x.isEmpty ? nil : x
}

/// Builds the year's summary. `genreOf` and `artistsOf` give a library song's genre and artists (history doesn't store them).
func buildRewind(_ history: [HistoryEntry], year: Int, genreOf: (Int64) -> String? = { _ in nil }, n: Int = 5, calendar: Calendar = .current,
                 artistsOf: (Int64) -> [String] = { _ in [] }) -> Rewind {
    let plays = history.filter { parts($0.at, calendar).year == year }
    var months = [Double](repeating: 0, count: 12)
    var songs: [String: Acc] = [:], songArtist: [String: String] = [:]
    var artists: [String: Acc] = [:], albums: [String: Acc] = [:], genres: [String: Acc] = [:]
    var day = [Int](repeating: 0, count: 4)
    var ms: Int64 = 0
    for e in plays {
        let d = parts(e.at, calendar)
        let min = Double(e.ms_played) / 60000
        ms += e.ms_played
        months[(d.month ?? 1) - 1] += min
        day[partOfDay(d.hour ?? 0).rawValue] += 1
        let title = trimmed(e.title) ?? "Unknown song"
        let artist = trimmed(e.artist) ?? "Unknown artist"
        let sk = e.track_id.map { "#\($0)" } ?? "\(title.lowercased())|\(artist.lowercased())"
        let s = songs[sk] ?? Acc(title, nil, e.track_id)
        s.plays += 1; s.minutes += min; songs[sk] = s
        if songArtist[sk] == nil { songArtist[sk] = artist }
        // A play counts for everyone the song is by; its album is the first one's.
        let known = e.track_id.map(artistsOf) ?? []
        let by = known.isEmpty ? [artist] : known
        for name in by {
            let a = artists[name.lowercased()] ?? Acc(name, nil, e.track_id)
            a.plays += 1; a.minutes += min; if a.trackId == nil { a.trackId = e.track_id }; artists[name.lowercased()] = a
        }
        if let album = trimmed(e.album) {
            let bk = "\(album.lowercased())|\(by[0].lowercased())"
            let b = albums[bk] ?? Acc(album, by[0], e.track_id)
            b.plays += 1; b.minutes += min; if b.trackId == nil { b.trackId = e.track_id }; albums[bk] = b
        }
        if let id = e.track_id, let g = firstGenre(genreOf(id)) {
            let gk = g.lowercased()
            let x = genres[gk] ?? Acc(g, nil, e.track_id)
            x.plays += 1; x.minutes += min; genres[gk] = x
        }
    }
    func counts(_ m: [String: Acc]) -> [RewindCount] {
        ranked(m).prefix(n).map { RewindCount(name: $0.1.name, plays: $0.1.plays, minutes: Int($0.1.minutes.rounded()), trackId: $0.1.trackId, artist: $0.1.artist) }
    }
    let topSongs = ranked(songs).prefix(n).map { k, s in
        RewindSong(title: s.name, artist: songArtist[k] ?? "Unknown artist", trackId: s.trackId, plays: s.plays, minutes: Int(s.minutes.rounded()))
    }
    let peak = plays.isEmpty ? -1 : (months.firstIndex(of: months.max() ?? 0) ?? -1)
    let best = day.max() ?? 0
    let styleIdx = day.firstIndex(of: best) ?? 0
    return Rewind(
        year: year,
        plays: plays.count,
        minutes: Int((Double(ms) / 60000).rounded()),
        songs: songs.count,
        artists: artists.count,
        topSongs: Array(topSongs),
        topArtists: counts(artists),
        topAlbums: counts(albums),
        topGenres: counts(genres),
        months: months.map { Int($0.rounded()) },
        peakMonth: peak,
        style: ListeningStyle(rawValue: styleIdx) ?? .night,
        styleShare: plays.isEmpty ? 0 : Double(best) / Double(plays.count)
    )
}
