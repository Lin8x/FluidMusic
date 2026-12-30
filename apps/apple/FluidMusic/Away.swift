import Foundation

// "Connect away from home": what the server's /api/away says. The words of
// the guide come from the server too (guide/away.json), so every app and the
// command line show the same steps.

/// One way in from outside. `working` is nil when only a test can tell.
struct AwayWay: Codable, Identifiable, Equatable {
    let kind: String
    let name: String
    let url: String
    let gate: Bool
    var working: Bool?
    var problem: String?
    var id: String { kind }
}

/// How far a setup is. `step`: "tunnel", "gate", "address" or "connect".
struct AwayJob: Codable, Equatable {
    let step: String
    let gate: Bool
    let done: Bool
    var problem: String?
}

/// `no_easy`: why the easy setup can't run on this server, if it can't.
struct AwayState: Codable {
    let ways: [AwayWay]
    var job: AwayJob?
    var no_easy: String?
}

struct AwayStep: Codable {
    let title: String
    let text: String
    var why: String?
    /// What the button says, and where it goes.
    var open: [String]?
    var copy: [[String]]?
}

struct AwayMethod: Codable, Identifiable {
    let id: String
    var kind: String?
    let name: String
    var tag: String?
    let line: String
    var warn: String?
    let need: String
    let time: String
    var steps: [AwayStep]?
    /// What its address looks like.
    var address: String?
}

struct AwayBox: Codable {
    let what: String
    let name: String
}

struct AwayLinks: Codable {
    let account: String
    let tokens: String
    let setup: String
    let small: String
}

struct AwayGuide: Codable {
    let token: [AwayBox]
    let links: AwayLinks
    let easy: [AwayStep]
    let methods: [AwayMethod]
}

/// What stays at the provider after turning a way off.
struct AwayLeft: Codable {
    let tunnel: String
    let address: String
    let gate: Bool
}

struct AwayOff: Codable { var left: AwayLeft? }
struct AwayDomains: Codable { let domains: [String]; let more: Bool }
struct AwayHost: Codable { let host: String }
struct AwayMore: Codable { let more: Bool }

/// Where the easy setup is. Kept while the app is in the background, since two
/// steps happen in the browser. It never holds a token.
struct AwayEasy {
    enum Step { case account, create, paste, domain, key, list, making, test, clean }
    var step = Step.account
    var domains: [String] = []
    var more = false
    var domain = ""
    var host = ""
    var gate = true

    @MainActor static var kept: AwayEasy?
}

enum AwayMark { case done, now, failed, waiting }

/// The lines shown while it's being set up, with how each one is doing.
func awayProgress(_ job: AwayJob?, gate: Bool) -> [(step: String, mark: AwayMark)] {
    let steps = ["tunnel", "gate", "address", "connect"].filter { $0 != "gate" || gate }
    let at = job.flatMap { steps.firstIndex(of: $0.step) } ?? 0
    return steps.enumerated().map { i, s in
        if job?.done == true || i < at { return (s, .done) }
        if i > at { return (s, .waiting) }
        return (s, job?.problem == nil ? .now : .failed)
    }
}
