import Foundation

// Plugins: import tools, free music sources and lyrics sites that your server
// runs (see server/src/plugins). This app only shows them, turns them on and
// off, and asks them for songs, playlists and lyrics. Plugins are never used
// in decoy mode, and every site they reach is listed in Privacy.

struct PluginField: Codable, Equatable, Identifiable {
    var key: String
    var label: String
    var secret: Bool = false
    var help: String?
    /// The value, except secrets: those only say whether they're set.
    var value: String?
    var set: Bool = false
    var id: String { key }
}

/// One plugin, installed or in the catalog. `kind` is Import, Source or Lyrics.
struct PluginView: Codable, Equatable, Identifiable {
    var id: String
    var name: String
    var by: String = ""
    var version: String = ""
    var kind: String = "Source"
    var about: String = ""
    var perms: [String] = []
    /// Came with FluidMusic and was reviewed.
    var reviewed: Bool = true
    var installed: Bool = false
    var on: Bool = false
    var crashes: Int = 0
    var error: String?
    var settings: [PluginField] = []
    var color: String = "#30B0C7"

    init(id: String, name: String, on: Bool = false, crashes: Int = 0, error: String? = nil, settings: [PluginField] = []) {
        self.id = id
        self.name = name
        self.on = on
        self.crashes = crashes
        self.error = error
        self.settings = settings
    }

    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        by = try c.decodeIfPresent(String.self, forKey: .by) ?? ""
        version = try c.decodeIfPresent(String.self, forKey: .version) ?? ""
        kind = try c.decodeIfPresent(String.self, forKey: .kind) ?? "Source"
        about = try c.decodeIfPresent(String.self, forKey: .about) ?? ""
        perms = try c.decodeIfPresent([String].self, forKey: .perms) ?? []
        reviewed = try c.decodeIfPresent(Bool.self, forKey: .reviewed) ?? true
        installed = try c.decodeIfPresent(Bool.self, forKey: .installed) ?? false
        on = try c.decodeIfPresent(Bool.self, forKey: .on) ?? false
        crashes = try c.decodeIfPresent(Int.self, forKey: .crashes) ?? 0
        error = try c.decodeIfPresent(String.self, forKey: .error)
        settings = try c.decodeIfPresent([PluginField].self, forKey: .settings) ?? []
        color = try c.decodeIfPresent(String.self, forKey: .color) ?? "#30B0C7"
    }
}

struct PluginList: Codable, Equatable {
    var installed: [PluginView]
    var catalog: [PluginView]
}

struct PluginFileResult: Codable { var installed: Bool; var plugin: PluginView }
struct PluginProblem: Codable { var plugin: String; var name: String?; var error: String? }
struct PluginSongs: Codable { var suggestions: [Suggestion]; var lookups: [Lookup]; var problems: [PluginProblem]? }
struct PluginLyrics: Codable { var lyrics: String?; var source: String?; var lookups: [Lookup] }
struct LookupsOnly: Codable { var lookups: [Lookup]? }

/// PUT /api/plugins/{id}: what to change.
struct PluginChange: Codable {
    var on: Bool?
    var settings: [String: String]?
}

struct PluginImportRequest: Codable, Equatable {
    var url: String
    var spotify: ExternalKey?
    var soundcloud: ExternalKey?
}

func pluginKindLabel(_ kind: String) -> String {
    switch kind {
    case "Import": return "Import"
    case "Lyrics": return "Lyrics"
    default: return "Music source"
    }
}

enum PluginState { case on, off, waiting, stopped }

/// What its row says: on, off, needs settings, or stopped after errors.
func pluginStatus(_ p: PluginView) -> (String, PluginState) {
    if let e = p.error, !p.on { return ("Turned off after \(p.crashes) errors in a row: \(e)", .stopped) }
    if !p.on { return ("Off", .off) }
    if p.settings.contains(where: { !$0.set }) { return ("Needs its settings", .waiting) }
    if let e = p.error { return ("Last try failed: \(e)", .waiting) }
    return ("On", .on)
}

extension Settings {
    /// A playlist link, with Spotify and SoundCloud keys from Settings › Services.
    func importRequest(_ url: String) -> PluginImportRequest {
        func key(_ id: String) -> ExternalKey? {
            let p = prefs(id)
            guard p.on, p.hasKey else { return nil }
            return ExternalKey(client_id: p.clientId.trimmingCharacters(in: .whitespaces), client_secret: p.clientSecret.trimmingCharacters(in: .whitespaces))
        }
        return PluginImportRequest(url: url.trimmingCharacters(in: .whitespacesAndNewlines), spotify: key(ServiceIds.spotify), soundcloud: key(ServiceIds.soundcloud))
    }
}

/// Looks like a playlist or album link someone pasted.
func isLink(_ s: String) -> Bool {
    s.trimmingCharacters(in: .whitespacesAndNewlines).range(of: #"^https://[^\s/]+\.[^\s/]+/\S+$"#, options: .regularExpression) != nil
}
