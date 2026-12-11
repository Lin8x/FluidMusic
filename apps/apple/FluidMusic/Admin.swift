import Foundation

// Server models for admin screens (music folders, backup copies) and imports
// from other services. Property names are the server's JSON names.

// MARK: - Music folders

struct LibraryFolder: Codable, Identifiable, Equatable {
    var path: String
    /// Set in the server's config file (can only be removed there).
    var from_config: Bool
    var songs: Int
    var exists: Bool
    var writable: Bool
    /// False when the OS won't let FluidMusic open it (missing on servers before 0.5.2).
    var readable: Bool?
    var id: String { path }
}

struct LibrariesResult: Codable {
    var libraries: [LibraryFolder]
    var watching: Bool?
    /// True while the library is reading its folders.
    var scanning: Bool?
}

struct DirEntry: Codable, Identifiable, Equatable {
    var path: String
    var name: String
    /// Songs directly inside it.
    var songs: Int
    var id: String { path }
}

struct FsListing: Codable {
    var path: String
    var parent: String?
    var folders: [DirEntry]
}

struct RemovedFolder: Codable { var removed_songs: Int? }

struct ScanResult: Codable {
    struct Lib: Codable { var folder: String; var added: Int; var updated: Int; var removed: Int; var failed: Int }
    var libraries: [Lib]
}

// MARK: - Backup copies (backup destinations)

/// One destination. The server tags it by `kind` ("folder", "s3", "webdav",
/// "sftp"); only the fields for that kind are sent. Secrets come back blank,
/// and a blank secret when editing keeps the stored one.
struct TargetDest: Codable, Equatable {
    var kind: String
    // folder, sftp
    var path: String?
    // s3
    var endpoint: String?
    var region: String?
    var bucket: String?
    var access_key: String?
    var secret_key: String?
    var prefix: String?
    var path_style: Bool?
    // webdav
    var url: String?
    // webdav, sftp
    var username: String?
    var password: String?
    // sftp
    var host: String?
    var port: Int?
    var private_key: String?
    var passphrase: String?
    var fingerprint: String?

    init(kind: String) { self.kind = kind }

    /// Only the fields the server expects for this kind.
    var cleaned: TargetDest {
        var d = TargetDest(kind: kind)
        switch kind {
        case "folder":
            d.path = path ?? ""
        case "s3":
            d.endpoint = endpoint ?? ""
            d.region = region ?? ""
            d.bucket = bucket ?? ""
            d.access_key = access_key ?? ""
            d.secret_key = secret_key ?? ""
            d.prefix = prefix ?? ""
            d.path_style = path_style ?? false
        case "webdav":
            d.url = url ?? ""
            d.username = username ?? ""
            d.password = password ?? ""
        default:
            d.host = host ?? ""
            d.port = port ?? 22
            d.username = username ?? ""
            d.password = password ?? ""
            d.private_key = private_key ?? ""
            d.passphrase = passphrase ?? ""
            d.fingerprint = fingerprint ?? ""
            d.path = path ?? ""
        }
        return d
    }

    /// Where the copies go, for the list.
    var summary: String {
        switch kind {
        case "folder": return path ?? ""
        case "s3": return [endpoint ?? "", bucket ?? ""].filter { !$0.isEmpty }.joined(separator: "/")
        case "webdav": return url ?? ""
        default: return "\(username ?? "")@\(host ?? ""):\(path ?? "")"
        }
    }
}

struct TargetRetention: Codable, Equatable {
    var last = 3
    var daily = 7
    var weekly = 4
    var monthly = 6
}

struct TargetRun: Codable, Equatable {
    var at: Int64
    var ok: Bool
    var note: String
    var size: Int64?
}

struct BackupTarget: Codable, Identifiable, Equatable {
    var id: String
    var name: String
    var dest: TargetDest
    var kind: String
    /// "hourly", "daily", "weekly", "manual" or a cron expression (server time, UTC).
    var schedule: String
    var retention: TargetRetention
    var encrypted: Bool
    var history: [TargetRun]
    var last_ok: Int64?
    var next: Int64?
    var failing: Bool
}

struct TargetsResult: Codable { var targets: [BackupTarget] }

struct TargetBody: Codable {
    var name: String
    var dest: TargetDest
    var schedule: String
    var retention: TargetRetention
    /// 8 to 64 characters; blank keeps the current one when editing.
    var password: String
    var encrypt: Bool
}

struct TargetTest: Codable { var ok: Bool; var fingerprint: String? }
struct TargetRunResult: Codable { var run: TargetRun }

/// S3 services with their usual settings (from the mockup).
struct S3Preset: Identifiable {
    let id: String
    let name: String
    let endpoint: String
    let region: String
    let pathStyle: Bool
    let keyLabel: String
    let secretLabel: String
}

let S3_PRESETS: [S3Preset] = [
    S3Preset(id: "s3", name: "Amazon S3", endpoint: "https://s3.amazonaws.com", region: "us-east-1", pathStyle: false, keyLabel: "Access key ID", secretLabel: "Secret key"),
    S3Preset(id: "minio", name: "MinIO", endpoint: "https://minio.home.lan:9000", region: "us-east-1", pathStyle: true, keyLabel: "Access key ID", secretLabel: "Secret key"),
    S3Preset(id: "b2", name: "Backblaze B2", endpoint: "https://s3.us-west-004.backblazeb2.com", region: "us-west-004", pathStyle: false, keyLabel: "Key ID", secretLabel: "Application key"),
    S3Preset(id: "r2", name: "Cloudflare R2", endpoint: "https://ACCOUNT.r2.cloudflarestorage.com", region: "auto", pathStyle: true, keyLabel: "Access key ID", secretLabel: "Secret key"),
    S3Preset(id: "wasabi", name: "Wasabi", endpoint: "https://s3.wasabisys.com", region: "us-east-1", pathStyle: false, keyLabel: "Access key", secretLabel: "Secret key"),
]

// MARK: - Imports from other services

struct ImportItem: Codable, Equatable {
    var title: String
    var artist: String?
    var album: String?
    /// The matching song in this library, if one was found.
    var track_id: Int64?
    var how: String?
}

struct ImportPlaylist: Codable, Equatable {
    var name: String
    var items: [ImportItem]
}

struct ImportResult: Codable, Equatable {
    var format: String
    var playlists: [ImportPlaylist]
    var likes: [ImportItem]
}

/// What an import adds: playlists (matched songs only) and likes not already there.
func importPlan(_ r: ImportResult, serverKey: String, existingLikes: [String], playlists pick: Set<Int>, likes: Bool)
    -> (playlists: [(String, [String])], likes: [String]) {
    var pls: [(String, [String])] = []
    for (i, p) in r.playlists.enumerated() where pick.contains(i) {
        let keys = p.items.compactMap { $0.track_id.map { "\(serverKey)|\($0)" } }
        if !keys.isEmpty { pls.append((p.name, keys)) }
    }
    var newLikes: [String] = []
    if likes {
        var seen = Set(existingLikes)
        for it in r.likes {
            guard let id = it.track_id else { continue }
            let k = "\(serverKey)|\(id)"
            if seen.insert(k).inserted { newLikes.append(k) }
        }
    }
    return (pls, newLikes)
}
