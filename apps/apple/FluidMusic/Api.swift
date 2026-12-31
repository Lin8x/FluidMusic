import Foundation

struct ApiError: Error, LocalizedError {
    let status: Int
    let message: String
    var errorDescription: String? { message }
}

/// What to say when the server can't play a song found online (same words as the desktop and Android apps).
func playProblem(_ id: String, _ status: Int, _ said: String) -> String {
    if status == 404 {
        return id.hasPrefix("yt-") ? "your server needs an update to play YouTube songs" : "your server no longer has its link. Search for it again"
    }
    return said.isEmpty ? "your server answered \(status)" : said
}

/// Normalises a typed server address: adds http:// and strips trailing slashes.
func normaliseUrl(_ input: String) -> String {
    var u = input.trimmingCharacters(in: .whitespaces)
    if u.isEmpty { return "" }
    if !u.lowercased().hasPrefix("http://") && !u.lowercased().hasPrefix("https://") { u = "http://" + u }
    guard let c = URLComponents(string: u), let host = c.host, !host.isEmpty, let scheme = c.scheme else { return "" }
    var out = "\(scheme)://\(host)"
    if let p = c.port { out += ":\(p)" }
    var path = c.path
    while path.hasSuffix("/") { path.removeLast() }
    return out + path
}

func validToken(_ t: String) -> Bool {
    let s = t.trimmingCharacters(in: .whitespaces)
    return s.count == 67 && s.hasPrefix("fm_") && s.dropFirst(3).allSatisfy { "0123456789abcdef".contains($0) }
}

/// Client for the fluidmusic-server HTTP API.
struct Api {
    let conn: ServerConn

    private func request(_ method: String, _ path: String, body: Data? = nil, headers: [String: String] = [:], timeout: TimeInterval = 30) async throws -> (Int, Data, HTTPURLResponse) {
        do {
            return try await once(method, path, body: body, headers: headers, timeout: timeout)
        } catch let e as ApiError where e.status == 428 && conn.linked == true {
            // A risky call on a linked server: ask the person, then send it again.
            guard await ConfirmYou.ask() else { throw e }
            return try await once(method, path, body: body, headers: headers.merging(["X-Confirmed": "1"]) { $1 }, timeout: timeout)
        }
    }

    private func once(_ method: String, _ path: String, body: Data?, headers: [String: String], timeout: TimeInterval) async throws -> (Int, Data, HTTPURLResponse) {
        guard let url = URL(string: conn.url + path) else { throw ApiError(status: 0, message: "Bad address") }
        var r = URLRequest(url: url, timeoutInterval: timeout)
        r.httpMethod = method
        r.setValue("Bearer \(conn.token)", forHTTPHeaderField: "Authorization")
        for (k, v) in headers { r.setValue(v, forHTTPHeaderField: k) }
        r.httpBody = body
        let data: Data
        let resp: URLResponse
        do {
            (data, resp) = try await URLSession.shared.data(for: r)
        } catch {
            throw ApiError(status: 0, message: "Can't reach the server")
        }
        guard let http = resp as? HTTPURLResponse else { throw ApiError(status: 0, message: "Can't reach the server") }
        if !(200..<300).contains(http.statusCode) {
            let msg = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
            throw ApiError(status: http.statusCode, message: msg ?? HTTPURLResponse.localizedString(forStatusCode: http.statusCode))
        }
        return (http.statusCode, data, http)
    }

    private func get<T: Decodable>(_ path: String) async throws -> T {
        let (_, data, _) = try await request("GET", path)
        return try JSONDecoder().decode(T.self, from: data)
    }

    private func q(_ s: String) -> String { s.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed.subtracting(CharacterSet(charactersIn: "&=+"))) ?? s }

    func health() async throws -> Health { try await get("/api/health") }
    func me() async throws -> Me { try await get("/api/me") }
    func albums() async throws -> [Album] { try await get("/api/albums") }
    func album(_ id: Int64) async throws -> AlbumDetail { try await get("/api/albums/\(id)") }
    func artists() async throws -> [Artist] { try await get("/api/artists") }
    func artist(_ id: Int64) async throws -> ArtistDetail { try await get("/api/artists/\(id)") }
    /// Merges artist `id` into `into`: the same artist under another name (admins).
    func mergeArtist(_ id: Int64, into: Int64) async throws {
        _ = try await request("POST", "/api/artists/\(id)/merge", body: json(["into": into]), headers: jsonHeader)
    }
    /// Songs under `name` count as artist `id` from now on; an artist called `name` is merged in (admins).
    func addArtistAlias(_ id: Int64, name: String) async throws {
        _ = try await request("POST", "/api/artists/\(id)/aliases", body: json(["name": name]), headers: jsonHeader)
    }
    func tracks() async throws -> [Track] { try await get("/api/tracks?limit=5000") }
    func search(_ text: String) async throws -> SearchResults { try await get("/api/search?q=\(q(text))&limit=30") }

    func streamURL(_ id: Int64, quality: String, canTranscode: Bool) -> URL? {
        let kbps: Int? = ["High": 256, "Normal": 160, "Data saver": 96][quality]
        var s = "\(conn.url)/api/tracks/\(id)/stream?token=\(q(conn.token))"
        if let k = kbps, canTranscode { s += "&format=aac&bitrate=\(k)" }
        return URL(string: s)
    }

    func coverURL(_ trackId: Int64) -> URL? { URL(string: "\(conn.url)/api/tracks/\(trackId)/cover?token=\(q(conn.token))") }

    /// Cover for any track, including suggested ones, stations and episodes.
    func coverURL(for t: Track) -> URL? {
        if t.radio != nil || t.podcast != nil {
            return (t.radio?.image ?? t.podcast?.image).flatMap(mediaImageURL)
        }
        if let e = t.external {
            return e.has_cover ? URL(string: "\(conn.url)/api/discover/cover/\(e.id)?token=\(q(conn.token))") : nil
        }
        return coverURL(t.id)
    }

    /// Station and podcast artwork, fetched by your server.
    func mediaImageURL(_ id: String) -> URL? { URL(string: "\(conn.url)/api/media/image/\(q(id))?token=\(q(conn.token))") }
    func radioStreamURL(_ id: String) -> URL? { URL(string: "\(conn.url)/api/radio/stream/\(q(id))?token=\(q(conn.token))") }
    func podcastStreamURL(_ id: String) -> URL? { URL(string: "\(conn.url)/api/podcasts/stream/\(q(id))?token=\(q(conn.token))") }

    // MARK: discovery and remote playback

    func discover(genres: [String], artists: [String], limit: Int = 12) async throws -> DiscoveryResult {
        try await get("/api/discover?genres=\(q(genres.joined(separator: ",")))&artists=\(q(artists.joined(separator: ",")))&limit=\(limit)")
    }

    func externalStreamURL(_ e: ExternalSong) -> URL? { URL(string: "\(conn.url)/api/discover/stream/\(e.id)?token=\(q(conn.token))") }

    func players() async throws -> [RemotePlayer] { try await get("/api/players") }
    func player(_ id: String) async throws -> RemotePlayer { try await get("/api/players/\(id)") }

    /// A player's state once it's newer than `rev` (the server waits up to `wait` seconds).
    func player(_ id: String, after rev: Int64, wait: Int = 25) async throws -> RemotePlayer {
        try await get("/api/players/\(id)?after=\(rev)&wait=\(wait)")
    }

    func registerPlayer(id: String, name: String, kind: String) async throws {
        _ = try await request("POST", "/api/players", body: json(["id": id, "name": name, "kind": kind]), headers: jsonHeader)
    }

    func reportPlayer(_ id: String, state: PlayerState) async throws {
        _ = try await request("PUT", "/api/players/\(id)/state", body: try JSONEncoder().encode(state), headers: jsonHeader)
    }

    func sendCommand(_ id: String, _ command: [String: Any]) async throws {
        _ = try await request("POST", "/api/players/\(id)/commands", body: json(command), headers: jsonHeader)
    }

    func takeCommands(_ id: String, after: Int64, wait: Int = 25) async throws -> [[String: Any]] {
        let (_, d, _) = try await request("GET", "/api/players/\(id)/commands?after=\(after)&wait=\(wait)")
        return ((try? JSONSerialization.jsonObject(with: d)) as? [[String: Any]]) ?? []
    }

    // MARK: linked devices

    func newLinkCode() async throws -> LinkCode {
        let (_, d, _) = try await request("POST", "/api/link/code")
        return try JSONDecoder().decode(LinkCode.self, from: d)
    }
    func linkRequests() async throws -> [LinkRequest] { try await get("/api/link/requests") }
    /// Returns the linked device's id.
    @discardableResult
    func approveLink(_ id: String, permission: String) async throws -> String {
        let (_, d, _) = try await request("POST", "/api/link/requests/\(q(id))/approve", body: json(["permission": permission]), headers: jsonHeader)
        return obj(d)["device"] as? String ?? ""
    }

    // MARK: devices on the same network (only the library inside the app answers these)

    /// Lets other devices find this one for a few seconds more; says who's asking.
    func nearbyVisible(_ name: String) async throws -> NearbyVisible { try await post("/api/nearby/visible", ["name": name]) }
    /// Asks the device at `address` to sync; returns the digits both screens show.
    func nearbyLink(_ address: String, name: String, kind: String) async throws -> String {
        let (_, d, _) = try await request("POST", "/api/nearby/link", body: json(["address": address, "name": name, "kind": kind]), headers: jsonHeader)
        return obj(d)["digits"] as? String ?? ""
    }
    /// Waits for the yes on the other device, as long as it takes; returns its name.
    func nearbyFinish() async throws -> String {
        let (_, d, _) = try await request("POST", "/api/nearby/finish", timeout: 720)
        return obj(d)["name"] as? String ?? ""
    }
    func nearbyOpen() async throws -> NearbyWay { try await post("/api/nearby/open", [:]) }
    func nearbyForget() async throws { _ = try await request("DELETE", "/api/nearby/link") }
    /// The sync key a newly linked device asks for, once it does.
    func nearbyPair(_ device: String) async throws -> NearbyPair? { try await get("/api/nearby/pairs?device=\(q(device))") }

    func denyLink(_ id: String) async throws { _ = try await request("POST", "/api/link/requests/\(q(id))/deny") }
    /// What other linked devices did away from home, told to this one once.
    func linkNews() async throws -> [LinkEvent] { try await post("/api/link/news", [:]) }
    func linkedDevices() async throws -> [LinkedDevice] { try await get("/api/link/devices") }
    func renameLinked(_ id: String, name: String) async throws {
        _ = try await request("PUT", "/api/link/devices/\(q(id))", body: json(["name": name]), headers: jsonHeader)
    }
    func removeLinked(_ id: String) async throws { _ = try await request("DELETE", "/api/link/devices/\(q(id))") }
    /// Takes back a removal from the last 7 days.
    func restoreLinked(_ id: String) async throws { _ = try await request("POST", "/api/link/devices/\(q(id))/restore") }

    // MARK: away from home

    private func post<T: Decodable>(_ path: String, _ body: [String: Any], timeout: TimeInterval = 60) async throws -> T {
        let (_, d, _) = try await request("POST", path, body: json(body), headers: jsonHeader, timeout: timeout)
        return try JSONDecoder().decode(T.self, from: d)
    }
    func away() async throws -> AwayState { try await get("/api/away") }
    func awayGuide() async throws -> AwayGuide { try await get("/api/away/guide") }
    /// Opens the listener a tunnel or proxy needs.
    func awayReady() async throws { _ = try await request("POST", "/api/away/ready") }
    func awayAdd(_ kind: String, url: String) async throws {
        _ = try await request("POST", "/api/away/ways", body: json(["kind": kind, "url": url]), headers: jsonHeader, timeout: 60)
    }
    func awayOff(_ kind: String) async throws -> AwayLeft? {
        let (_, d, _) = try await request("DELETE", "/api/away/ways/\(q(kind))", timeout: 120)
        return try JSONDecoder().decode(AwayOff.self, from: d).left
    }
    /// `patient` waits for a new address to spread, up to a few minutes.
    func awayTest(_ kind: String, patient: Bool) async throws -> [LinkTest] {
        try await post("/api/away/test", ["kind": kind, "patient": patient], timeout: 300)
    }
    func awayToken(_ token: String) async throws -> AwayDomains { try await post("/api/away/cloudflare/token", ["token": token]) }
    func awayForget() async throws { _ = try await request("DELETE", "/api/away/cloudflare/token") }
    /// The address the apps will use on `domain`.
    func awayDomain(_ domain: String) async throws -> String {
        let r: AwayHost = try await post("/api/away/cloudflare/domain", ["domain": domain])
        return r.host
    }
    /// True when the key can do more than it needs to. It's only kept then with `anyway`.
    func awayKey(_ domain: String, token: String, anyway: Bool) async throws -> Bool {
        let r: AwayMore = try await post("/api/away/cloudflare/key", ["domain": domain, "token": token, "anyway": anyway])
        return r.more
    }
    func awayStart(_ domain: String, host: String, gate: Bool) async throws {
        _ = try await request("POST", "/api/away/cloudflare/start", body: json(["domain": domain, "host": host, "gate": gate]), headers: jsonHeader)
    }

    // About this device's own link (answered on this device).
    func connection() async throws -> LinkConnection { try await get("/gateway/state") }
    func testConnection() async throws -> [LinkTest] { try await get("/gateway/test") }
    func setNeverPublic(_ on: Bool) async throws {
        _ = try await request("PUT", "/gateway/never-public", body: json(["on": on]), headers: jsonHeader)
    }
    /// The network changed: look for the best way to the server again.
    func recheckRoutes() async throws { _ = try await request("POST", "/gateway/recheck") }

    // MARK: sync

    private func json(_ o: Any) -> Data { (try? JSONSerialization.data(withJSONObject: o)) ?? Data() }
    private func obj(_ d: Data) -> [String: Any] { ((try? JSONSerialization.jsonObject(with: d)) as? [String: Any]) ?? [:] }
    private let jsonHeader = ["Content-Type": "application/json"]

    func syncCreate(id: String, data: Data, device: [String: String]) async throws {
        _ = try await request("POST", "/api/sync", body: json(["id": id, "data": data.base64EncodedString(), "device": device]), headers: jsonHeader)
    }

    struct Blob { let data: Data; let version: Int64; let epoch: Int; var newKey = false }

    func syncGet(_ id: String, device: String) async throws -> Blob {
        let (_, data, http) = try await request("GET", "/api/sync/\(id)", headers: ["X-Device": device])
        let v = Int64(http.value(forHTTPHeaderField: "x-version") ?? "") ?? 0
        let e = Int(http.value(forHTTPHeaderField: "x-epoch") ?? "") ?? 0
        return Blob(data: data, version: v, epoch: e, newKey: http.value(forHTTPHeaderField: "x-new-key") != nil)
    }

    func syncPut(_ id: String, device: String, version: Int64, epoch: Int, data: Data) async throws -> Int64 {
        let (_, d, _) = try await request("PUT", "/api/sync/\(id)", body: data, headers: [
            "X-Device": device, "X-Version": String(version), "X-Epoch": String(epoch), "Content-Type": "application/octet-stream",
        ])
        return (obj(d)["version"] as? NSNumber)?.int64Value ?? version + 1
    }

    func syncDelete(_ id: String, device: String) async throws {
        _ = try await request("DELETE", "/api/sync/\(id)", headers: ["X-Device": device])
    }

    struct DeviceInfo: Codable, Identifiable { let id: String; let name: String; let added_at: Int64; let last_seen: Int64? }
    struct PublicKey: Codable { let id: String; let public_key: String }

    func syncDevices(_ id: String, device: String) async throws -> [DeviceInfo] {
        let (_, d, _) = try await request("GET", "/api/sync/\(id)/devices", headers: ["X-Device": device])
        return try JSONDecoder().decode([DeviceInfo].self, from: d)
    }

    func syncPublicKeys(_ id: String, device: String) async throws -> [PublicKey] {
        let (_, d, _) = try await request("GET", "/api/sync/\(id)/public-keys", headers: ["X-Device": device])
        return try JSONDecoder().decode([PublicKey].self, from: d)
    }

    func syncMyKey(_ id: String, device: String) async throws -> (String, Int) {
        let (_, d, _) = try await request("GET", "/api/sync/\(id)/key", headers: ["X-Device": device])
        let o = obj(d)
        return (o["wrapped_key"] as? String ?? "", (o["epoch"] as? NSNumber)?.intValue ?? 0)
    }

    /// Finds the sync space for recovery words, by the id they give.
    func syncRecover(_ id: String) async throws -> String {
        let (_, d, _) = try await request("GET", "/api/sync/recover", headers: ["X-Device": id])
        return obj(d)["sync"] as? String ?? ""
    }

    func syncAddDevice(_ id: String, device: String, epoch: Int, newDevice: [String: String]) async throws {
        var h = jsonHeader
        h["X-Device"] = device
        _ = try await request("POST", "/api/sync/\(id)/devices", body: json(["epoch": epoch, "device": newDevice]), headers: h)
    }

    func syncRotate(_ id: String, device: String, body: [String: Any]) async throws -> (Int64, Int) {
        var h = jsonHeader
        h["X-Device"] = device
        let (_, d, _) = try await request("POST", "/api/sync/\(id)/rotate", body: json(body), headers: h)
        let o = obj(d)
        return ((o["version"] as? NSNumber)?.int64Value ?? 0, (o["epoch"] as? NSNumber)?.intValue ?? 0)
    }

    func pairStart(publicKey: String, name: String) async throws -> String {
        let (_, d, _) = try await request("POST", "/api/pair", body: json(["public_key": publicKey, "name": name]), headers: jsonHeader)
        return obj(d)["code"] as? String ?? ""
    }

    func pairGet(_ code: String) async throws -> (String, String) {
        let (_, d, _) = try await request("GET", "/api/pair/\(q(code))")
        let o = obj(d)
        return (o["public_key"] as? String ?? "", o["name"] as? String ?? "")
    }

    func pairAnswer(_ code: String, answer: String) async throws {
        _ = try await request("POST", "/api/pair/\(q(code))/answer", body: json(["answer": answer]), headers: jsonHeader)
    }

    func pairTake(_ code: String) async throws -> String? {
        let (status, d, _) = try await request("GET", "/api/pair/\(q(code))/answer")
        if status == 204 || d.isEmpty { return nil }
        return obj(d)["answer"] as? String
    }

    // MARK: backups

    struct BackupItem: Codable, Identifiable { var id: String { name }; let name: String; let size: Int64; let created_at: Int64 }

    func backupList(_ ns: String) async throws -> [BackupItem] {
        let (_, d, _) = try await request("GET", "/api/backups/\(ns)")
        return try JSONDecoder().decode([BackupItem].self, from: d)
    }

    func backupPut(_ ns: String, name: String, data: Data) async throws {
        _ = try await request("PUT", "/api/backups/\(ns)/\(q(name))", body: data, headers: ["Content-Type": "application/octet-stream"])
    }

    func backupGet(_ ns: String, name: String) async throws -> Data {
        try await request("GET", "/api/backups/\(ns)/\(q(name))").1
    }

    func backupDelete(_ ns: String, name: String) async throws {
        _ = try await request("DELETE", "/api/backups/\(ns)/\(q(name))")
    }
}

// MARK: - Lyrics, radio, podcasts, library admin, backup copies, imports

extension Api {
    private func send<B: Encodable, T: Decodable>(_ method: String, _ path: String, _ body: B) async throws -> T {
        let (_, data, _) = try await request(method, path, body: try JSONEncoder().encode(body), headers: jsonHeader)
        return try JSONDecoder().decode(T.self, from: data)
    }

    private func sendNoReply<B: Encodable>(_ method: String, _ path: String, _ body: B) async throws {
        _ = try await request(method, path, body: try JSONEncoder().encode(body), headers: jsonHeader)
    }

    func lyrics(_ id: Int64, online: Bool) async throws -> LyricsResult {
        try await get("/api/tracks/\(id)/lyrics?online=\(online ? 1 : 0)")
    }

    func radioSearch(q text: String?, tag: String?, limit: Int = 48) async throws -> StationsResult {
        var p = "limit=\(limit)"
        if let text, !text.isEmpty { p += "&q=\(q(text))" }
        if let tag, !tag.isEmpty { p += "&tag=\(q(tag))" }
        return try await get("/api/radio/search?\(p)")
    }

    /// YouTube, Spotify and SoundCloud search through your server (external.rs).
    /// Artists that sound like yours (Deezer, through your server).
    func externalSimilar(_ r: SimilarRequest) async throws -> SimilarResult { try await send("POST", "/api/external/similar", r) }
    /// An artist's photo and releases, by name (Deezer, through your server).
    func externalArtist(_ name: String) async throws -> ArtistProfile { try await send("POST", "/api/external/artist", ["name": name]) }
    /// Every song by an artist (Deezer, through your server), a part at a time.
    func externalArtistSongs(_ name: String, from: Int) async throws -> ArtistSongsPart {
        let body = try JSONEncoder().encode(ArtistSongsRequest(name: name, from: from))
        let (_, data, _) = try await request("POST", "/api/external/artist/songs", body: body, headers: jsonHeader, timeout: 100)
        return try JSONDecoder().decode(ArtistSongsPart.self, from: data)
    }
    /// What YouTube or SoundCloud says about a song's page, without downloading it. yt-dlp can take a while.
    func externalAbout(_ url: String) async throws -> AboutResult {
        let (_, data, _) = try await request("POST", "/api/external/about", body: try JSONEncoder().encode(["url": url]), headers: jsonHeader, timeout: 100)
        return try JSONDecoder().decode(AboutResult.self, from: data)
    }
    /// The songs of a playlist found online (404 or 405 from an older server). A long one takes a while.
    func externalPlaylist(_ r: PlaylistRequest) async throws -> OnlinePlaylist {
        let (_, data, _) = try await request("POST", "/api/external/playlist", body: try JSONEncoder().encode(r), headers: jsonHeader, timeout: 100)
        return try JSONDecoder().decode(OnlinePlaylist.self, from: data)
    }
    func externalSearch(_ r: ExternalRequest) async throws -> ExternalResult { try await send("POST", "/api/external/search", r) }

    /// Finds a YouTube video's stream on your server, without saving anything (newer servers, downloads on).
    /// yt-dlp can take a while, so this waits longer than other calls.
    func watchYoutube(_ videoId: String) async throws -> WatchStream {
        let (_, data, _) = try await request("GET", "/api/watch/youtube/\(q(videoId))", timeout: 120)
        return try JSONDecoder().decode(WatchStream.self, from: data)
    }

    func watchStreamURL(_ id: String) -> URL? { URL(string: "\(conn.url)/api/watch/stream/\(q(id))?token=\(q(conn.token))") }
    func radioStation(_ uuid: String) async throws -> StationResult { try await get("/api/radio/station/\(q(uuid))") }
    func podcastSearch(_ text: String) async throws -> PodcastSearchResult { try await get("/api/podcasts/search?q=\(q(text))") }
    func podcastFeed(_ url: String) async throws -> FeedResult { try await get("/api/podcasts/feed?url=\(q(url))") }

    // Library (admin)

    func libraries() async throws -> LibrariesResult { try await get("/api/libraries") }
    func browse(_ path: String?) async throws -> FsListing {
        try await get("/api/fs" + (path.map { "?path=\(q($0))" } ?? ""))
    }
    func addLibrary(_ path: String) async throws { try await sendNoReply("POST", "/api/libraries", ["path": path]) }
    func removeLibrary(_ path: String) async throws -> RemovedFolder {
        let (_, d, _) = try await request("DELETE", "/api/libraries?path=\(q(path))")
        return try JSONDecoder().decode(RemovedFolder.self, from: d)
    }
    func scan() async throws -> ScanResult {
        let (_, d, _) = try await request("POST", "/api/scan")
        return try JSONDecoder().decode(ScanResult.self, from: d)
    }

    // Backup destinations (admin)

    func targets() async throws -> [BackupTarget] {
        let r: TargetsResult = try await get("/api/targets")
        return r.targets
    }
    func createTarget(_ b: TargetBody) async throws -> BackupTarget { try await send("POST", "/api/targets", b) }
    func updateTarget(_ id: String, _ b: TargetBody) async throws -> BackupTarget { try await send("PUT", "/api/targets/\(q(id))", b) }
    func deleteTarget(_ id: String) async throws { _ = try await request("DELETE", "/api/targets/\(q(id))") }
    func testTarget(_ d: TargetDest) async throws -> TargetTest { try await send("POST", "/api/targets/test", d) }
    func runTarget(_ id: String) async throws -> TargetRun {
        let (_, d, _) = try await request("POST", "/api/targets/\(q(id))/run")
        let r = try JSONDecoder().decode(TargetRunResult.self, from: d)
        return r.run
    }

    // Plugins (Plugins.swift)

    func hidden() async throws -> [HiddenFile] {
        let r: HiddenFiles = try await get("/api/hidden")
        return r.hidden
    }
    /// Takes a song out of the library; its file stays where it is. Returns where, for `unhide`.
    func hide(_ trackId: Int64) async throws -> HiddenFile {
        let (_, d, _) = try await request("POST", "/api/hidden", body: json(["track_id": trackId]), headers: ["Content-Type": "application/json"])
        return try JSONDecoder().decode(HidFile.self, from: d).hidden
    }
    func unhide(_ path: String) async throws { _ = try await request("DELETE", "/api/hidden?path=\(q(path))") }

    /// Deletes a song's file. Returns what puts it back (nothing on older servers). `block` keeps the song from coming back.
    func deleteSong(_ id: Int64, block: Bool) async throws -> [String] {
        let (_, d, _) = try await request("DELETE", "/api/tracks/\(id)?block=\(block)")
        return try JSONDecoder().decode(UndoDelete.self, from: d).undo ?? []
    }
    /// Deletes many songs' files, listed together as `name`. One that can't be deleted doesn't stop the others.
    func deleteSongs(_ ids: [Int64], block: Bool, name: String) async throws -> DeletedSongs {
        struct Body: Encodable { let ids: [Int64]; let block: Bool; let name: String }
        let (_, d, _) = try await request("POST", "/api/tracks/delete", body: try JSONEncoder().encode(Body(ids: ids, block: block, name: name)), headers: jsonHeader, timeout: 300)
        return try JSONDecoder().decode(DeletedSongs.self, from: d)
    }
    /// Deletes a hidden file, like `deleteSong`.
    func deleteHidden(_ path: String, block: Bool) async throws -> [String] {
        let (_, d, _) = try await request("DELETE", "/api/hidden/file?path=\(q(path))&block=\(block)")
        return try JSONDecoder().decode(UndoDelete.self, from: d).undo ?? []
    }
    /// Deleted songs that can still be put back, newest first.
    func deleted() async throws -> [DeletedSong] {
        let r: DeletedSongList = try await get("/api/deleted")
        return r.deleted
    }
    func restoreDeleted(_ ids: [String]) async throws -> RestoredSongs { try await deletedSongs("restore", ids) }
    /// Removes the files of deleted songs for good.
    func removeDeleted(_ ids: [String]) async throws -> RestoredSongs { try await deletedSongs("remove", ids) }
    private func deletedSongs(_ what: String, _ ids: [String]) async throws -> RestoredSongs {
        let (_, d, _) = try await request("POST", "/api/deleted/\(what)", body: try JSONEncoder().encode(["ids": ids]), headers: jsonHeader, timeout: 300)
        return try JSONDecoder().decode(RestoredSongs.self, from: d)
    }
    /// Deleted songs kept from coming back.
    func blocked() async throws -> [BlockedSong] {
        let r: BlockedSongs = try await get("/api/blocked")
        return r.blocked
    }
    func unblock(_ id: Int64) async throws { _ = try await request("DELETE", "/api/blocked/\(id)") }

    /// Why a song found online doesn't play, in the server's words, or nil when
    /// the server can play it after all. Waits while the server gets it.
    func whyNotPlaying(_ id: String) async -> String? {
        guard let url = URL(string: "\(conn.url)/api/discover/stream/\(q(id))") else { return "its address didn't work" }
        var r = URLRequest(url: url, timeoutInterval: 300)
        r.setValue("Bearer \(conn.token)", forHTTPHeaderField: "Authorization")
        r.setValue("bytes=0-1", forHTTPHeaderField: "Range")
        do {
            // Only the answer's start is read, not the sound itself.
            let (bytes, resp) = try await URLSession.shared.bytes(for: r)
            guard let http = resp as? HTTPURLResponse else { return "can't reach your server" }
            if (200..<300).contains(http.statusCode) {
                bytes.task.cancel()
                return nil
            }
            var data = Data()
            for try await b in bytes {
                data.append(b)
                if data.count > 4096 { break }
            }
            let said = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
            return playProblem(id, http.statusCode, said ?? "")
        } catch {
            return "can't reach your server"
        }
    }

    func siteDownloads() async throws -> SiteJobs { try await get("/api/downloads") }
    /// Stops the downloads for now, or goes on with them. The server remembers it, and the songs still to come.
    func pauseSiteDownloads(_ paused: Bool) async throws {
        _ = try await request("POST", "/api/downloads/pause", body: json(["paused": paused]), headers: jsonHeader)
    }
    /// Starts every failed download again.
    func retrySiteDownloads() async throws { _ = try await request("POST", "/api/downloads/retry") }
    /// Whether the server's YouTube downloader (yt-dlp) is on and ready.
    func downloadToolReady() async throws -> Bool {
        struct Tool: Codable { var ready: Bool }
        struct Answer: Codable { var tool: Tool }
        let r: Answer = try await get("/api/downloads")
        return r.tool.ready
    }
    func startSiteDownload(_ url: String, video: Bool) async throws {
        _ = try await request("POST", "/api/downloads", body: json(["url": url, "video": video]), headers: ["Content-Type": "application/json"])
    }
    /// Downloads a song found on a free music site into your music folder. True when you already had it.
    func saveFound(_ id: String) async throws -> Bool {
        struct Saved: Codable { var duplicate: Bool }
        let (_, data, _) = try await request("POST", "/api/discover/save/\(q(id))", timeout: 600)
        return try JSONDecoder().decode(Saved.self, from: data).duplicate
    }
    /// Every song of a playlist, each its own download; songs you have are skipped.
    func startPlaylistDownload(_ url: String) async throws -> PlaylistStart {
        // Reading a long playlist takes a while.
        let (_, data, _) = try await request("POST", "/api/downloads/playlist", body: json(["url": url, "video": false]), headers: jsonHeader, timeout: 100)
        return try JSONDecoder().decode(PlaylistStart.self, from: data)
    }
    /// Turns a playlist into an album (PlaylistAlbum.swift). Writing many files takes a while.
    func playlistToAlbum(_ body: PlaylistToAlbum) async throws -> PlaylistAlbumMade {
        let (_, data, _) = try await request("POST", "/api/playlist-albums", body: try JSONEncoder().encode(body), headers: jsonHeader, timeout: 600)
        return try JSONDecoder().decode(PlaylistAlbumMade.self, from: data)
    }
    func undoPlaylistAlbum(_ id: String) async throws { _ = try await request("POST", "/api/playlist-albums/\(q(id))/undo", timeout: 600) }
    /// The album made from this online playlist, if there is one.
    func playlistAlbum(_ url: String) async throws -> PlaylistAlbum? {
        struct Answer: Codable { var album: PlaylistAlbum? }
        let r: Answer = try await get("/api/playlist-albums?url=\(q(url))")
        return r.album
    }
    func removeSiteDownload(_ id: String) async throws { _ = try await request("DELETE", "/api/downloads/\(q(id))") }
    /// Stops every download still to come, or takes the failed ones off the list.
    func removeSiteDownloads(failed: Bool) async throws { _ = try await request("DELETE", "/api/downloads?failed=\(failed)") }
    /// Several songs at once (up to `songsMax`); ones you have, or that are on their way, are skipped.
    func startSongsDownload(_ songs: [SongToGet]) async throws -> SongsStart {
        let (_, data, _) = try await request("POST", "/api/downloads/songs", body: try JSONEncoder().encode(SongsRequest(songs: songs)), headers: jsonHeader, timeout: 100)
        return try JSONDecoder().decode(SongsStart.self, from: data)
    }

    func plugins() async throws -> PluginList { try await get("/api/plugins") }
    func installPlugin(_ id: String) async throws { _ = try await request("POST", "/api/plugins/\(q(id))") }
    func setPlugin(_ id: String, _ body: PluginChange) async throws { try await sendNoReply("PUT", "/api/plugins/\(q(id))", body) }
    func removePlugin(_ id: String) async throws { _ = try await request("DELETE", "/api/plugins/\(q(id))") }
    /// Without `confirm` the server only reads the file, so you can see what it asks for.
    func pluginFile(_ bytes: Data, confirm: Bool) async throws -> PluginFileResult {
        let (_, d, _) = try await request("POST", "/api/plugins/file" + (confirm ? "?confirm=1" : ""), body: bytes, headers: ["Content-Type": "application/wasm"])
        return try JSONDecoder().decode(PluginFileResult.self, from: d)
    }
    func pluginSearch(_ text: String) async throws -> PluginSongs { try await get("/api/plugins/search?q=\(q(text))") }
    /// The playlist behind a link, in the same shape as an import, and the sites it reached.
    func pluginImport(_ r: PluginImportRequest) async throws -> (ImportResult, [Lookup]) {
        let (_, d, _) = try await request("POST", "/api/plugins/import", body: try JSONEncoder().encode(r), headers: jsonHeader)
        let res = try JSONDecoder().decode(ImportResult.self, from: d)
        let l = (try? JSONDecoder().decode(LookupsOnly.self, from: d))?.lookups ?? []
        return (res, l)
    }
    func pluginLyrics(title: String, artist: String) async throws -> PluginLyrics {
        try await get("/api/plugins/lyrics?title=\(q(title))&artist=\(q(artist))")
    }

    // Imports from other services (nothing is stored on the server)

    /// Reads an export: a file, or a zip of them.
    func importFile(name: String, _ bytes: Data) async throws -> ImportResult {
        let (_, d, _) = try await request("POST", "/api/import/file?name=\(q(name))", body: bytes, headers: ["Content-Type": "application/octet-stream"], timeout: 120)
        return try JSONDecoder().decode(ImportResult.self, from: d)
    }

    /// Finds each of these songs (at most 10) on YouTube.
    func findSongs(_ songs: [WantedSong]) async throws -> FoundSongs {
        let (_, d, _) = try await request("POST", "/api/external/find", body: try JSONEncoder().encode(["songs": songs]), headers: jsonHeader, timeout: 100)
        return try JSONDecoder().decode(FoundSongs.self, from: d)
    }
}
