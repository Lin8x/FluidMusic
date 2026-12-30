import SwiftUI

// Tells instrumentals (and karaoke or backing tracks) apart by what they are
// called: "(Instrumental)", "Off Vocal", "Inst.", "カラオケ" and the other ways
// music says "without the singing". Only words that say it on their own count
// anywhere in a title; ones that are also ordinary song names ("Karaoke",
// "Minus One") count only in brackets or after a dash. A genre with
// "Instrumental" in it, or an album of instrumentals, says it too. The same
// rules, and the same patterns, as the desktop app's lib/instrumental.ts and
// Android's Instrumental.kt.

private struct Pattern {
    let re: NSRegularExpression?
    init(_ p: String) { re = try? NSRegularExpression(pattern: p) }

    func matches(_ s: String) -> Bool { re?.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil }

    func removed(from s: String, with t: String = " ") -> String {
        re?.stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: t) ?? s
    }

    /// What each match caught in its first group that caught something.
    func inner(_ s: String) -> [String] {
        (re?.matches(in: s, range: NSRange(s.startIndex..., in: s)) ?? []).map { m in
            (1..<m.numberOfRanges).compactMap { Range(m.range(at: $0), in: s) }.first.map { String(s[$0]).trimmingCharacters(in: .whitespaces) } ?? ""
        }
    }
}

/// Words that say it wherever they are in the title.
private let says = Pattern(
    "(?:^|[^a-z])(?:"
        + "(?:in)?strumental(?:e|es|s|is|ny|na|version|versionen|fassung|musik)?"
        + "|off[ -]?vocals?|vocals?[ -]off|vocals? removed|(?:no|without|minus|w/o) (?:the )?(?:lead )?vocals?"
        + "|backing[ -]?tracks?|type beat|(?:karaoke|minus[ -]?one|playback) (?:version|ver|track|mix|edit)"
        + ")(?![a-z])"
        + "|インストゥルメンタル|インストルメンタル|インスト(?![ーラア])|オフ[ ・]?ボーカル|オフボ|歌なし"
        + "|伴奏|纯音乐|純音樂|純音楽|반주|인스트|инструментал|минусовк"
        + "|[^ ] (?:inst\\.|カラオケ|караоке)$")
/// Words that say it only in brackets or on their own after a dash.
private let terms = "(?:karaoke|instr?|minus[ -]?one|bgm|beat only|sin vo(?:z|ces)|sem vo(?:z|zes)|sans (?:voix|paroles)|senza voce|ohne gesang)"
private let marked = Pattern("(?:^|[^a-z])\(terms)(?![a-z])|カラオケ|караоке|노래방|^(?:mr|playback|минус)$")
private let alone = Pattern("^(?:\(terms)|カラオケ|караоке|노래방|mr|playback|минус)[. ]*$")
/// Says there is singing after all, or that the music was taken out instead.
private let sung = Pattern(
    "non[ -]?instrumental|not (?:an )?instrumental|(?:no|without|minus|with|w/) ?(?:an? |the )?instrumental"
        + "|with (?:lead |guide )?vocals?(?![a-z])|vocals? only|acapp?ella|a cappella|無伴奏|无伴奏|무반주")
private let albumPart = Pattern("^(?:the |official )?(?:instrumentals?|inst\\.?|karaoke|off vocal|backing tracks?)(?: (?:versions?|ver\\.?|edition|album|tracks|mixes))?$")
private let albumAll = Pattern("(?:^instrumental|(?:^|[^a-z])instrumentals)(?: (?:versions?|edition|album))?$")
private let albumMixed = Pattern("[+&]|(?:^|[^a-z])(?:and|with|plus)(?![a-z])")
private let genres = Pattern("instrumental|karaoke|backing track|カラオケ")

private let brackets = Pattern("[(\\[\\{【「『〈《]([^)\\]\\}】」』〉》]*)[)\\]\\}】」』〉》]|[~〜]([^~〜]+)[~〜]")
private let guests = Pattern("[(\\[] ?(?:feat|ft|featuring)[. ][^)\\]]*[)\\]]")
private let dash = Pattern(" [-–—|] ")
private let spaces = Pattern("\\s+")

/// Lower case, with full-width letters and brackets made plain, and single spaces.
private func plain(_ s: String) -> String {
    spaces.removed(from: s.precomposedStringWithCompatibilityMapping.lowercased()).trimmingCharacters(in: .whitespaces)
}

/// What comes after a dash, without its brackets.
private func afterDash(_ s: String) -> [String] {
    let t = spaces.removed(from: brackets.removed(from: s)).trimmingCharacters(in: .whitespaces)
    return dash.removed(from: t, with: "\n").components(separatedBy: "\n").dropFirst().map { $0.trimmingCharacters(in: .whitespaces) }
}

private func detect(_ title: String, _ artist: String, _ album: String, _ genre: String) -> Bool {
    let t = plain(guests.removed(from: plain(title)))
    if sung.matches(t) { return false }
    if says.matches(t) || brackets.inner(t).contains(where: marked.matches) { return true }
    // "Drake - Karaoke" is a song called Karaoke; "Low Tide - Karaoke" is one without the singing.
    let by = plain(artist)
    let named = !by.isEmpty && t.hasPrefix(by + " ") && dash.matches(String(t.dropFirst(by.count).prefix(3)))
    if !named && afterDash(t).contains(where: alone.matches) { return true }
    let g = plain(genre)
    if genres.matches(g) && !sung.matches(g) { return true }
    let a = plain(album)
    if sung.matches(a) { return false }
    return (brackets.inner(a) + afterDash(a)).contains(where: albumPart.matches) || (albumAll.matches(a) && !albumMixed.matches(a))
}

/// Answers so far: lists ask about the same songs each time they're drawn.
private let known: NSCache<NSString, NSNumber> = {
    let c = NSCache<NSString, NSNumber>()
    c.countLimit = 50_000
    return c
}()

/// Whether a song's name (or its album or genre) says it has no singing.
func isInstrumental(_ title: String?, artist: String? = nil, album: String? = nil, genre: String? = nil) -> Bool {
    let key = [title, artist, album, genre].map { $0 ?? "" }.joined(separator: "\n") as NSString
    if let v = known.object(forKey: key) { return v.boolValue }
    let v = detect(title ?? "", artist ?? "", album ?? "", genre ?? "")
    known.setObject(NSNumber(value: v), forKey: key)
    return v
}

extension Track {
    /// A radio station or podcast never is one, whatever it's called.
    var instrumental: Bool { radio == nil && podcast == nil && isInstrumental(title, artist: artist, album: album, genre: genre) }
}

extension ExternalHit {
    var instrumental: Bool { isInstrumental(title, artist: artist) }
}

extension ArtistSong {
    /// By its name on the list, or your copy's details.
    var instrumental: Bool { isInstrumental(title, artist: artist, album: release) || mine?.instrumental == true }
}

/// Which songs to show.
enum Vocals: String, CaseIterable {
    case all = "All songs", only = "Only instrumentals", without = "No instrumentals"

    func fits(_ instrumental: Bool) -> Bool { self == .all || instrumental == (self == .only) }
}

/// The label under a song's title.
struct InstrumentalTag: View {
    @Environment(\.pal) private var pal

    var body: some View {
        Text("Instrumental").font(.caption2.weight(.semibold)).foregroundStyle(pal.muted).lineLimit(1)
            .padding(.horizontal, 5).padding(.vertical, 1)
            .overlay(RoundedRectangle(cornerRadius: 5).stroke(pal.muted.opacity(0.5), lineWidth: 1))
            .fixedSize()
    }
}

/// The line under a song's title, with the label before it when it's an instrumental.
struct SongLine<Line: View>: View {
    let instrumental: Bool
    @ViewBuilder let line: Line

    var body: some View {
        if instrumental {
            HStack(spacing: 6) {
                InstrumentalTag()
                line
            }
        } else {
            line
        }
    }
}

/// Only instrumentals, or none; tap again for all songs. Hidden while there are none to filter.
struct VocalsChips: View {
    @Environment(\.pal) private var pal
    let any: Bool
    @Binding var value: Vocals

    var body: some View {
        if any || value != .all {
            HStack(spacing: 8) {
                ForEach([Vocals.only, .without], id: \.self) { v in
                    let on = value == v
                    Button { value = on ? .all : v } label: {
                        Text(v.rawValue).font(.subheadline.weight(.semibold)).lineLimit(1)
                            .padding(.horizontal, 14).padding(.vertical, 7)
                            .foregroundStyle(on ? pal.bg : pal.ink)
                            .background(on ? pal.ink : pal.card, in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
        }
    }
}
