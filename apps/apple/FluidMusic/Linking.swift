import FluidVault
import Foundation
import UIKit

// Linking this device to a server with its own key, and the devices linked to
// a server. The work is in the Rust code all apps share (server/src/gateway.rs).

/// A device or server linked with its own key.
struct LinkedDevice: Codable, Identifiable, Equatable {
    let id: String
    let name: String
    let kind: String
    /// "full", "listen", "sync" or "backups".
    let permission: String
    /// "Security chip" or "Software key".
    let key: String
    let approved_by: String
    var last_seen: Int64?
    /// "home", "vpn" or "public".
    var route: String?
}

/// A device waiting for approval; `digits` must be the same on its screen.
/// Something another device did away from home.
struct LinkEvent: Codable, Equatable {
    let at: Int64
    let who: String
    let what: String
}

struct LinkRequest: Codable, Identifiable, Equatable {
    let id: String
    let name: String
    let kind: String
    let wants: String
    let digits: String
}

struct LinkCode: Codable {
    let code: String
    let seconds: Int
    let addresses: [String]
    var qr_rows: [String]?
}

/// This device's link. `route`: "Home network", "VPN"…; nil while not connected.
struct LinkConnection: Codable {
    let name: String
    let device: String
    var route: String?
    let never_public: Bool
}

/// One line of "Test connection". `ok` is nil when it isn't needed or can't be told.
struct LinkTest: Codable {
    var ok: Bool?
    let what: String
    let note: String
}

/// The first request that wasn't there `before` the code was shown: that one used this code.
func newRequest(before: Set<String>, now: [LinkRequest]) -> LinkRequest? { now.first { !before.contains($0.id) } }

/// What went wrong, in plain words.
func linkError(_ e: Error) -> String {
    if case let VaultError.Other(detail) = e { return detail }
    return e.localizedDescription
}

/// Asks the server at `address` to link this device (without a code, only while it's linking); both screens then show the same digits.
@MainActor
func askLink(_ address: String, code: String) async throws -> (digits: String, id: String) {
    let name = UIDevice.current.name
    let kind = UIDevice.current.userInterfaceIdiom == .pad ? "tablet" : "phone"
    let r = try await Task.detached { try linkBegin(address: address, code: code, name: name, kind: kind) }.value
    return (r.digits, r.id)
}

/// Turns a token sign-in into a proper link. This device is trusted already
/// (its token is an admin's, at home), so it approves itself, after checking
/// that the server saw the same number.
@MainActor
func upgradeLink(_ app: AppModel) async throws {
    guard let api = app.api else { throw ApiError(status: 0, message: "Can't reach the server") }
    let asked = try await askLink(api.conn.url, code: try await api.newLinkCode().code)
    let waiting = try await api.linkRequests().first { $0.id == asked.id }
    guard waiting?.digits == asked.digits else {
        if waiting != nil { try await api.denyLink(asked.id) }
        throw ApiError(status: 0, message: "Something on the network got in between, so nothing was changed.")
    }
    try await api.approveLink(asked.id, permission: "full")
    // Downloads and the kept library stay filed under the old address.
    try await app.finishLink(key: api.conn.filed)
}

/// "Confirm it's you": asked before risky things on a linked server, such as
/// deleting songs. A system alert, because a sheet can already be open.
@MainActor
enum ConfirmYou {
    static weak var app: AppModel?
    private static var asking: Task<Bool, Never>?

    /// Two at once share one question.
    static func ask() async -> Bool {
        if let t = asking { return await t.value }
        let t = Task { await question() }
        asking = t
        let ok = await t.value
        asking = nil
        return ok
    }

    private static func question() async -> Bool {
        guard let app else { return false }
        let p = app.activeProfile
        guard let p, let lock = p.lock else {
            return await alert("This changes something important on your server. Give your profile a PIN or password to have it asked here.", lock: nil) != nil
        }
        if Biometrics.isOn(p.id) {
            let id = p.id
            let r = await Task.detached(priority: .userInitiated) { Biometrics.read(id, reason: "Confirm it’s you") }.value
            if case let .secret(s) = r, await app.verifyNormalSecret(s) { return true }
        }
        var why = "This changes something important on your server."
        while true {
            guard let typed = await alert(why, lock: lock) else { return false }
            if await app.verifyNormalSecret(typed) { return true }
            why = lock == "pin" ? "That PIN isn’t right." : "That password isn’t right."
        }
    }

    /// What was typed ("" without a lock), or nil when cancelled.
    private static func alert(_ why: String, lock: String?) async -> String? {
        guard let top = topController() else { return nil }
        return await withCheckedContinuation { done in
            let a = UIAlertController(title: "Confirm it’s you", message: why, preferredStyle: .alert)
            if let lock {
                a.addTextField { f in
                    f.isSecureTextEntry = true
                    f.placeholder = lock == "pin" ? "Your PIN" : "Your password"
                    f.keyboardType = lock == "pin" ? .numberPad : .default
                }
            }
            a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in done.resume(returning: nil) })
            a.addAction(UIAlertAction(title: "Confirm", style: .default) { [weak a] _ in done.resume(returning: a?.textFields?.first?.text ?? "") })
            top.present(a, animated: true)
        }
    }

    private static func topController() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        var top = scene?.keyWindow?.rootViewController
        while let next = top?.presentedViewController, !next.isBeingDismissed { top = next }
        return top
    }
}
