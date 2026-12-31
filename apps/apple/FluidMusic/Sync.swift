import Foundation
import Observation
import CryptoKit
import UIKit
import FluidVault

/// End-to-end encrypted sync of the active profile (same protocol as the
/// desktop and Android apps): sealed data and per-device wrapped keys
/// (X25519 + ML-KEM-768) on the server.
@MainActor
@Observable
final class SyncEngine {
    /// "off", "syncing", "ok", "error", or "waiting": the device this one syncs with is off or away, which is normal.
    var status = "off"
    @ObservationIgnored private let app: AppModel
    @ObservationIgnored private var running = false
    @ObservationIgnored private var changeTask: Task<Void, Never>?

    init(app: AppModel) {
        self.app = app
        app.onChange.append { [weak self] in
            guard let self, self.app.data.sync != nil else { return }
            self.changeTask?.cancel()
            self.changeTask = Task {
                try? await Task.sleep(nanoseconds: 2_000_000_000)
                if !Task.isCancelled { await self.syncNow() }
            }
        }
        app.onActivated.append { [weak self] in Task { await self?.syncNow() } }
        app.onSyncServer.append { [weak self] in Task { await self?.syncNow() } }
        Task { [weak self] in
            while true {
                try? await Task.sleep(nanoseconds: 60_000_000_000)
                await self?.syncNow()
            }
        }
    }

    var deviceName: String { "FluidMusic on \(UIDevice.current.name)" }

    private func synced(_ d: ProfileData) -> SyncedData {
        let p = app.activeProfile
        return SyncedData(settings: d.settings, likes: d.likes, playlists: d.playlists, clock: d.clock ?? Clock(),
                          profile: SyncedProfile(name: p?.name ?? "", color: p?.color ?? "#5E5CE6", photo: p?.photo, t: d.profileT ?? 0),
                          stations: d.stations ?? [], podcasts: d.podcasts ?? [], episodes: d.episodes ?? [:],
                          history: d.history ?? [], history_cleared_at: d.history_cleared_at ?? 0)
    }

    private func setInfo(_ f: (inout SyncInfo) -> Void) {
        guard var info = app.data.sync else { return }
        f(&info)
        var d = app.data
        d.sync = info
        app.replace(d)
    }

    /// Turns sync on for the active profile. `name` is what the others see.
    func enable(name: String? = nil) async throws {
        guard let a = app.syncApi, app.active?.mode == "normal" else { return }
        let id = try syncNewId(), key = try syncNewKey(), device = try syncNewId()
        let keys = try syncDeviceKeys()
        let pub = try syncDevicePublic(keys: keys)
        let sealed = try syncSeal(key: key, syncId: id, epoch: 1, plain: JSON.encode(synced(app.data)))
        try await a.syncCreate(id: id, data: sealed, device: [
            "id": device, "name": name ?? deviceName, "public_key": pub,
            "wrapped_key": try syncWrapKey(recipientPublic: pub, key: key, context: id),
        ])
        var d = app.data
        d.sync = SyncInfo(id: id, key: key, epoch: 1, device: device, deviceKeys: keys, version: 1, lastSynced: app.now())
        app.replace(d)
        status = "ok"
    }

    func disable() async throws {
        guard let a = app.syncApi, let info = app.data.sync else { return }
        do { try await a.syncDelete(info.id, device: info.device) } catch let e as ApiError where e.status == 404 {}
        var d = app.data
        d.sync = nil
        app.replace(d)
        status = "off"
    }

    private func applyRemote(_ remote: SyncedData) {
        let m = merge(synced(app.data), remote)
        if let p = app.activeProfile, m.profile.name != p.name || m.profile.color != p.color || m.profile.photo != p.photo {
            try? app.setPublic(name: m.profile.name, color: m.profile.color, photo: m.profile.photo)
        }
        var d = app.data
        d.settings = m.settings
        d.likes = m.likes
        d.playlists = m.playlists
        d.clock = m.clock
        d.profileT = m.profile.t
        d.stations = m.stations
        d.podcasts = m.podcasts
        d.episodes = m.episodes
        d.history = m.history
        d.history_cleared_at = m.history_cleared_at
        app.replace(d)
    }

    func syncNow() async {
        guard app.data.sync != nil, app.active?.mode == "normal", app.active?.preview == false, !running else { return }
        running = true
        defer { running = false }
        status = "syncing"
        do {
            for _ in 0..<4 {
                guard let info = app.data.sync else { return }
                guard let a = app.syncApi else { throw ApiError(status: 0, message: "Can't reach the server") }
                let remote = try await a.syncGet(info.id, device: info.device)
                var key = info.key
                if remote.epoch != info.epoch {
                    let (w, e) = try await a.syncMyKey(info.id, device: info.device)
                    key = try syncUnwrapKey(keys: info.deviceKeys, wrapped: w, context: info.id)
                    setInfo { $0.key = key; $0.epoch = e }
                }
                if remote.version != info.version {
                    let plain = try syncOpen(key: key, syncId: info.id, epoch: UInt32(remote.epoch), blob: remote.data)
                    if let r = JSON.decode(SyncedData.self, plain) { applyRemote(r) }
                }
                if remote.newKey, let info = app.data.sync {
                    // A linked device was removed, and it may have had the key.
                    do {
                        try await changeKey(a, info, remote)
                        status = "ok"
                        return
                    } catch let e as ApiError where e.status == 409 { continue }
                }
                let sealed = try syncSeal(key: key, syncId: info.id, epoch: UInt32(remote.epoch), plain: JSON.encode(synced(app.data)))
                do {
                    let v = try await a.syncPut(info.id, device: info.device, version: remote.version, epoch: remote.epoch, data: sealed)
                    setInfo { $0.version = v; $0.lastSynced = app.now(); $0.lastError = nil }
                    status = "ok"
                    return
                } catch let e as ApiError where e.status == 409 {
                    continue // someone synced in between: merge their change and try again
                }
            }
            throw ApiError(status: 0, message: "Too many changes at once; will try again")
        } catch let e as ApiError where app.syncServer?.nearby == true && [0, 502].contains(e.status) {
            setInfo { $0.lastError = nil }
            status = "waiting"
        } catch let e as ApiError {
            setInfo { $0.lastError = e.status == 403 ? "This device was removed from sync" : e.message }
            status = "error"
        } catch {
            setInfo { $0.lastError = "Sync failed" }
            status = "error"
        }
    }

    func devices() async -> [Api.DeviceInfo] {
        guard let a = app.syncApi, let info = app.data.sync else { return [] }
        return (try? await a.syncDevices(info.id, device: info.device)) ?? []
    }

    /// Gives every device a new sync key, except `revoke`, which is removed.
    private func changeKey(_ a: Api, _ info: SyncInfo, _ remote: Api.Blob, revoke: String? = nil) async throws {
        let newKey = try syncNewKey()
        let sealed = try syncSeal(key: newKey, syncId: info.id, epoch: UInt32(remote.epoch + 1), plain: JSON.encode(synced(app.data)))
        var wrapped: [String: String] = [:]
        for k in try await a.syncPublicKeys(info.id, device: info.device) where k.id != revoke {
            wrapped[k.id] = try syncWrapKey(recipientPublic: k.public_key, key: newKey, context: info.id)
        }
        let (v, e) = try await a.syncRotate(info.id, device: info.device, body: [
            "version": remote.version, "revoke": revoke.map { [$0] } ?? [], "keys": wrapped, "data": sealed.base64EncodedString(),
        ])
        setInfo { $0.key = newKey; $0.epoch = e; $0.version = v; $0.lastSynced = app.now(); $0.lastError = nil }
    }

    func revoke(_ deviceId: String) async throws {
        await syncNow()
        guard let a = app.syncApi, let info = app.data.sync else { return }
        try await changeKey(a, info, try await a.syncGet(info.id, device: info.device), revoke: deviceId)
        app.showToast("Revoked a device and rotated sync keys")
    }

    /// Makes `words` able to bring this profile's data back: they get the sync
    /// key like a device does, also after it changes. Tries them out, and then
    /// the words from before stop working.
    func addRecovery(_ words: String) async throws {
        await syncNow()
        guard let a = app.syncApi, let info = app.data.sync else { throw ApiError(status: 0, message: "Sync is off") }
        let r = try recoveryOpen(words: words)
        do {
            let new = try newDevice(r.id, name: "Recovery words", keys: r.keys, key: info.key, space: info.id)
            try await a.syncAddDevice(info.id, device: info.device, epoch: info.epoch, newDevice: new)
        } catch let e as ApiError where e.status == 409 {} // added on an earlier try
        let found = try await recoverKey(a, words)
        guard found.id == info.id, found.key == info.key else { throw ApiError(status: 0, message: "The words don't work") }
        for d in try await a.syncDevices(info.id, device: info.device) where isRecovery(d.id) && d.id != r.id {
            guard let now = app.data.sync else { return }
            try await changeKey(a, now, try await a.syncGet(info.id, device: info.device), revoke: d.id)
        }
    }

    private func newDevice(_ id: String, name: String, keys: String, key: String, space: String) throws -> [String: String] {
        let pub = try syncDevicePublic(keys: keys)
        return ["id": id, "name": name, "public_key": pub, "wrapped_key": try syncWrapKey(recipientPublic: pub, key: key, context: space)]
    }

    /// The space and key that belong to `words`; its `device` is the words' own id.
    private func recoverKey(_ a: Api, _ words: String) async throws -> SyncInfo {
        let r = try recoveryOpen(words: words)
        let id = try await a.syncRecover(r.id)
        let (w, epoch) = try await a.syncMyKey(id, device: r.id)
        return SyncInfo(id: id, key: try syncUnwrapKey(keys: r.keys, wrapped: w, context: id), epoch: epoch, device: r.id, deviceKeys: r.keys, version: 0)
    }

    /// On a new device: makes a profile from the data that belongs to recovery `words`.
    func recover(_ words: String) async throws {
        guard let a = app.syncApi else { throw ApiError(status: 0, message: "Not connected") }
        var info = try await recoverKey(a, words)
        let id = try syncNewId(), keys = try syncDeviceKeys()
        let new = try newDevice(id, name: deviceName, keys: keys, key: info.key, space: info.id)
        try await a.syncAddDevice(info.id, device: info.device, epoch: info.epoch, newDevice: new)
        info.device = id
        info.deviceKeys = keys
        try await importSynced(a, info)
    }

    struct PendingLink { let code: String; let name: String; let publicKey: String; let verification: String }

    func lookUp(_ code: String) async throws -> PendingLink {
        guard let a = app.syncApi else { throw ApiError(status: 0, message: "Not connected") }
        let c = code.trimmingCharacters(in: .whitespaces).uppercased().replacingOccurrences(of: " ", with: "")
        let (pub, name) = try await a.pairGet(c)
        return PendingLink(code: c, name: name, publicKey: pub, verification: try syncVerificationCode(public: pub, pairingId: c))
    }

    /// Same derivation as the desktop and Android apps, so a retried link isn't added twice.
    static func linkDeviceId(code: String, publicKey: String) -> String {
        let digest = SHA256.hash(data: Data("fluidmusic link|\(code)|\(publicKey)".utf8))
        return digest.prefix(16).map { String(format: "%02x", $0) }.joined()
    }

    /// Adds the new device, and returns its id in the sync space.
    @discardableResult
    func approve(_ link: PendingLink) async throws -> String {
        await syncNow()
        guard let a = app.syncApi, let info = app.data.sync else { throw ApiError(status: 0, message: "Sync is off") }
        let id = Self.linkDeviceId(code: link.code, publicKey: link.publicKey)
        do {
            try await a.syncAddDevice(info.id, device: info.device, epoch: info.epoch, newDevice: [
                "id": id, "name": link.name, "public_key": link.publicKey,
                "wrapped_key": try syncWrapKey(recipientPublic: link.publicKey, key: info.key, context: info.id),
            ])
        } catch let e as ApiError where e.status == 409 {}
        try await a.pairAnswer(link.code, answer: JSON.encode(["sync": info.id, "device": id]))
        return id
    }

    /// On a new device: returns the link code, the check code and a wait function.
    func startLinking() async throws -> (String, String, @MainActor () async throws -> Void) {
        guard let a = app.syncApi else { throw ApiError(status: 0, message: "Not connected") }
        let keys = try syncDeviceKeys()
        let pub = try syncDevicePublic(keys: keys)
        let code = try await a.pairStart(publicKey: pub, name: deviceName)
        let check = try syncVerificationCode(public: pub, pairingId: code)
        return (code, check, { [self] in try await importSynced(a, try await takeKey(a, code, keys)) })
    }

    /// Asks for a sync space's key through `a`, and waits until a device there gives it.
    private func takeKey(_ a: Api, _ code: String, _ keys: String, until: Date = .distantFuture) async throws -> SyncInfo {
        while true {
            if let answer = try await a.pairTake(code), let o = JSON.decode([String: String].self, answer),
               let id = o["sync"], let device = o["device"] {
                let (w, epoch) = try await a.syncMyKey(id, device: device)
                return SyncInfo(id: id, key: try syncUnwrapKey(keys: keys, wrapped: w, context: id), epoch: epoch, device: device, deviceKeys: keys, version: 0)
            }
            if Date() > until { throw ApiError(status: 0, message: "The other device stopped answering. Try again.") }
            try await Task.sleep(for: .seconds(2))
        }
    }

    /// Joins the sync of a device that just approved this one, which shows it
    /// as `name`. The active profile keeps everything it had: the next sync
    /// merges both. `fresh` makes a new profile instead.
    func join(_ a: Api, name: String, fresh: Bool) async throws {
        let keys = try syncDeviceKeys()
        let code = try await a.pairStart(publicKey: try syncDevicePublic(keys: keys), name: name)
        let info = try await takeKey(a, code, keys, until: Date().addingTimeInterval(120))
        if fresh { return try await importSynced(a, info) }
        var d = app.data
        d.sync = info
        app.replace(d)
    }

    /// Stops syncing this profile here. The other devices go on.
    func leave() {
        var d = app.data
        d.sync = nil
        app.replace(d)
        status = "off"
    }

    /// Makes a profile from what's in a sync space.
    private func importSynced(_ a: Api, _ info: SyncInfo) async throws {
        let remote = try await a.syncGet(info.id, device: info.device)
        let plain = try syncOpen(key: info.key, syncId: info.id, epoch: UInt32(remote.epoch), blob: remote.data)
        guard let sd = JSON.decode(SyncedData.self, plain) else { throw ApiError(status: 0, message: "Sync data is damaged") }
        var d = ProfileData()
        d.settings = sd.settings
        d.likes = sd.likes
        d.playlists = sd.playlists
        d.clock = sd.clock
        d.profileT = sd.profile.t
        d.stations = sd.stations ?? []
        d.podcasts = sd.podcasts ?? []
        d.episodes = sd.episodes ?? [:]
        d.history = sd.history
        d.history_cleared_at = sd.history_cleared_at
        var i = info
        i.epoch = remote.epoch
        i.version = remote.version
        i.lastSynced = app.now()
        d.sync = i
        try app.importProfile(name: sd.profile.name, color: sd.profile.color, photo: sd.profile.photo, data: d)
    }
}

/// Whether a synced device's id stands for recovery words (see recovery.rs in the vault).
func isRecovery(_ id: String) -> Bool { id.hasPrefix("0ec0e4ed") }
