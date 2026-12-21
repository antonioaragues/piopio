import CryptoKit
import Foundation
import PiopioKit
import Security

/// The lines both sides sign and seal (packages/protocol/src/phone.ts; docs/spec/57 §5.1, §5.2).
enum PhoneWire {
    /// What this app speaks with a Mac, and the oldest Mac it takes (PP15).
    static let version = 1, oldestMac = 1

    static func request(phone: String, mac: String, epoch: String, nonce: String, at: Int, call: String) -> String {
        ["piopio-phone-v1", phone, mac, epoch, nonce, String(at), call].joined(separator: "\n")
    }
    static func seal(code: String, publicKey: String, name: String) -> String { ["piopio-pair-v1", code, publicKey, name].joined(separator: "\n") }
    static func accepted(code: String, phone: String, mac: String) -> String { ["piopio-paired-v1", code, phone, mac].joined(separator: "\n") }
    static func hmac(_ secret: Data, _ text: String) -> String {
        Data(HMAC<SHA256>.authenticationCode(for: Data(text.utf8), using: SymmetricKey(data: secret))).base64URL
    }
}

extension Data {
    var base64URL: String { base64EncodedString().replacing("+", with: "-").replacing("/", with: "_").replacing("=", with: "") }
    init?(base64URL text: String) {
        let plain = text.replacing("-", with: "+").replacing("_", with: "/")
        self.init(base64Encoded: plain + String(repeating: "=", count: (4 - plain.count % 4) % 4))
    }
}

/// What the Mac's QR code says (Settings › Cloud › Phones): where your cloud is, a code it takes once, and a secret it
/// never sees.
public struct PairingCode: Sendable, Hashable, Identifiable {
    public let cloud: URL
    public let macName: String
    let code: String, secret: Data, mac: String, pin: String?
    public var id: String { code }
    /// Your cloud's address as a person reads it.
    public var host: String { cloud.host() ?? cloud.absoluteString }

    private struct Wire: Decodable { let v: Int; let u: String; let c: String; let s: String; let m: String; let n: String; let f: String? }

    public init(_ text: String) throws {
        guard let parts = URLComponents(string: text), parts.scheme == "piopio", parts.host == "pair",
              let d = parts.queryItems?.first(where: { $0.name == "d" })?.value.flatMap({ Data(base64URL: $0) }),
              let w = try? JSONDecoder().decode(Wire.self, from: d) else { throw EngineError(code: "INVALID", message: "That isn't Piopio's code. Scan the one in Settings › Cloud on your Mac.") }
        guard w.v == PhoneWire.version else { throw EngineError(code: "INVALID", message: w.v > PhoneWire.version ? "Update Piopio on this iPhone, then scan again." : "Update Piopio on your Mac, then scan again.") }
        // Your cloud by https; plain http only for one on this same machine (a simulator's Mac).
        guard let cloud = URL(string: w.u), let host = cloud.host(), cloud.scheme == "https" || (cloud.scheme == "http" && ["localhost", "127.0.0.1"].contains(host)),
              let secret = Data(base64URL: w.s), secret.count == 32 else { throw EngineError(code: "INVALID", message: "That code isn't complete. Show a new one on your Mac.") }
        self.cloud = cloud; macName = w.n; code = w.c; self.secret = secret; mac = w.m; pin = w.f
    }
}

/// This phone's signing key (PP3): made in the Secure Enclave, where it stays; what's kept is a reference only this
/// phone's enclave can open.
public struct PhoneKey: Sendable {
    private enum Key: Sendable { case enclave(SecureEnclave.P256.Signing.PrivateKey), software(P256.Signing.PrivateKey) }
    private let key: Key

    public init() throws {
        if SecureEnclave.isAvailable { key = .enclave(try SecureEnclave.P256.Signing.PrivateKey()) } else { key = .software(try Self.withoutEnclave { P256.Signing.PrivateKey() }) }
    }
    init(stored: Data) throws {
        if SecureEnclave.isAvailable { key = .enclave(try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: stored)) }
        else { key = .software(try Self.withoutEnclave { try P256.Signing.PrivateKey(rawRepresentation: stored) }) }
    }
    /// Every iPhone has an enclave; the simulator and the Mac's tests may not.
    private static func withoutEnclave<T>(_ make: () throws -> T) throws -> T {
        #if targetEnvironment(simulator) || os(macOS)
        return try make()
        #else
        throw EngineError(code: "INVALID", message: "This device has no Secure Enclave, so it can't be paired.")
        #endif
    }

    var stored: Data { switch key { case .enclave(let k): k.dataRepresentation; case .software(let k): k.rawRepresentation } }
    var publicKey: String { switch key { case .enclave(let k): k.publicKey.x963Representation.base64URL; case .software(let k): k.publicKey.x963Representation.base64URL } }
    func sign(_ text: String) throws -> String {
        let data = Data(text.utf8)
        return switch key { case .enclave(let k): try k.signature(for: data).rawRepresentation.base64URL; case .software(let k): try k.signature(for: data).rawRepresentation.base64URL }
    }
}

/// A finished pairing, as this phone keeps it.
public struct PhoneIdentity: Codable, Sendable, Hashable {
    public let id: String
    public let cloud: URL
    public let macName: String
    let token: String, mac: String, pin: String?, key: Data
    /// What the Mac keeps too, made from the code's secret: end-to-end encryption can start from it without pairing again.
    let shared: String

    /// Pairs with the Mac whose code this is (57 §5.1).
    public static func pair(_ code: PairingCode, name: String) async throws -> PhoneIdentity {
        struct Ask: Encodable { let code, publicKey, name, seal: String }
        struct Paired: Decodable { let id, token, seal: String }
        struct Refused: Decodable { let error: String }
        let key = try PhoneKey()
        let name = String(name.components(separatedBy: .controlCharacters).joined().prefix(60))
        var request = URLRequest(url: code.cloud.appending(path: "v1/phone/pair"), timeoutInterval: 30)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.httpBody = try JSONEncoder().encode(Ask(code: code.code, publicKey: key.publicKey, name: name, seal: PhoneWire.hmac(code.secret, PhoneWire.seal(code: code.code, publicKey: key.publicKey, name: name))))
        let session = URLSession(configuration: .ephemeral, delegate: PinnedTrust(pin: code.pin), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        let (data, response): (Data, URLResponse)
        do { (data, response) = try await session.data(for: request) } catch { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Couldn't reach your cloud at \(code.host). \(error.localizedDescription)") }
        guard (response as? HTTPURLResponse)?.statusCode == 200, let paired = try? JSONDecoder().decode(Paired.self, from: data) else {
            throw EngineError(code: "AUTH", message: (try? JSONDecoder().decode(Refused.self, from: data).error) ?? "Your cloud didn't understand. Update it in Settings › Cloud on your Mac.")
        }
        // The Mac's own seal: the cloud can't say yes for it.
        guard paired.seal == PhoneWire.hmac(code.secret, PhoneWire.accepted(code: code.code, phone: paired.id, mac: code.mac)) else {
            throw EngineError(code: "AUTH", message: "The answer didn't come from your Mac. Nothing was paired: check your cloud, then show a new code.")
        }
        return PhoneIdentity(id: paired.id, cloud: code.cloud, macName: code.macName, token: paired.token, mac: code.mac, pin: code.pin, key: key.stored, shared: PhoneWire.hmac(code.secret, "piopio-shared-v1"))
    }

    // MARK: Kept in the Keychain, on this phone only

    private static var item: [String: Any] { [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "app.piopio.phone", kSecAttrAccount as String: "pairing", kSecUseDataProtectionKeychain as String: true] }

    public static func saved() -> PhoneIdentity? {
        var out: CFTypeRef?
        guard SecItemCopyMatching(item.merging([kSecReturnData as String: true]) { $1 } as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return try? JSONDecoder().decode(PhoneIdentity.self, from: data)
    }

    public func save() throws {
        Self.forget()
        let status = SecItemAdd(Self.item.merging([kSecValueData as String: try JSONEncoder().encode(self), kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]) { $1 } as CFDictionary, nil)
        guard status == errSecSuccess else { throw EngineError(code: "INTERNAL", message: "Couldn't keep the pairing in the Keychain (\(status)).") }
    }

    public static func forget() { SecItemDelete(item as CFDictionary) }
}

/// Your own server's certificate, taken only if it's the one the Mac's code named; without a pin (Cloudflare), any the
/// system trusts.
final class PinnedTrust: NSObject, URLSessionDelegate, Sendable {
    private let pin: String?
    init(pin: String?) { self.pin = pin }

    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge) async -> (URLSession.AuthChallengeDisposition, URLCredential?) {
        guard let pin, challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust, let trust = challenge.protectionSpace.serverTrust else { return (.performDefaultHandling, nil) }
        guard let leaf = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first else { return (.cancelAuthenticationChallenge, nil) }
        let print = SHA256.hash(data: SecCertificateCopyData(leaf) as Data).map { String(format: "%02x", $0) }.joined()
        return print == pin ? (.useCredential, URLCredential(trust: trust)) : (.cancelAuthenticationChallenge, nil)
    }
}
