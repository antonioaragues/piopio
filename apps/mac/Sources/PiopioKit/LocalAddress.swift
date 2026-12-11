import Darwin
import Foundation

/// This Mac and private networks, for Piopio's browser (docs/spec/22 §4.1, §6): which hosts are local, the canonical
/// spelling of a host (so `127.1`, `2130706433`, `0x7f000001` and `localhost.` are the addresses they reach), and the
/// WebKit content rules that keep a tab's every load (frames, scripts, images, fetches, WebSockets) off them. One list
/// for the page check and the rules, so a range added here is kept out everywhere. Mirrors the engine's
/// `isPrivateAddress` (packages/engine/src/tools/web.ts).
public enum LocalAddress {
    /// The host as the network sees it: lowercase, without brackets or trailing dots; an IPv4 address in any form
    /// `inet_aton` reads (decimal, hex, octal, fewer than four parts) as dotted decimal, an IPv6 one in its short form.
    public static func canonicalHost(_ host: String) -> String {
        var h = host.lowercased()
        if h.hasPrefix("["), h.hasSuffix("]") { h = String(h.dropFirst().dropLast()) }
        while h.hasSuffix("."), h.count > 1 { h.removeLast() }
        if let v4 = ipv4(h) { return dotted(v4) }
        if let v6 = ipv6(h) { return shortIPv6(v6) }
        return h
    }

    /// A host this Mac or a private network answers: local names, and every address outside the public ranges.
    public static func isLocal(_ host: String) -> Bool {
        let h = canonicalHost(host)
        if h.isEmpty || h == "localhost" || h.hasSuffix(".localhost") || h.hasSuffix(".local") || h.hasSuffix(".internal") { return true }
        if let v4 = ipv4(h) { return privateIPv4(v4) }
        if let v6 = ipv6(h) { return privateIPv6(v6) }
        return false
    }

    // MARK: Content rules

    /// Hosts the rules block, as WebKit's URL filters write them (no "|": one rule each). WebKit matches the URL as its
    /// parser writes it, so IPv4 is dotted decimal and IPv6 is in short form, lowercase.
    static let blockedHosts: [String] = {
        let names = [#"localhost\.?[:/]"#, #"[^/]*\.localhost\.?[:/]"#, #"[^/]*\.local\.?[:/]"#, #"[^/]*\.internal\.?[:/]"#]
        // IPv4: this network, loopback, private, shared, link-local, IETF, benchmarking, multicast and reserved. Each
        // prefix is followed by digits and dots only, so a name like `10.example.com` isn't one.
        let v4 = [
            #"0\."#, #"127\."#, #"10\."#, #"192\.168\."#, #"169\.254\."#, #"192\.0\.0\."#, #"198\.1[89]\."#,
            #"172\.1[6-9]\."#, #"172\.2[0-9]\."#, #"172\.3[01]\."#,
            #"100\.6[4-9]\."#, #"100\.[7-9][0-9]\."#, #"100\.1[01][0-9]\."#, #"100\.12[0-7]\."#,
            #"22[4-9]\."#, #"2[3-4][0-9]\."#, #"25[0-5]\."#,
        ].map { $0 + #"[0-9.]*[:/]"# }
        // IPv6: anything but global unicast (2000::/3, whose first group has four digits and starts with 2 or 3):
        // ::, ::1, ::ffff:…, fc00::/7, fe80::/10, NAT64 and the rest. Then the global ranges that aren't public.
        let v6 = [#"\[[^23]"#, #"\[[0-9a-f]?[0-9a-f]?[0-9a-f]?:"#, #"\[2001:db8:"#, #"\[2002:"#, #"\[2001::"#, #"\[2001:0:"#]
        return names + v4 + v6
    }()

    /// The content rules: every load to a local host is blocked, except the `allowing` addresses ("localhost:5173",
    /// as the project preview lists them; `localhost` also allows `0.0.0.0` on the same port).
    public static func contentRules(allowing: Set<String> = []) -> String {
        var rules: [[String: Any]] = blockedHosts.map { ["trigger": ["url-filter": "^[a-z]+://([^/@]*@)?\($0)"], "action": ["type": "block"]] }
        for target in allowing.sorted() {
            guard let colon = target.lastIndex(of: ":"), let port = Int(target[target.index(after: colon)...]) else { continue }
            let host = canonicalHost(String(target[..<colon]))
            for name in host == "localhost" ? ["localhost", "0.0.0.0"] : [host] {
                let h = NSRegularExpression.escapedPattern(for: name.contains(":") ? "[\(name)]" : name)
                var filters = [#"^[a-z]+://([^/@]*@)?"# + h + ":\(port)[/?#]"]
                // The default port isn't written in the URL.
                if port == 80 { filters.append(#"^(http|ws)://([^/@]*@)?"# + h + "[/?#]") }
                if port == 443 { filters.append(#"^(https|wss)://([^/@]*@)?"# + h + "[/?#]") }
                for f in filters { rules.append(["trigger": ["url-filter": f], "action": ["type": "ignore-previous-rules"]]) }
            }
        }
        // Encoded, not spliced: the filters' backslashes have to be escaped in JSON.
        let data = (try? JSONSerialization.data(withJSONObject: rules, options: [.sortedKeys])) ?? Data("[]".utf8)
        return String(decoding: data, as: UTF8.self)
    }

    // MARK: Addresses

    /// An IPv4 address as `inet_aton` reads it (what `connect` would reach), host byte order.
    static func ipv4(_ h: String) -> UInt32? {
        guard !h.isEmpty, h.allSatisfy({ $0.isHexDigit || $0 == "." || $0 == "x" }) else { return nil }
        var addr = in_addr()
        guard inet_aton(h, &addr) != 0 else { return nil }
        return UInt32(bigEndian: addr.s_addr)
    }

    static func ipv6(_ h: String) -> [UInt8]? {
        guard h.contains(":") else { return nil }
        var addr = in6_addr()
        guard inet_pton(AF_INET6, h, &addr) == 1 else { return nil }
        return withUnsafeBytes(of: addr) { Array($0) }
    }

    static func dotted(_ a: UInt32) -> String {
        "\(a >> 24).\((a >> 16) & 255).\((a >> 8) & 255).\(a & 255)"
    }

    static func shortIPv6(_ bytes: [UInt8]) -> String {
        var addr = in6_addr()
        withUnsafeMutableBytes(of: &addr) { $0.copyBytes(from: bytes) }
        var buffer = [CChar](repeating: 0, count: Int(INET6_ADDRSTRLEN))
        guard inet_ntop(AF_INET6, &addr, &buffer, socklen_t(buffer.count)) != nil else { return "" }
        return String(decoding: buffer.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }, as: UTF8.self)
    }

    static func privateIPv4(_ a: UInt32) -> Bool {
        let (o1, o2, o3) = (a >> 24, (a >> 16) & 255, (a >> 8) & 255)
        switch (o1, o2) {
        case (0, _), (10, _), (127, _), (169, 254), (192, 168): return true
        case (172, 16...31), (100, 64...127), (198, 18...19): return true
        case (192, 0) where o3 == 0 || o3 == 2: return true
        case (198, 51) where o3 == 100: return true
        case (203, 0) where o3 == 113: return true
        default: return o1 >= 224
        }
    }

    static func privateIPv6(_ b: [UInt8]) -> Bool {
        // IPv4-mapped (::ffff:a.b.c.d): the IPv4 address decides.
        if b[0..<10].allSatisfy({ $0 == 0 }), b[10] == 0xff, b[11] == 0xff {
            return privateIPv4(UInt32(b[12]) << 24 | UInt32(b[13]) << 16 | UInt32(b[14]) << 8 | UInt32(b[15]))
        }
        // Global unicast only (2000::/3), less documentation, 6to4 and Teredo.
        guard b[0] & 0xe0 == 0x20 else { return true }
        if b[0] == 0x20, b[1] == 0x01, b[2] == 0x0d, b[3] == 0xb8 { return true }
        if b[0] == 0x20, b[1] == 0x02 { return true }
        if b[0] == 0x20, b[1] == 0x01, b[2] == 0, b[3] == 0 { return true }
        return false
    }
}
