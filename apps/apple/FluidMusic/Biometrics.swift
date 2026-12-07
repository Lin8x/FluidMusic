import Foundation
import LocalAuthentication
import Security

/// Face ID / Touch ID unlock, per profile and only on this device.
///
/// When someone turns it on (right after typing their PIN or password), the
/// secret goes into the Keychain behind biometrics: readable only after Face
/// ID or Touch ID succeeds, only while the device has a passcode, never synced
/// or backed up, and gone when enrolled faces or fingers change. Unlocking
/// reads it back and opens the profile with the normal vault call. It only
/// ever opens normal mode, never decoy mode. Changing or removing the lock
/// deletes it.
enum Biometrics {
    private static let service = "io.github.lin8x.fluidmusic.biometric"
    private static func flagKey(_ id: String) -> String { "fm.bio.\(id)" }

    enum Kind { case none, faceID, touchID, opticID }

    /// What this device has (nil when biometrics can't be used right now).
    static var kind: Kind {
        let ctx = LAContext()
        var err: NSError?
        guard ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &err) else { return .none }
        switch ctx.biometryType {
        case .faceID: return .faceID
        case .touchID: return .touchID
        case .opticID: return .opticID
        default: return .none
        }
    }

    static var available: Bool { kind != .none }

    /// "Face ID", "Touch ID" or "Optic ID".
    static var name: String {
        switch kind {
        case .touchID: return "Touch ID"
        case .opticID: return "Optic ID"
        default: return "Face ID"
        }
    }

    /// Whether this profile has it turned on here (doesn't prompt).
    static func isOn(_ profileId: String) -> Bool { UserDefaults.standard.bool(forKey: flagKey(profileId)) }

    enum StoreError: Error { case unavailable, failed(OSStatus) }

    /// Stores the profile's normal PIN or password behind biometrics.
    static func store(_ profileId: String, secret: String) throws {
        remove(profileId)
        var cfErr: Unmanaged<CFError>?
        // Biometrics also need a device passcode, which "when passcode set" requires.
        guard available, let access = SecAccessControlCreateWithFlags(kCFAllocatorDefault, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly,
                                                           .biometryCurrentSet, &cfErr) else {
            throw StoreError.unavailable
        }
        let add: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: profileId,
            kSecValueData as String: Data(secret.utf8),
            kSecAttrAccessControl as String: access,
            kSecAttrSynchronizable as String: false,
        ]
        let status = SecItemAdd(add as CFDictionary, nil)
        if status == errSecSuccess {
            UserDefaults.standard.set(true, forKey: flagKey(profileId))
            return
        }
        throw StoreError.failed(status)
    }

    enum ReadResult {
        case secret(String)
        /// Cancelled, or Face ID didn't match: nothing changes.
        case cancelled
        /// The stored secret is gone (faces or fingers changed): turn it on again.
        case gone
    }

    /// Asks for Face ID / Touch ID and reads the secret back. Call off the main thread.
    static func read(_ profileId: String, reason: String) -> ReadResult {
        let ctx = LAContext()
        ctx.localizedReason = reason
        ctx.localizedFallbackTitle = ""
        let q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: profileId,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
            kSecUseAuthenticationContext as String: ctx,
        ]
        var out: CFTypeRef?
        let status = SecItemCopyMatching(q as CFDictionary, &out)
        switch status {
        case errSecSuccess:
            guard let d = out as? Data, let s = String(data: d, encoding: .utf8), !s.isEmpty else { return .gone }
            return .secret(s)
        case errSecItemNotFound:
            return .gone
        default:
            // errSecUserCanceled, errSecAuthFailed, errSecInteractionNotAllowed…
            return .cancelled
        }
    }

    /// Deletes it (lock changed or removed, profile removed, or turned off).
    static func remove(_ profileId: String) {
        let q: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: profileId,
        ]
        SecItemDelete(q as CFDictionary)
        UserDefaults.standard.removeObject(forKey: flagKey(profileId))
    }
}
