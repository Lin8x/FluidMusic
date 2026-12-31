import CryptoKit
import FluidVault
import Foundation

/// Keeps the key this device signs its requests with in the Secure Enclave,
/// so it can't be copied off the device, and encrypts the link's file with a
/// key from the Keychain.
final class PhoneChip: SecurityChip, @unchecked Sendable {
    private func account(_ name: String) -> String { "link-key-\(name)" }

    func make(name: String) -> Data? {
        // Needs to sign while the screen is locked too, for music in the background.
        guard SecureEnclave.isAvailable,
              let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly, .privateKeyUsage, nil),
              let key = try? SecureEnclave.P256.Signing.PrivateKey(accessControl: access),
              // Only the Secure Enclave of this device can use what's kept here.
              Keychain.set(account(name), key.dataRepresentation) else { return nil }
        return key.publicKey.x963Representation
    }

    func sign(name: String, msg: Data) -> Data? {
        guard let d = Keychain.get(account(name)), let key = try? SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: d) else { return nil }
        return try? key.signature(for: msg).derRepresentation
    }

    func forget(name: String) { Keychain.set(account(name), nil) }

    /// Made on first use.
    private func fileKey(make: Bool) -> SymmetricKey? {
        if let d = Keychain.get("link-file-key") { return SymmetricKey(data: d) }
        guard make else { return nil }
        let k = SymmetricKey(size: .bits256)
        return Keychain.set("link-file-key", k.withUnsafeBytes { Data($0) }) ? k : nil
    }

    func seal(plain: Data) -> Data? { fileKey(make: true).flatMap { try? AES.GCM.seal(plain, using: $0).combined } }

    func unseal(sealed: Data) -> Data? {
        guard let k = fileKey(make: false), let box = try? AES.GCM.SealedBox(combined: sealed) else { return nil }
        return try? AES.GCM.open(box, using: k)
    }
}
