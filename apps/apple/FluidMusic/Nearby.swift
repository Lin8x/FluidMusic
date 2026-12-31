import Foundation
import UIKit

// Syncing with a device on the same network, with no server and no token. One
// of the two keeps the encrypted sync data in the library inside its app; the
// other reaches it through the encrypted channel (server/src/nearby.rs). The
// steps are the same in the computer app (apps/desktop/src/lib/nearby.ts).

/// How other devices see this one now, and which of them ask to sync.
struct NearbyVisible: Codable {
    let id: String
    let port: Int
    let requests: [LinkRequest]
}

/// The way to the device this one syncs with, on this device.
struct NearbyWay: Codable {
    let url: String
    let token: String
}

struct NearbyPair: Codable {
    let code: String
    let public_key: String
}

@MainActor
struct Nearby {
    let app: AppModel
    let sync: SyncEngine

    /// Which linked device each synced device is, so removing one removes both.
    private static let linksKey = "fm.nearbyLinks"

    var me: String { UIDevice.current.name }

    private func own() throws -> Api {
        guard let c = app.conn, c.local == true else { throw ApiError(status: 0, message: "Music isn't kept on this device") }
        return Api(conn: c)
    }

    func visible() async throws -> NearbyVisible { try await own().nearbyVisible(me) }

    /// Asks `d` to sync; both screens then show the digits this returns.
    func ask(_ d: NearbyDevice) async throws -> String {
        try await own().nearbyLink(d.url, name: me, kind: UIDevice.current.userInterfaceIdiom == .pad ? "tablet" : "phone")
    }

    /// After `ask`: waits for the yes there, then joins its sync, with a new profile if `fresh`. Returns its name.
    func finish(fresh: Bool) async throws -> String {
        let a = try own()
        let name = try await a.nearbyFinish()
        do {
            let way = try await a.nearbyOpen()
            let c = ServerConn(url: way.url, token: way.token, name: name, linked: true, nearby: true)
            try await sync.join(Api(conn: c), name: me, fresh: fresh)
            app.chooseSyncServer(c)
        } catch {
            try? await a.nearbyForget()
            throw error
        }
        return name
    }

    /// Stops waiting for the other person's yes.
    func cancel() async { try? await own().nearbyForget() }

    /// Says yes to a device: it gets this profile's sync, and nothing else.
    func approve(_ r: LinkRequest) async throws {
        let a = try own()
        let before = app.syncServer
        if before == nil { app.chooseSyncServer(ServerConn(url: "", token: "", own: true)) }
        let device: String
        do {
            if app.data.sync == nil { try await sync.enable(name: me) }
            device = try await a.approveLink(r.id, permission: "sync")
        } catch {
            // Nothing joined, so nothing is left behind but this device's own sync.
            if app.data.sync == nil { app.chooseSyncServer(before) }
            throw error
        }
        // It asks for the sync key now, through its own encrypted channel.
        for _ in 0..<60 {
            if let p = try await a.nearbyPair(device) {
                let id = try await sync.approve(.init(code: p.code, name: r.name, publicKey: p.public_key, verification: ""))
                var links = UserDefaults.standard.dictionary(forKey: Self.linksKey) ?? [:]
                links[id] = device
                UserDefaults.standard.set(links, forKey: Self.linksKey)
                return
            }
            try await Task.sleep(for: .seconds(1))
        }
        throw ApiError(status: 0, message: "“\(r.name)” stopped answering. Try again on it.")
    }

    func deny(_ r: LinkRequest) async { try? await own().denyLink(r.id) }

    /// Cuts off a device that synced through this one.
    func forget(_ syncDevice: String) async throws {
        var links = UserDefaults.standard.dictionary(forKey: Self.linksKey) ?? [:]
        guard let link = links.removeValue(forKey: syncDevice) as? String else { return }
        try await own().removeLinked(link)
        UserDefaults.standard.set(links, forKey: Self.linksKey)
    }

    /// On the device that joined: stops syncing here. The other one keeps its data.
    func leave() async {
        sync.leave()
        app.chooseSyncServer(nil)
        try? await own().nearbyForget()
    }
}
