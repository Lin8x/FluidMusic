import Foundation

// Every artist has a page. One in your library opens with your songs; anyone
// else opens by name, with what can be found of theirs online. The names on a
// song each open their own page. The same rules as Android's ArtistPages.kt
// and the desktop app's artistPages.ts.

/// An artist to open: by id when they're in your library, else by name.
struct ArtistTarget: Hashable {
    var name: String
    var id: Int64?
}

/// A piece of a credit line: an artist's name to press, or the text between two of them.
struct NamePart: Hashable {
    var text: String
    var to: ArtistTarget?
}

/// What a song says when it doesn't know who it's by, or names a service.
private let nobody: Set<String> = ["unknown artist", "various artists", "youtube", "unknown"]

private func matcher(_ pattern: String, ignoringCase: Bool = true) -> NSRegularExpression {
    // The patterns are the fixed ones in this file.
    try! NSRegularExpression(pattern: pattern, options: ignoringCase ? [.caseInsensitive] : [])
}

private extension NSRegularExpression {
    func replace(_ s: String, with t: String) -> String {
        stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: t)
    }

    func first(_ s: String) -> String? {
        firstMatch(in: s, range: NSRange(s.startIndex..., in: s)).flatMap { Range($0.range, in: s) }.map { String(s[$0]) }
    }

    func split(_ s: String) -> [String] {
        var out: [String] = []
        var at = s.startIndex
        for m in matches(in: s, range: NSRange(s.startIndex..., in: s)) {
            guard let r = Range(m.range, in: s) else { continue }
            out.append(String(s[at..<r.lowerBound]))
            at = r.upperBound
        }
        return out + [String(s[at...])]
    }
}

private func trimmed(_ s: String) -> String { s.trimmingCharacters(in: .whitespacesAndNewlines) }

private let topic = matcher("\\s+-\\s+Topic\\s*$")
private let vevo = matcher("(\\S)VEVO\\s*$", ignoringCase: false)
private let vevoKey = matcher("(\\S)vevo\\s*$")
private let nonWord = matcher("[^\\p{L}\\p{N}]+")

/// The name without what YouTube adds to an artist's channel.
func plainName(_ name: String) -> String {
    trimmed(vevo.replace(topic.replace(name, with: ""), with: "$1"))
}

/// An artist's name for comparing; one written only in symbols ("!!!") is compared as it is.
func artistNameKey(_ name: String) -> String {
    let plain = vevoKey.replace(topic.replace(name, with: ""), with: "$1").replacingOccurrences(of: "&", with: " and ")
    let key = trimmed(nonWord.replace(fold(plain).lowercased(), with: " "))
    return key.isEmpty ? trimmed(name).lowercased() : key
}

/// The names in a credit, each opening its own page.
func nameParts(_ text: String, _ artists: [ArtistTarget]) -> [NamePart] {
    if text.isEmpty { return [] }
    if artists.isEmpty || nobody.contains(trimmed(text).lowercased()) { return [NamePart(text: text)] }
    if artists.count == 1 { return [NamePart(text: text, to: artists[0])] }
    var out: [NamePart] = []
    var at = text.startIndex
    for a in artists {
        guard let r = text.range(of: a.name, range: at..<text.endIndex) else {
            // A name that isn't in the text as it's known (merged into another): list the artists instead.
            return artists.enumerated().flatMap { n, x in (n > 0 ? [NamePart(text: ", ")] : []) + [NamePart(text: x.name, to: x)] }
        }
        if r.lowerBound > at { out.append(NamePart(text: String(text[at..<r.lowerBound]))) }
        out.append(NamePart(text: a.name, to: a))
        at = r.upperBound
    }
    if at < text.endIndex { out.append(NamePart(text: String(text[at...]))) }
    return out
}

/// The names in a credit found online, like "Okon, Tide Pool feat. Salt Flats". `known` are your artists, in lower case.
func nameParts(_ text: String?, known: Set<String> = []) -> [NamePart] {
    nameParts(text ?? "", splitCredit(text ?? "", known: known).map { ArtistTarget(name: $0) })
}

extension Track {
    /// The artist line in parts. A station or a podcast isn't by an artist.
    func nameParts(known: @autoclosure () -> Set<String> = []) -> [NamePart] {
        if radio != nil || podcast != nil { return [NamePart(text: displayArtist)] }
        if allArtists.isEmpty { return FluidMusic.nameParts(displayArtist, known: known()) }
        return FluidMusic.nameParts(displayArtist, allArtists.map { ArtistTarget(name: $0.name, id: $0.id) })
    }
}

extension Album {
    func nameParts(known: @autoclosure () -> Set<String> = []) -> [NamePart] {
        let name = album_artist ?? "Unknown artist"
        guard let id = album_artist_id else { return FluidMusic.nameParts(name, known: known()) }
        return FluidMusic.nameParts(name, [ArtistTarget(name: name, id: id)])
    }
}

/// Whether a song found online is by this artist: they're in its credit, or its title starts with their name ("Okon - Low Tide").
func foundIsBy(_ name: String, artist: String?, title: String) -> Bool {
    let want = " \(artistNameKey(name)) "
    if let artist, " \(artistNameKey(artist)) ".contains(want) { return true }
    guard let dash = title.range(of: " - ") else { return false }
    return " \(artistNameKey(String(title[..<dash.lowerBound]))) ".contains(want)
}

// MARK: - Online

/// One album, EP or single by an artist.
struct ArtistAlbum: Codable, Hashable {
    var title: String
    /// single, ep or album.
    var kind: String
    /// The day it came out, as YYYY-MM-DD.
    var date: String
    var image: String
    var url: String

    var sub: String { "\(["single": "Single", "ep": "EP"][kind] ?? "Album") · \(date.prefix(4))" }
}

/// An artist's photo and releases, for someone who may not be in your library (server external.rs).
struct ArtistProfile: Codable {
    var picture: String?
    var albums: [ArtistAlbum] = []
    var lookups: [Lookup] = []
}

// MARK: - Telling the names in a credit apart (core/src/credits.rs explains the rules)

private let oneArtist: Set<String> = [
    "blood, sweat & tears", "bob marley & the wailers", "crosby, stills & nash", "crosby, stills, nash & young",
    "dave dee, dozy, beaky, mick & tich", "derek & the dominos", "earth, wind & fire", "emerson, lake & palmer",
    "florence + the machine", "hootie & the blowfish", "invisible, inc.", "iron & wine", "kc & the sunshine band",
    "lambert, hendricks & ross", "medeski, martin & wood", "mumford & sons", "now, now", "oh, sleeper",
    "peter, bjorn & john", "peter, paul & mary", "portugal, the man", "simon & garfunkel", "sly & the family stone",
    "the good, the bad & the queen", "the mamas & the papas", "tyler, the creator", "up, bustle & out",
]
private let suffix = matcher("^(jr\\.?|sr\\.?|ii|iii|iv|inc\\.?|ltd\\.?|llc)$")
private let backing = matcher("^(sons|friends|co\\.?|company|orchestra|band|family|crew)$")
private let backingStart = matcher("^(the|his|her|their) ")
private let strongCut = matcher(" [(\\[](?:feat\\.?|ft\\.?|featuring) | \\(with | (?:feat\\.?|ft\\.?|featuring|vs\\.?) |;| / ")
private let strongOpen = matcher("[(\\[](?=(?:feat|ft|with))")
private let weakCut = matcher(" [&+x×] ")
private let andCut = matcher(" (?:&|and) ")
private let andStart = matcher("^(?:&|and) ")
private let oneAnd = matcher(", (?:and|&) | and ")
private let comma = matcher("(?<!\\d),|,(?!\\d)")

private func isOne(_ name: String) -> Bool { oneArtist.contains(oneAnd.replace(name.lowercased(), with: " & ")) }

/// Cuts and trims; nil when a cut would leave an empty name.
private func cut(_ s: String, _ by: NSRegularExpression) -> [String]? {
    let parts = by.split(s).map(trimmed)
    return parts.contains("") ? nil : parts
}

private func strong(_ raw: String) -> [String] {
    guard let parts = cut(raw, strongCut), parts.count > 1 else { return [raw] }
    // "(feat. B)": the bracket isn't part of B's name.
    guard let open = strongOpen.first(raw) else { return parts }
    let close = open == "(" ? ")" : "]"
    return parts.enumerated().map { i, p in
        guard i > 0, p.hasSuffix(close) else { return p }
        let bare = trimmed(String(p.dropLast()))
        return bare.isEmpty ? p : bare
    }
}

private func weak(_ name: String, _ known: Set<String>) -> [String] {
    guard let parts = cut(name, weakCut), parts.count > 1, !isOne(name) else { return [name] }
    func has(_ p: String) -> Bool { known.contains(p.lowercased()) }
    let ok = parts.contains(where: has) && parts.dropFirst().allSatisfy { has($0) || (backing.first($0) == nil && backingStart.first($0) == nil) }
    return ok ? parts : [name]
}

private func commas(_ name: String, _ known: Set<String>) -> [String] {
    if isOne(name) { return [name] }
    let bits = comma.split(name)
    if bits.count == 1 { return weak(name, known) }
    func joined(_ i: Int, _ j: Int) -> String { trimmed(bits[i...j].joined(separator: ",")) }
    var parts: [String] = []
    var i = 0
    while i < bits.count {
        var j = bits.count - 1
        while j > i && !isOne(joined(i, j)) { j -= 1 }
        while j + 1 < bits.count && suffix.first(trimmed(bits[j + 1])) != nil { j += 1 }
        parts.append(joined(i, j))
        i = j + 1
    }
    if parts.count == 1 { return weak(name, known) }
    if parts.contains("") { return [name] }
    // The end of a list: "A, B & C", "A, B and C", "A, B, and C".
    let last = trimmed(andStart.replace(parts[parts.count - 1], with: ""))
    let halves = isOne(last) ? nil : cut(last, andCut)
    var end = [last]
    if let halves, halves.count == 2, backing.first(halves[1]) == nil { end = halves }
    return parts.dropLast().flatMap { weak($0, known) } + end
}

/// The artists in an artist tag, in order, each once.
func splitCredit(_ raw: String, known: Set<String> = []) -> [String] {
    if trimmed(raw).isEmpty { return [] }
    if isOne(raw) { return [raw] }
    var seen = Set<String>()
    return strong(raw).flatMap { commas($0, known) }.filter { seen.insert($0).inserted }
}
