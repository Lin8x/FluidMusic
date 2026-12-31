import Foundation
import Observation
import FluidVault

enum ServerStatus { case none, checking, ok, offline, denied }

/// Everything the app knows. Profile data is encrypted by the Rust vault (the
/// same code as the desktop and Android apps); records live in the app's
/// Application Support folder with iOS file protection, and the device secret
/// and server tokens live in the Keychain.
@MainActor
@Observable
final class AppModel {
    /// What is typed in Search. Lives here so it survives the layout changing with the window.
    var searchText = ""
    /// What the search found and how its page was left, for coming back to it.
    @ObservationIgnored let search = SearchKept()
    /// Where a tap somewhere in the app wants to go, like an artist's name in Now playing.
    var goTo: GoTo?
    /// Songs playing one after the other in YouTube's own player.
    var youtube: YoutubeList?
    /// The server's YouTube downloader is on (nil until known, or when you can't manage it).
    private(set) var ytReady: Bool?

    func checkDownloader() async {
        guard canManage, let api else { ytReady = nil; return }
        ytReady = try? await api.downloadToolReady()
    }

    // MARK: storage

    @ObservationIgnored private let dir: URL = {
        let d = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("FluidMusic")
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        // Profile records are already encrypted; also keep them out of iCloud backups.
        var u = d
        var rv = URLResourceValues()
        rv.isExcludedFromBackup = true
        try? u.setResourceValues(rv)
        return d
    }()

    private func readFile(_ name: String) -> String? { try? String(contentsOf: dir.appendingPathComponent(name), encoding: .utf8) }

    private func writeFile(_ name: String, _ text: String?) {
        let url = dir.appendingPathComponent(name)
        if let text {
            try? text.write(to: url, atomically: true, encoding: .utf8)
            try? FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication], ofItemAtPath: url.path)
        } else {
            try? FileManager.default.removeItem(at: url)
        }
    }

    @ObservationIgnored private var cachedDeviceSecret: Data?

    /// Random secret from the Keychain, mixed into profile keys.
    var deviceSecret: Data {
        if let d = cachedDeviceSecret { return d }
        let d = Keychain.deviceSecret()
        cachedDeviceSecret = d
        return d
    }

    // MARK: server

    var conn: ServerConn? = Keychain.get("conn").flatMap { try? JSONDecoder().decode(ServerConn.self, from: $0) }
    var backupServers: [ServerConn] = Keychain.get("servers").flatMap { try? JSONDecoder().decode([ServerConn].self, from: $0) } ?? []
    var usingBackup: ServerConn?
    var api: Api? { (usingBackup ?? conn).map(Api.init) }

    /// The server chosen for sync, server backups and Play on when the music lives on this device.
    var syncServer: ServerConn? = Keychain.get("sync-server").flatMap { try? JSONDecoder().decode(ServerConn.self, from: $0) }
    func chooseSyncServer(_ c: ServerConn?) {
        syncServer = c
        _ = Keychain.set("sync-server", c.flatMap { try? JSONEncoder().encode($0) })
        if c != nil { onSyncServer.forEach { $0() } }
    }

    /// There's a (new) way to where it syncs.
    @ObservationIgnored var onSyncServer: [() -> Void] = []

    /// Where sync, server backups and Play on go: the music server, or the chosen sync server.
    var syncConn: ServerConn? {
        if let c = conn, c.local != true { return usingBackup ?? c }
        return syncServer?.own == true ? conn : syncServer
    }
    var syncApi: Api? { syncConn.map(Api.init) }

    var status: ServerStatus = .none
    var health: Health?
    var me: Me?
    var albums: [Album] = []
    var artists: [Artist] = []
    var tracks: [Track] = []
    var libraryLoaded = false

    func connect(_ c: ServerConn) {
        conn = c
        Keychain.set("conn", try? JSONEncoder().encode(c))
        refreshLibrary()
    }

    /// Starts the library inside the app (no server needed). Music comes from
    /// the app's folder in the Files app ("On My iPhone › FluidMusic").
    nonisolated static func startLocal() throws -> ServerConn {
        let fm = FileManager.default
        let support = try fm.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        let docs = try fm.url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        let lib = try startLocalLibrary(dataDir: support.appendingPathComponent("library").path, firstFolder: docs.path)
        return ServerConn(url: lib.url, token: lib.token, name: "This device", local: true)
    }

    /// Plays music stored on this device. A server can still be added for sync.
    func useThisDevice() async throws {
        let c = try await Task.detached { try AppModel.startLocal() }.value
        connect(c)
    }

    /// At launch: the local library's address changes each run, so start it again.
    func resumeLocal() {
        localStart = Task {
            let was = conn
            let started: ServerConn?
            if was?.linked == true {
                started = try? await openLinked(was?.name, key: was?.key)
            } else {
                started = try? await Task.detached(operation: { try AppModel.startLocal() }).value
            }
            if let c = started {
                connect(c)
                // The way to the device this one syncs with gets a new address each run too.
                if var s = syncServer, c.local == true {
                    if s.nearby == true, let way = try? await Api(conn: c).nearbyOpen() {
                        s.url = way.url
                        s.token = way.token
                    }
                    chooseSyncServer(s)
                }
            } else {
                status = .offline
            }
            localStart = nil
        }
    }

    /// The start of this device's own library, until it runs. Playing waits for it (see Player.play).
    @ObservationIgnored private(set) var localStart: Task<Void, Never>?

    private var linkDir: String { dir.appendingPathComponent("link", isDirectory: true).path }

    /// The connection to the linked server, on this device. `key`: what its downloads are filed under already.
    private func openLinked(_ name: String?, key: String?, again: Bool = false) async throws -> ServerConn {
        let d = linkDir
        let at = try await Task.detached { try linkOpen(dataDir: d, again: again) }.value
        var c = ServerConn(url: at.url, token: at.token, name: name, linked: true, key: key)
        if key == nil { c.key = "http://\(try await Api(conn: c).connection().device).linked" }
        return c
    }

    /// Waits until the link asked for with `askLink` is approved on the other screen, then uses it.
    func finishLink(key: String? = nil) async throws {
        let d = linkDir
        let name = try await Task.detached { try linkFinish(dataDir: d) }.value
        connect(try await openLinked(name, key: key))
    }

    /// Back in the app, or on another network: opens the link again if iOS closed it, and looks for the best way to the server.
    func wakeLink() async {
        guard let c = conn, c.linked == true, localStart == nil else { return }
        do {
            try await Api(conn: c).recheckRoutes()
        } catch let e as ApiError where e.status == 0 {
            guard let new = try? await openLinked(c.name, key: c.key, again: true), conn == c else { return }
            connect(new)
        } catch {}
    }

    func disconnect() {
        // The device's key goes too; the server's list still has it until it's removed there.
        if conn?.linked == true {
            let d = linkDir
            Task.detached { linkForget(dataDir: d) }
        }
        conn = nil
        usingBackup = nil
        Keychain.set("conn", nil)
        health = nil
        me = nil
        albums = []
        artists = []
        tracks = []
        libraryLoaded = false
        synced = false
        status = .none
        forgetKept()
    }

    func addBackupServer(_ c: ServerConn) {
        backupServers.removeAll { $0.url == c.url }
        backupServers.append(c)
        Keychain.set("servers", try? JSONEncoder().encode(backupServers))
    }

    func removeBackupServer(_ url: String) {
        backupServers.removeAll { $0.url == url }
        Keychain.set("servers", try? JSONEncoder().encode(backupServers))
    }

    private func reachable(_ c: ServerConn) async -> Bool { (try? await Api(conn: c).me()) != nil }

    /// The lists came from the server since the app started, not only from the copy kept here.
    private(set) var synced = false
    private var keptURL: URL { dir.appendingPathComponent("library.json") }

    /// At launch: opens the library as it was last seen, while the server is still being asked.
    func openKept() {
        guard let c = conn else { return }
        let key = KeptLibrary.key(c), url = keptURL
        Task {
            guard let k = await Task.detached(priority: .userInitiated, operation: { KeptLibrary.read(url, server: key) }).value else { return }
            // The server was quicker, or you signed out meanwhile.
            guard !libraryLoaded, let now = conn, KeptLibrary.key(now) == key else { return }
            show(k)
        }
    }

    private func show(_ k: KeptLibrary) {
        health = k.health
        me = k.me
        albums = k.albums
        artists = k.artists
        tracks = k.tracks
        libraryLoaded = true
        fillPlaylists()
    }

    private func forgetKept() { try? FileManager.default.removeItem(at: keptURL) }

    /// Gets the library from the server again. `quiet`: a try on its own, so it says nothing until it works.
    @discardableResult
    func refreshLibrary(quiet: Bool = false) -> Task<Void, Never> {
        Task {
            guard let main = conn else { return }
            if !quiet { status = .checking }
            var backup: ServerConn?
            if !(await reachable(main)) {
                for b in backupServers {
                    if await reachable(b) {
                        backup = b
                        break
                    }
                }
            }
            guard conn == main else { return }
            usingBackup = backup
            guard let a = api else { return }
            do {
                async let h = a.health()
                async let m = a.me()
                async let al = a.albums()
                async let ar = a.artists()
                async let t = a.tracks()
                let got = try await KeptLibrary(server: KeptLibrary.key(main), health: h, me: m, albums: al, artists: ar, tracks: t)
                guard conn == main else { return }
                show(got)
                synced = true
                status = .ok
                // A backup server has its own id, so only the main one's list is kept.
                if backup == nil {
                    let url = keptURL
                    await Task.detached(priority: .utility) { try? got.write(url) }.value
                    if conn == nil { forgetKept() }
                }
            } catch {
                guard conn == main else { return }
                let code = (error as? ApiError)?.status
                status = code == 401 || code == 403 ? .denied : .offline
                // This device was signed out on the server: don't open with its library again.
                if status == .denied { forgetKept() }
            }
        }
    }

    /// An album's or artist's page from the library already here, until the server's answer comes (or when it can't).
    func albumHere(_ id: Int64) -> AlbumDetail? { albumIn(id, albums: visibleAlbums, tracks: visibleTracks) }
    func artistHere(_ id: Int64) -> ArtistDetail? { artistIn(id, artists: artists, albums: visibleAlbums, tracks: visibleTracks) }

    /// Songs online being saved into your library.
    @ObservationIgnored let saves = SongSaves()
    @ObservationIgnored lazy var downloads = Downloads(root: dir.appendingPathComponent("downloads", isDirectory: true))

    /// The server downloads belong to (the main one, even while a backup answers).
    var downloadServer: String? { conn.flatMap { $0.local == true ? nil : $0.filed } }

    /// Whether you may change what's in the library: your own device's, or a server you run.
    var canManage: Bool { !inDecoy && (conn?.local == true || me?.role == "admin") }

    /// Takes a song out of the library. Its file stays, and Your Library › Hidden puts it back.
    func removeFromLibrary(_ t: Track) {
        Task {
            do {
                guard let f = try await api?.hide(t.id) else { return }
                refreshLibrary()
                deletedChanges += 1
                showToast("\(t.displayTitle) is hidden. It's in Your Library › Hidden.") { Task { await self.putBack(f) } }
            } catch {
                showToast(error.localizedDescription)
            }
        }
    }

    /// Lets a hidden file back into the library.
    func putBack(_ f: HiddenFile) async {
        do {
            try await api?.unhide(f.path)
            refreshLibrary()
            showToast("\(f.title ?? f.name) is back in your music")
        } catch {
            showToast(error.localizedDescription)
        }
        deletedChanges += 1
    }

    /// Puts deleted songs back in the library, with their likes and playlists.
    func restoreDeleted(_ ids: [String], what: String) async {
        let many = ids.count > 1
        do {
            guard let r = try await api?.restoreDeleted(ids) else { return }
            refreshLibrary()
            if let first = r.failed.first {
                let back = ids.count - r.failed.count
                showToast(back == 0 ? "Couldn't put \(many ? "them" : "it") back: \(first.error)"
                    : "\(back) of \(songCount(ids.count)) are back. The rest couldn't be put back: \(first.error)")
            } else {
                showToast("\(what) \(many ? "are" : "is") back in your music")
            }
        } catch {
            showToast(error.localizedDescription)
        }
        deletedChanges += 1
    }

    /// Deletes a song's file, or those of all an artist's songs, once someone confirmed it. `block` keeps
    /// them from coming back. Returns the songs that are gone, and what to say when some couldn't be deleted.
    func deleteForGood(_ ask: DeleteAsk, block: Bool) async throws -> (gone: [Track], problem: String?) {
        guard let api else { throw ApiError(status: 0, message: "Can't reach the server") }
        var gone: [Track] = []
        var problem: String?
        var undo: [String] = []
        switch ask {
        case .song(let t):
            undo = try await api.deleteSong(t.id, block: block)
            gone = [t]
        case .hidden(let f):
            undo = try await api.deleteHidden(f.path, block: block)
        case .forGood(let list, let what):
            let r = try await api.removeDeleted(list.map(\.id))
            deletedChanges += 1
            if let first = r.failed.first { return ([], first.error) }
            showToast("Deleted \(what) for good")
            return ([], nil)
        case .artist(let d):
            let r = try await api.deleteSongs(d.tracks.map(\.id), block: block, name: d.artist.name)
            undo = r.undo ?? []
            let kept = Set(r.failed.map(\.id))
            gone = d.tracks.filter { !kept.contains($0.id) }
            if let first = r.failed.first {
                problem = "Deleted \(gone.count) of \(songCount(d.tracks.count)). The rest couldn't be deleted: \(first.error)"
            }
        }
        // The copies kept on this device for offline go too.
        if let server = downloadServer, !gone.isEmpty { downloads.remove(server, gone) }
        refreshLibrary()
        deletedChanges += 1
        if problem == nil {
            var what = ask.title
            if case .artist(let d) = ask { what = "\(songCount(d.tracks.count)) by \(ask.title)" }
            let back = ask.many ? "They won't come back unless you allow them" : "It won't come back unless you allow it"
            let restore: () -> Void = { [undo, what] in Task { await self.restoreDeleted(undo, what: what) } }
            showToast(block ? "Deleted \(what). \(back) in Your Library › Hidden." : "Deleted \(what)",
                      undo: undo.isEmpty ? nil : restore)
        }
        return (gone, problem)
    }

    /// Likes and playlists are keyed by the server's stable id.
    var serverKey: String { health?.id ?? conn?.url ?? "" }
    func trackKey(_ t: Track) -> String { "\(serverKey)|\(t.id)" }

    // MARK: profiles

    private var records: [String] = []
    var profiles: [ProfileRecord] { records.compactMap { JSON.decode(ProfileRecord.self, $0) } }

    init() {
        records = readFile("profiles.json").flatMap { JSON.decode([String].self, $0) } ?? []
        if conn != nil { status = .checking }
    }

    private func saveRecords() { writeFile("profiles.json", JSON.encode(records)) }
    private func recordOf(_ id: String) -> String? { records.first { JSON.decode(ProfileRecord.self, $0)?.id == id } }

    private func putRecord(_ r: String) {
        guard let id = JSON.decode(ProfileRecord.self, r)?.id else { return }
        if let i = records.firstIndex(where: { JSON.decode(ProfileRecord.self, $0)?.id == id }) { records[i] = r } else { records.append(r) }
        saveRecords()
    }

    struct Active { var id: String; var session: Session; var mode: String; var preview = false }

    private(set) var active: Active?
    private(set) var data = ProfileData()
    private var previewData: ProfileData?
    var unlocking: String?

    var activeProfile: ProfileRecord? { active.flatMap { a in profiles.first { $0.id == a.id } } }
    var inDecoy: Bool { active.map { $0.mode == "decoy" || $0.preview } ?? false }
    var viewData: ProfileData { previewData ?? data }
    var settings: Settings { viewData.settings }

    @ObservationIgnored var onChange: [() -> Void] = []
    @ObservationIgnored var onActivated: [() -> Void] = []

    func now() -> Double { Date().timeIntervalSince1970 * 1000 }
    func epoch() -> UInt64 { UInt64(Date().timeIntervalSince1970) }

    private func activate(_ id: String, _ session: Session, _ mode: String) {
        guard let r = recordOf(id) else { return }
        data = (try? readData(profile: r, session: session)).flatMap { JSON.decode(ProfileData.self, $0) } ?? ProfileData()
        previewData = nil
        // Nothing searched for carries over to another profile or decoy mode.
        if let last = openedLast, last != [id, mode] { forgetSearch() }
        openedLast = [id, mode]
        active = Active(id: id, session: session, mode: mode)
        unlocking = nil
        writeFile("last-profile", id)
        onActivated.forEach { $0() }
        fillPlaylists()
    }

    @ObservationIgnored private var openedLast: [String]?

    private func forgetSearch() {
        searchText = ""
        search.clear()
    }

    @ObservationIgnored private var saveTask: Task<Void, Never>?

    private func scheduleSave() {
        saveTask?.cancel()
        saveTask = Task {
            try? await Task.sleep(nanoseconds: 250_000_000)
            if !Task.isCancelled { saveNow() }
        }
    }

    func saveNow() {
        guard let a = active, !a.preview, let r = recordOf(a.id) else { return }
        if let updated = try? writeData(profile: r, session: a.session, appData: JSON.encode(data)) { putRecord(updated) }
    }

    /// Changes the data, stamps what changed (for sync) and saves.
    func update(_ f: (ProfileData) -> ProfileData) {
        guard let a = active, !a.preview else { return }
        let before = data
        var after = f(before)
        after.clock = stamp(before.clock ?? Clock(), before: before, after: after, t: now())
        data = after
        scheduleSave()
        onChange.forEach { $0() }
    }

    /// Replaces the data without stamping (merged sync data, restores).
    func replace(_ d: ProfileData) {
        guard let a = active, !a.preview else { return }
        data = d
        scheduleSave()
    }

    func updateSettings(_ f: (inout Settings) -> Void) {
        update { d in
            var c = d
            f(&c.settings)
            return c
        }
    }

    func createProfile(name: String, color: String, photo: String?, lockKind: String?, secret: String?) throws {
        let r = try FluidVault.createProfile(name: name, color: color, photo: photo, lockKind: lockKind, secret: secret,
                                             appData: JSON.encode(ProfileData()), now: epoch(), deviceSecret: deviceSecret)
        putRecord(r.profile)
        active?.session.forget()
        if let id = JSON.decode(ProfileRecord.self, r.profile)?.id { activate(id, r.session, "normal") }
    }

    func importProfile(name: String, color: String, photo: String?, data d: ProfileData) throws {
        let r = try FluidVault.createProfile(name: name, color: color, photo: photo, lockKind: nil, secret: nil,
                                             appData: JSON.encode(d), now: epoch(), deviceSecret: deviceSecret)
        putRecord(r.profile)
        active?.session.forget()
        if let id = JSON.decode(ProfileRecord.self, r.profile)?.id { activate(id, r.session, "normal") }
    }

    func choose(_ id: String) {
        guard let p = profiles.first(where: { $0.id == id }), let r = recordOf(id) else { return }
        if active?.id == id && active?.preview == false { return }
        lockNow()
        if p.lock != nil {
            unlocking = id
            return
        }
        if let s = try? openProfile(profile: r, deviceSecret: deviceSecret) { activate(id, s, "normal") }
    }

    /// Tries a PIN or password; returns the error, or nil when it opened.
    /// Key derivation takes about a second, so it runs off the main thread.
    func unlock(_ id: String, secret: String) async -> VaultError? {
        guard let r = recordOf(id) else { return .Damaged }
        let ds = deviceSecret, now = epoch()
        let result = await Task.detached(priority: .userInitiated) {
            try? unlockProfile(profile: r, secret: secret, now: now, deviceSecret: ds)
        }.value
        guard let out = result else { return .Damaged }
        putRecord(out.profile)
        guard let s = out.session else { return out.error ?? .Damaged }
        activate(id, s, (try? s.mode()) ?? "normal")
        return nil
    }

    func lockNow() {
        guard let a = active else { return }
        saveNow()
        a.session.forget()
        active = nil
        previewData = nil
        data = ProfileData()
        if profiles.first(where: { $0.id == a.id })?.lock != nil { unlocking = a.id }
    }

    /// After how many minutes away from the app it asks for the PIN or password again; 0 is never. On this device only.
    var lockAfter = UserDefaults.standard.object(forKey: "lockAfter") as? Int ?? 5 {
        didSet { UserDefaults.standard.set(lockAfter, forKey: "lockAfter") }
    }
    @ObservationIgnored private var leftAt: ContinuousClock.Instant?

    /// The app went out of sight. Sync and playback go on.
    func left() { leftAt = ContinuousClock.now }

    /// It's back: locks if it was away for too long.
    func cameBack() {
        defer { leftAt = nil }
        guard let leftAt, asksAgain(away: ContinuousClock.now - leftAt, minutes: lockAfter), activeProfile?.lock != nil else { return }
        lockNow()
    }

    func switchProfile() {
        lockNow()
        unlocking = nil
    }

    func autoOpen() {
        guard active == nil, unlocking == nil else { return }
        if profiles.count == 1 {
            choose(profiles[0].id)
        } else if let last = readFile("last-profile"), let p = profiles.first(where: { $0.id == last && $0.lock == nil }) {
            choose(p.id)
        }
    }

    private func normal() throws -> Active {
        guard let a = active, a.mode == "normal" else { throw VaultError.NotNormal }
        return a
    }

    func setPublic(name: String, color: String, photo: String?) throws {
        guard let a = active, let r = recordOf(a.id) else { return }
        putRecord(try FluidVault.setPublic(profile: r, name: name, color: color, photo: photo))
        if a.mode == "normal" {
            data.profileT = now()
            scheduleSave()
            onChange.forEach { $0() }
        }
    }

    func setLock(kind: String?, secret: String?) throws {
        saveNow()
        let a = try normal()
        guard let r = recordOf(a.id) else { return }
        let out = try FluidVault.setLock(profile: r, session: a.session, lockKind: kind, secret: secret, deviceSecret: deviceSecret)
        putRecord(out.profile)
        active?.session = out.session
        // The stored secret no longer matches: Face ID / Touch ID has to be turned on again.
        Biometrics.remove(a.id)
    }

    /// Checks that `secret` opens this profile's normal mode (not decoy mode),
    /// without switching sessions. Used before turning on Face ID / Touch ID.
    /// Wrong tries count like on the lock screen.
    func verifyNormalSecret(_ secret: String) async -> Bool {
        guard let a = active, a.mode == "normal", !a.preview, let r = recordOf(a.id) else { return false }
        saveNow()
        let ds = deviceSecret, now = epoch()
        let result = await Task.detached(priority: .userInitiated) {
            try? unlockProfile(profile: r, secret: secret, now: now, deviceSecret: ds)
        }.value
        guard let out = result else { return false }
        putRecord(out.profile)
        guard let s = out.session else { return false }
        let normal = ((try? s.mode()) ?? "") == "normal"
        s.forget()
        return normal
    }

    /// Unlocks with the secret stored behind Face ID / Touch ID. It only ever
    /// opens normal mode: if the secret opens anything else, it's deleted.
    func unlockWithBiometrics(_ id: String, secret: String) async -> VaultError? {
        guard let r = recordOf(id) else { return .Damaged }
        let ds = deviceSecret, now = epoch()
        let result = await Task.detached(priority: .userInitiated) {
            try? unlockProfile(profile: r, secret: secret, now: now, deviceSecret: ds)
        }.value
        guard let out = result else { return .Damaged }
        putRecord(out.profile)
        guard let s = out.session else {
            Biometrics.remove(id)
            return out.error ?? .Damaged
        }
        guard ((try? s.mode()) ?? "") == "normal" else {
            s.forget()
            Biometrics.remove(id)
            return .NotNormal
        }
        activate(id, s, "normal")
        return nil
    }

    func decoyOn() -> Bool {
        guard let a = active, a.mode == "normal", let r = recordOf(a.id) else { return false }
        return (try? decoyEnabled(profile: r, session: a.session)) ?? false
    }

    func setDecoy(_ secret: String?) throws {
        saveNow()
        let a = try normal()
        guard let r = recordOf(a.id) else { return }
        var initial = ProfileData()
        initial.settings = data.settings
        initial.show = [:]
        putRecord(try FluidVault.setDecoy(profile: r, session: a.session, secret: secret, initialData: JSON.encode(initial), deviceSecret: deviceSecret))
    }

    func readDecoyData() -> ProfileData? {
        guard let a = active, a.mode == "normal", let r = recordOf(a.id) else { return nil }
        return ((try? readDecoy(profile: r, session: a.session)) ?? nil).flatMap { JSON.decode(ProfileData.self, $0) }
    }

    func writeDecoyData(_ d: ProfileData) throws {
        let a = try normal()
        guard let r = recordOf(a.id) else { return }
        putRecord(try writeDecoy(profile: r, session: a.session, appData: JSON.encode(d)))
    }

    func startPreview() {
        guard let a = active, a.mode == "normal", let d = readDecoyData() else { return }
        saveNow()
        previewData = d
        forgetSearch()
        active?.preview = true
    }

    func exitPreview() {
        guard active?.preview == true else { return }
        previewData = nil
        forgetSearch()
        active?.preview = false
    }

    func removeActiveProfile() throws {
        let a = try normal()
        Biometrics.remove(a.id)
        a.session.forget()
        records.removeAll { JSON.decode(ProfileRecord.self, $0)?.id == a.id }
        saveRecords()
        active = nil
        data = ProfileData()
    }

    // MARK: likes and playlists

    func isLiked(_ t: Track) -> Bool { viewData.likes.contains(trackKey(t)) }

    func toggleLike(_ t: Track) {
        let k = trackKey(t)
        update { d in
            var c = d
            if let i = c.likes.firstIndex(of: k) { c.likes.remove(at: i) } else { c.likes.insert(k, at: 0) }
            return c
        }
    }

    @discardableResult
    func createPlaylist(_ name: String, adding: [Track] = []) -> String {
        let id = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased().prefix(16)
        let n = name.trimmingCharacters(in: .whitespaces)
        update { d in
            var c = d
            c.playlists.append(Playlist(id: String(id), name: n.isEmpty ? "New playlist" : n, tracks: adding.map(trackKey)))
            return c
        }
        return String(id)
    }

    func addToPlaylist(_ id: String, _ add: [Track]) {
        update { d in
            var c = d
            if let i = c.playlists.firstIndex(where: { $0.id == id }) { c.playlists[i].tracks += add.map(trackKey) }
            return c
        }
    }

    func removeFromPlaylist(_ id: String, at index: Int) {
        update { d in
            var c = d
            if let i = c.playlists.firstIndex(where: { $0.id == id }), c.playlists[i].tracks.indices.contains(index) {
                c.playlists[i].tracks.remove(at: index)
            }
            return c
        }
    }

    /// Deletes a playlist. The message right after can put it back in its place.
    func deletePlaylist(_ id: String) {
        guard let name = viewData.playlists.first(where: { $0.id == id })?.name else { return }
        showToast("Deleted \(name)", undo: takeOutPlaylist(id))
    }

    /// Takes a playlist out, and returns what puts it back in its place.
    func takeOutPlaylist(_ id: String) -> () -> Void {
        guard let at = viewData.playlists.firstIndex(where: { $0.id == id }) else { return {} }
        let old = viewData.playlists[at]
        update { d in
            var c = d
            c.playlists.removeAll { $0.id == id }
            return c
        }
        return {
            self.update { d in
                var c = d
                if !c.playlists.contains(where: { $0.id == id }) { c.playlists.insert(old, at: min(at, c.playlists.count)) }
                return c
            }
        }
    }

    func resolve(_ keys: [String]) -> [Track] {
        let prefix = "\(serverKey)|"
        let byId = Dictionary(visibleTracks.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        return keys.compactMap { k in k.hasPrefix(prefix) ? Int64(k.dropFirst(prefix.count)).flatMap { byId[$0] } : nil }
    }

    // MARK: what decoy mode shows

    private var visibleIds: Set<Int64>? { inDecoy ? Set(viewData.show?[serverKey] ?? []) : nil }

    func albumVisible(_ id: Int64?) -> Bool {
        guard let ids = visibleIds else { return true }
        return id.map { ids.contains($0) } ?? false
    }

    var visibleAlbums: [Album] { visibleIds.map { ids in albums.filter { ids.contains($0.id) } } ?? albums }
    var visibleTracks: [Track] {
        guard let ids = visibleIds else { return tracks }
        return tracks.filter { t in t.album_id.map { ids.contains($0) } ?? false }
    }
    var visibleArtists: [Artist] {
        guard visibleIds != nil else { return artists }
        let ids = Set(visibleTracks.flatMap { $0.allArtists.map(\.id) } + visibleAlbums.compactMap(\.album_artist_id))
        return artists.filter { ids.contains($0.id) }
    }

    func filter(_ r: SearchResults) -> SearchResults {
        guard visibleIds != nil else { return r }
        let artistIds = Set(visibleArtists.map(\.id))
        return SearchResults(tracks: r.tracks.filter { albumVisible($0.album_id) },
                             albums: r.albums.filter { albumVisible($0.id) },
                             artists: r.artists.filter { artistIds.contains($0.id) })
    }

    // MARK: toasts

    /// What other devices did away from home, until it's read.
    var linkNews: [LinkEvent] = []
    var toast: String?
    /// Set when what the toast says can be undone.
    private(set) var toastUndo: (() -> Void)?
    /// Goes up when something was deleted, hidden or put back, so the lists of those look again.
    private(set) var deletedChanges = 0
    @ObservationIgnored private var toastTask: Task<Void, Never>?

    func showToast(_ text: String, undo: (() -> Void)? = nil) {
        toast = text
        toastUndo = undo
        toastTask?.cancel()
        toastTask = Task {
            // Longer when there is something to press.
            try? await Task.sleep(nanoseconds: undo == nil ? 3_200_000_000 : 8_000_000_000)
            if !Task.isCancelled {
                toast = nil
                toastUndo = nil
            }
        }
    }

    func undoFromToast() {
        let undo = toastUndo
        toastTask?.cancel()
        toast = nil
        toastUndo = nil
        undo?()
    }
}

/// Whether `away` is long enough to ask for the PIN or password again.
func asksAgain(away: Duration, minutes: Int) -> Bool { minutes > 0 && away >= .seconds(minutes * 60) }
