import CryptoKit
import Foundation
import Observation

/// Offline downloads: songs you choose are kept whole in the app's private
/// storage (one folder per server, with iOS file protection), and play from
/// there with or without a connection. File names hold no token or personal data.
@MainActor
@Observable
final class Downloads {
    /// Keys (`server|trackId`) of the songs on this device.
    private(set) var keys: Set<String> = []
    /// Progress of the download running now, if any.
    private(set) var progress: (done: Int, total: Int)?

    /// Songs still to come in that download, the one arriving now included.
    private var waiting: Set<Int64> = []
    /// The song arriving now, and how much of it is here (0 to 1).
    private var arriving: (id: Int64, part: Double)?

    /// How much of this song is here (0 to 1) while it's being kept or waiting its turn, else nil.
    func part(_ t: Track) -> Double? {
        guard t.isLibrary, waiting.contains(t.id) else { return nil }
        return arriving?.id == t.id ? arriving?.part : 0
    }

    @ObservationIgnored private let root: URL

    init(root: URL) {
        self.root = root
        keys = Self.scan(root)
    }

    nonisolated private static func scan(_ root: URL) -> Set<String> {
        let fm = FileManager.default
        var out: Set<String> = []
        for dir in (try? fm.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? [] {
            guard let server = try? String(contentsOf: dir.appendingPathComponent("server"), encoding: .utf8) else { continue }
            for f in (try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? [] where f.pathExtension == "audio" {
                if let id = Int64(f.deletingPathExtension().lastPathComponent) { out.insert("\(server)|\(id)") }
            }
        }
        return out
    }

    private func dir(_ server: String) -> URL {
        let h = SHA256.hash(data: Data(server.utf8)).prefix(8).map { String(format: "%02x", $0) }.joined()
        return root.appendingPathComponent(h, isDirectory: true)
    }

    private func fileURL(_ server: String, _ id: Int64) -> URL { dir(server).appendingPathComponent("\(id).audio") }

    func has(_ server: String?, _ t: Track) -> Bool {
        guard let server, t.isLibrary else { return false }
        return keys.contains("\(server)|\(t.id)")
    }

    /// The downloaded copy of a song, if there is one.
    func file(_ server: String?, _ t: Track) -> URL? {
        guard let server, has(server, t) else { return nil }
        let u = fileURL(server, t.id)
        return FileManager.default.fileExists(atPath: u.path) ? u : nil
    }

    /// Keeps these songs on this device at original quality. Returns how many failed.
    func download(_ api: Api, server: String, _ list: [Track]) async -> Int {
        guard progress == nil else { return 0 }
        let todo = list.filter { $0.isLibrary && !has(server, $0) }
        guard !todo.isEmpty else { return 0 }
        let d = dir(server)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        try? Data(server.utf8).write(to: d.appendingPathComponent("server"), options: .completeFileProtectionUntilFirstUserAuthentication)
        var failed = 0
        progress = (0, todo.count)
        waiting = Set(todo.map(\.id))
        for (i, t) in todo.enumerated() {
            arriving = (t.id, 0)
            do {
                guard let src = api.streamURL(t.id, quality: "Original", canTranscode: false) else { throw URLError(.badURL) }
                let (tmp, resp) = try await URLSession.shared.download(from: src, delegate: PartWatcher { part in
                    Task { @MainActor [weak self] in
                        if self?.arriving?.id == t.id { self?.arriving = (t.id, part) }
                    }
                })
                guard (resp as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
                let dest = fileURL(server, t.id)
                try? FileManager.default.removeItem(at: dest)
                try FileManager.default.moveItem(at: tmp, to: dest)
                try? FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: dest.path)
                keys.insert("\(server)|\(t.id)")
            } catch {
                failed += 1
            }
            waiting.remove(t.id)
            progress = (i + 1, todo.count)
        }
        progress = nil
        arriving = nil
        return failed
    }

    /// Removes these songs from this device (they stay on the server).
    func remove(_ server: String, _ list: [Track]) {
        for t in list {
            try? FileManager.default.removeItem(at: fileURL(server, t.id))
            keys.remove("\(server)|\(t.id)")
        }
    }

    func removeAll() {
        try? FileManager.default.removeItem(at: root)
        keys = []
    }
}

/// Tells how much of one download has arrived (0 to 1), every hundredth.
private final class PartWatcher: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    private let onPart: @Sendable (Double) -> Void
    private var watch: NSKeyValueObservation?
    private var told = 0.0

    init(_ onPart: @escaping @Sendable (Double) -> Void) { self.onPart = onPart }

    func urlSession(_ session: URLSession, didCreateTask task: URLSessionTask) {
        watch = task.progress.observe(\.fractionCompleted) { [weak self] p, _ in
            guard let self, p.fractionCompleted - self.told >= 0.01 else { return }
            self.told = p.fractionCompleted
            self.onPart(p.fractionCompleted)
        }
    }
}

/// The library list as last seen, so the app opens offline when songs are downloaded.
struct LibrarySnapshot: Codable {
    var server: String
    var albums: [Album]
    var artists: [Artist]
    var tracks: [Track]
}
