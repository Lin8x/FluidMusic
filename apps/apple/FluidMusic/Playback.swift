import Foundation

// Pure helpers for the player: ReplayGain, crossfade and gapless timing,
// podcast speed, and LRC lyrics. The same rules as the web app
// (apps/desktop/src/lib/playback.ts and lrc.ts); tested in LogicTests.

let CROSSFADES = [0, 3, 6, 12]
/// When you press a song, the old one fades out this fast, so the new one still starts soon.
let PICK_FADE_OUT = 0.4
/// ... and the new one fades in over this long.
let PICK_FADE_IN = 1.5
let PODCAST_SPEEDS: [Double] = [1, 1.25, 1.5, 2]

/// Volume factor for "Even out volume": the track's ReplayGain (hundredths of
/// a dB), falling back to the album's. 1 when it's off or there's no tag.
func gainFactor(_ t: Track?, on: Bool) -> Double {
    guard on, let t else { return 1 }
    return gainFactor(track: t.gain_track, album: t.gain_album)
}

func gainFactor(track: Double?, album: Double?) -> Double {
    guard let g = track ?? album, g.isFinite else { return 1 }
    return pow(10, g / 2000)
}

/// The player volume: your volume × ReplayGain × fade, never above 1.
func deckVolume(_ user: Double, _ factor: Double, _ fade: Double = 1) -> Double {
    let v = user * factor * fade
    return v.isFinite ? max(0, min(1, v)) : 0
}

/// Equal-power fade gains at progress p (0 → start, 1 → done).
func fadeGains(_ p: Double) -> (out: Double, incoming: Double) {
    let x = max(0, min(1, p))
    return (cos(x * .pi / 2), sin(x * .pi / 2))
}

/// Start loading the next song this many seconds before it's needed.
let PRELOAD_SECONDS = 20.0
/// Gapless: when this close to the end, the next song is scheduled.
let GAPLESS_WINDOW = 0.6
/// Gapless: start the next song this much before the end, to cover startup.
let GAPLESS_LEAD = 0.04

struct TransitionInput {
    /// Current position and length in media seconds.
    var position: Double
    var duration: Double
    /// Playback rate (podcast speed); remaining time is in real seconds.
    var rate: Double = 1
    /// Crossfade setting in seconds (0 = off).
    var crossfade: Double = 0
    var gapless = true
    /// There's a next item that can be loaded ahead (not live radio, not repeat-one).
    var hasNext = true
    /// Crossfading is allowed between these two items (not for podcasts).
    var canFade = true
}

enum TransitionPlan: Equatable {
    /// Nothing to do yet.
    case idle
    /// Load the next item ahead.
    case preload
    /// Start the next item now and fade over this many seconds.
    case fade(Double)
    /// Start the next item in this many seconds with no fade (gapless).
    case schedule(Double)
}

/// Fade length for a song of this length: the setting, at most half the song.
func fadeLength(_ crossfade: Double, _ durationReal: Double) -> Double {
    guard crossfade > 0, durationReal > 0 else { return 0 }
    return min(crossfade, durationReal / 2)
}

/// What the player should do about the next item at this moment.
func planTransition(_ i: TransitionInput) -> TransitionPlan {
    guard i.hasNext, i.duration > 0, i.duration.isFinite else { return .idle }
    let rate = i.rate > 0 ? i.rate : 1
    let remaining = max(0, (i.duration - i.position) / rate)
    let fade = i.canFade ? fadeLength(i.crossfade, i.duration / rate) : 0
    if fade > 0 {
        if remaining <= fade { return .fade(max(0.05, remaining)) }
        return remaining <= fade + PRELOAD_SECONDS ? .preload : .idle
    }
    if i.gapless && remaining <= GAPLESS_WINDOW { return .schedule(max(0, remaining - GAPLESS_LEAD)) }
    // Without gapless the next song still loads early; it starts when this one ends.
    return remaining <= PRELOAD_SECONDS ? .preload : .idle
}

/// Whether the next item goes into the AVQueuePlayer now. AVQueuePlayer moves
/// on to a queued item without a gap, so with gapless off it's only queued for
/// a crossfade; otherwise the next song loads when this one ends.
func shouldQueueNext(_ plan: TransitionPlan, gapless: Bool) -> Bool {
    switch plan {
    case .idle: return false
    case .preload: return gapless
    case .fade, .schedule: return true
    }
}

/// 1× → 1.25× → 1.5× → 2× → 1×.
func nextSpeed(_ s: Double) -> Double {
    guard let i = PODCAST_SPEEDS.firstIndex(of: s) else { return PODCAST_SPEEDS[0] }
    return PODCAST_SPEEDS[(i + 1) % PODCAST_SPEEDS.count]
}

/// "1×", "1.25×".
func speedLabel(_ s: Double) -> String {
    (s == s.rounded() ? String(Int(s)) : String(s)) + "×"
}

// MARK: - LRC lyrics

struct LrcLine: Equatable {
    /// Seconds from the start of the song.
    var t: Double
    var text: String
}

/// Reads a "[mm:ss.xx]" style tag at the start of `c` from `start` (with `close`
/// as the closing bracket). Returns the time and the index just after the tag.
private func readTimeTag(_ c: [Character], _ start: Int, open: Character, close: Character) -> (Double, Int)? {
    var i = start
    guard i < c.count, c[i] == open else { return nil }
    i += 1
    func digits() -> String {
        var s = ""
        while i < c.count, c[i] >= "0", c[i] <= "9" { s.append(c[i]); i += 1 }
        return s
    }
    let mm = digits()
    guard (1...3).contains(mm.count), i < c.count, c[i] == ":" else { return nil }
    i += 1
    let ss = digits()
    guard (1...2).contains(ss.count), i < c.count else { return nil }
    var frac = 0.0
    if c[i] == "." || c[i] == ":" {
        i += 1
        let f = digits()
        guard (1...3).contains(f.count) else { return nil }
        frac = Double(Int(f) ?? 0) / pow(10, Double(f.count))
    }
    guard i < c.count, c[i] == close else { return nil }
    i += 1
    let t = Double(Int(mm) ?? 0) * 60 + Double(Int(ss) ?? 0) + frac
    return (t, i)
}

/// Parses LRC text into lines sorted by time. A line can carry several times
/// ("[00:12.00][01:30.00]chorus"). Tags like [ar:...] are skipped, word
/// timings (<00:12.34>) are dropped, and [offset:+250] (milliseconds, positive
/// means earlier) is applied.
func parseLrc(_ text: String) -> [LrcLine] {
    var out: [(LrcLine, Int)] = []
    var n = 0
    var offset = 0.0
    let rows = text.replacingOccurrences(of: "\r", with: "").split(separator: "\n", omittingEmptySubsequences: false)
    for raw in rows {
        let line = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let lower = line.lowercased()
        if lower.hasPrefix("[offset:") && lower.hasSuffix("]") {
            let inner = line.dropFirst("[offset:".count).dropLast().trimmingCharacters(in: .whitespaces)
            if let ms = Int(inner) {
                offset = Double(ms) / 1000
                continue
            }
        }
        let c = Array(line)
        var times: [Double] = []
        var i = 0
        while let tag = readTimeTag(c, i, open: "[", close: "]") {
            times.append(tag.0)
            i = tag.1
        }
        if times.isEmpty { continue }
        // Drop word timings, then collapse whitespace.
        var words = ""
        var j = i
        while j < c.count {
            if c[j] == "<", let tag = readTimeTag(c, j, open: "<", close: ">") {
                j = tag.1
                continue
            }
            words.append(c[j])
            j += 1
        }
        let cleaned = words.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        for t in times {
            out.append((LrcLine(t: t, text: cleaned), n))
            n += 1
        }
    }
    // Stable: lines with the same time stay in file order.
    out.sort { a, b in a.0.t != b.0.t ? a.0.t < b.0.t : a.1 < b.1 }
    return out.map { LrcLine(t: max(0, $0.0.t - offset), text: $0.0.text) }
}

/// Index of the line being sung at `pos` seconds, or -1 before the first one.
/// Lines light up 50 ms early, so they never feel late.
func activeLine(_ lines: [LrcLine], _ pos: Double) -> Int {
    var lo = 0, hi = lines.count - 1, found = -1
    while lo <= hi {
        let mid = (lo + hi) / 2
        if lines[mid].t <= pos + 0.05 {
            found = mid
            lo = mid + 1
        } else {
            hi = mid - 1
        }
    }
    return found
}

/// Plain lyrics as lines (blank lines kept as stanza breaks).
func plainLines(_ text: String) -> [String] {
    text.replacingOccurrences(of: "\r", with: "").split(separator: "\n", omittingEmptySubsequences: false)
        .map { $0.trimmingCharacters(in: .whitespaces) }
}
