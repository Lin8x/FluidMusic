import Foundation

// What to bring from an import file: which playlists and songs, from when, in
// what order and how many. Leaving it all alone brings everything. The same
// rules as the desktop app's choose.ts.

enum ImportPeriod: String, CaseIterable {
    case any = "Any time", month = "In the past month", year = "In the past year", years5 = "In the past 5 years", between = "Between two years"
}

enum ImportOrder: String, CaseIterable {
    case same = "Same as now", newest = "Newest first", oldest = "Oldest first"
}

/// The most songs from each playlist; 0 is all of them.
let mostSongs = [0, 25, 50, 100, 250, 500, 1000]

/// The most all songs take together once they're downloaded, in MB; 0 is no limit.
let sizeLimits = [0, 250, 500, 1000, 2000, 5000, 10000, 20000, 50000]

/// About what songs take: sound from YouTube is around 128 kbit a second. One you already have takes nothing.
func sizeOf(_ items: [ImportItem]) -> Int64 {
    items.reduce(Int64(0)) { sum, s in
        guard s.track_id == nil else { return sum }
        let ms = s.ms ?? 0
        return sum + (ms > 0 ? ms : 210_000) * 16
    }
}

/// A size for people: "850 MB", "3.4 GB".
func sizeLine(_ bytes: Int64) -> String {
    guard bytes >= 1_000_000_000 else { return "\(Int((Double(bytes) / 1e6).rounded())) MB" }
    let gb = String(format: "%.1f", Double(bytes) / 1e9)
    return "\(gb.hasSuffix(".0") ? String(gb.dropLast(2)) : gb) GB"
}

struct ImportChoice: Equatable {
    var period = ImportPeriod.any
    /// The years of `between`, both included.
    var from = 0
    var to = 0
    var order = ImportOrder.same
    var most = 0
    /// One of `sizeLimits`.
    var size = 0
    /// What's left out: lists by their key ("2"), and songs in them ("2:15").
    var off: Set<String> = []

    mutating func set(_ keys: [String], on: Bool) {
        if on { off.subtract(keys) } else { off.formUnion(keys) }
    }
}

struct ChoiceList: Identifiable {
    /// Its place in the file, or "likes".
    let id: String
    let name: String
    let items: [ImportItem]
}

/// Every list in the file, liked songs first.
func choiceLists(_ r: ImportResult, likesName: String) -> [ChoiceList] {
    (r.likes.isEmpty ? [] : [ChoiceList(id: "likes", name: likesName, items: r.likes)])
        + r.playlists.enumerated().map { ChoiceList(id: "\($0.offset)", name: $0.element.name, items: $0.element.items) }
}

/// The first and last year songs were added, or nil when the file doesn't say.
func yearsAdded(_ r: ImportResult) -> ClosedRange<Int>? {
    let years = (r.likes + r.playlists.flatMap(\.items)).compactMap { i in i.added.flatMap { Int($0.prefix(4)) } }
    guard let from = years.min(), let to = years.max() else { return nil }
    return from...to
}

func chooseEverything(_ r: ImportResult) -> ImportChoice {
    let years = yearsAdded(r)
    return ImportChoice(from: years?.lowerBound ?? 0, to: years?.upperBound ?? 0)
}

/// The first and last day of the period, or nil for any time.
func daysChosen(_ c: ImportChoice, today: Date = Date()) -> (from: String, to: String)? {
    let calendar = Calendar(identifier: .gregorian)
    let from: Date?
    switch c.period {
    case .any: return nil
    case .between: return ("\(min(c.from, c.to))-01-01", "\(max(c.from, c.to))-12-31")
    case .month: from = calendar.date(byAdding: .day, value: -30, to: today)
    case .year: from = calendar.date(byAdding: .year, value: -1, to: today)
    case .years5: from = calendar.date(byAdding: .year, value: -5, to: today)
    }
    let d = calendar.dateComponents([.year, .month, .day], from: from ?? today)
    return (String(format: "%04d-%02d-%02d", d.year ?? 0, d.month ?? 1, d.day ?? 1), "9999-12-31")
}

/// The songs of one list that come along.
func chosenSongs(_ l: ChoiceList, _ c: ImportChoice, today: Date = Date()) -> [ImportItem] {
    if c.off.contains(l.id) { return [] }
    let days = daysChosen(c, today: today)
    var out: [ImportItem] = []
    for (i, s) in l.items.enumerated() where !c.off.contains("\(l.id):\(i)") {
        if let days {
            guard let a = s.added, a >= days.from, a <= days.to else { continue }
        }
        out.append(s)
    }
    if c.order != .same {
        // Songs without a date go last, and songs from the same day keep their order.
        out = out.enumerated().sorted { x, y in
            let (a, b) = (x.element.added, y.element.added)
            if a == b { return x.offset < y.offset }
            guard let a else { return false }
            guard let b else { return true }
            return c.order == .newest ? a > b : a < b
        }.map(\.element)
    }
    return c.most > 0 ? Array(out.prefix(c.most)) : out
}

/// The songs of every list that come along, by list, up to the size limit.
func chosenLists(_ lists: [ChoiceList], _ c: ImportChoice, today: Date = Date()) -> [[ImportItem]] {
    var left = c.size > 0 ? Int64(c.size) * 1_000_000 : Int64.max
    return lists.map { l in
        let items = chosenSongs(l, c, today: today)
        var n = 0
        // The first that doesn't fit ends it.
        while n < items.count, left >= 0 {
            left -= sizeOf([items[n]])
            if left >= 0 { n += 1 }
        }
        return Array(items.prefix(n))
    }
}

/// The file with only what was chosen.
func chooseSongs(_ r: ImportResult, _ c: ImportChoice, today: Date = Date()) -> ImportResult {
    var out = r
    let lists = choiceLists(r, likesName: "")
    let got = Dictionary(uniqueKeysWithValues: zip(lists.map(\.id), chosenLists(lists, c, today: today)))
    out.likes = got["likes"] ?? []
    out.playlists = r.playlists.enumerated().compactMap { i, p in
        var p = p
        p.items = got["\(i)"] ?? []
        return p.items.isEmpty ? nil : p
    }
    return out
}

func countSongs(_ r: ImportResult) -> Int { r.likes.count + r.playlists.reduce(0) { $0 + $1.items.count } }

/// Whether a song's name or artist has all of these words.
func hasWords(_ words: [String], _ title: String?, _ artist: String?) -> Bool {
    if words.isEmpty { return true }
    let hay = fold("\(title ?? "") \(artist ?? "")").lowercased()
    return words.allSatisfy { hay.contains($0) }
}

func searchWords(_ s: String) -> [String] { fold(s).lowercased().split(whereSeparator: \.isWhitespace).map(String.init) }

/// The places in a list of songs with these words in their name or artist.
func searchItems(_ items: [ImportItem], _ words: String) -> [Int] {
    let want = searchWords(words)
    return items.indices.filter { hasWords(want, items[$0].title, items[$0].artist) }
}

// MARK: - The songs that weren't found

enum MissingSort: String, CaseIterable {
    case playlist = "Playlist order", title = "A to Z", artist = "Artist"
}

/// The songs that weren't found with these words in their name or artist, sorted.
func missingSongs(_ songs: [OnlineSong], _ words: String = "", sort: MissingSort = .playlist) -> [OnlineSong] {
    let want = searchWords(words)
    let out = songs.filter { $0.missing && hasWords(want, $0.title, $0.artist) }
    if sort == .playlist { return out }
    // Sorted by names worked out once. Songs without an artist go last.
    let named = out.enumerated().map { i, s in
        (title: fold(s.title ?? "").lowercased(), artist: sort == .artist ? fold(s.artist ?? "").lowercased() : "", i: i, song: s)
    }
    return named.sorted { a, b in
        if a.artist != b.artist {
            if a.artist.isEmpty || b.artist.isEmpty { return b.artist.isEmpty }
            return a.artist < b.artist
        }
        return a.title == b.title ? a.i < b.i : a.title < b.title
    }.map(\.song)
}

/// `gone` back where they were in `old`, among the songs there are `now`; those may have changed meanwhile.
func restored(_ old: [OnlineSong], _ gone: Set<OnlineSong>, _ now: [OnlineSong]) -> [OnlineSong] {
    var rest = now[...]
    let back = old.compactMap { s in gone.contains(s) ? s : rest.popFirst() }
    return back + rest
}

/// Its songs that play from YouTube, to save in your library.
func toSave(_ p: Playlist) -> [SongToGet] {
    (p.online?.songs ?? []).compactMap { s in
        guard s.key == nil, let title = s.title, !title.isEmpty, videoId(s.url) != nil else { return nil }
        return SongToGet(title: title, artist: s.artist, ms: s.ms, url: s.url)
    }
}

extension AppModel {
    /// Takes songs out of a playlist, and returns what puts them back in their places.
    func dropSongs(_ id: String, _ songs: [OnlineSong]) -> () -> Void {
        let gone = Set(songs)
        let old = viewData.playlists.first(where: { $0.id == id })?.online?.songs ?? []
        editSongs(id) { l in l.removeAll { gone.contains($0) } }
        return { self.editSongs(id) { l in l = restored(old, gone, l) } }
    }

    /// Takes one song out of a playlist, and returns what puts it back in its place.
    func dropSong(_ id: String, _ song: OnlineSong) -> () -> Void {
        guard let at = viewData.playlists.first(where: { $0.id == id })?.online?.songs.firstIndex(of: song) else { return {} }
        editSongs(id) { $0.remove(at: at) }
        return { self.editSongs(id) { $0.insert(song, at: min(at, $0.count)) } }
    }

    private func editSongs(_ id: String, _ f: (inout [OnlineSong]) -> Void) {
        update { d in
            var c = d
            guard let i = c.playlists.firstIndex(where: { $0.id == id }), var songs = c.playlists[i].online?.songs else { return c }
            f(&songs)
            c.playlists[i].online?.songs = songs
            return c
        }
    }
}
