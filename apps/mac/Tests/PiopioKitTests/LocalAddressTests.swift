import Foundation
import Testing
@testable import PiopioKit

@Test func everySpellingOfALocalAddressIsLocal() {
    for host in [
        "localhost", "LOCALHOST", "localhost.", "app.localhost", "app.localhost.", "printer.local", "db.internal",
        "127.0.0.1", "127.1", "2130706433", "0x7f000001", "0177.0.0.1", "0", "0.0.0.0",
        "10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "198.18.0.1", "224.0.0.1", "255.255.255.255",
        "[::1]", "::1", "[::]", "[::ffff:127.0.0.1]", "[::ffff:7f00:1]", "[::ffff:192.168.0.1]", "[fe80::1]", "[fd00::1]", "[64:ff9b::7f00:1]", "[2001:db8::1]", "[2002:7f00:1::]",
    ] {
        #expect(LocalAddress.isLocal(host), "\(host)")
    }
    for host in ["example.com", "8.8.8.8", "172.32.0.1", "100.128.0.1", "[2001:4860:4860::8888]", "[::ffff:8.8.8.8]", "10.example.com", "deadbeef.com"] {
        #expect(!LocalAddress.isLocal(host), "\(host)")
    }
}

@Test func hostsAreWrittenAsTheNetworkSeesThem() {
    #expect(LocalAddress.canonicalHost("2130706433") == "127.0.0.1")
    #expect(LocalAddress.canonicalHost("0x7f000001") == "127.0.0.1")
    #expect(LocalAddress.canonicalHost("127.1") == "127.0.0.1")
    #expect(LocalAddress.canonicalHost("LocalHost.") == "localhost")
    #expect(LocalAddress.canonicalHost("[::FFFF:127.0.0.1]") == "::ffff:127.0.0.1")
    #expect(LocalAddress.canonicalHost("Example.COM") == "example.com")
}

/// The rules' filters, read as WebKit reads them (it matches the URL as its parser writes it: dotted IPv4, short IPv6).
@Test func theContentRulesBlockLocalLoadsButTheAllowedOnes() throws {
    struct Rule: Decodable {
        struct Trigger: Decodable { let urlFilter: String; enum CodingKeys: String, CodingKey { case urlFilter = "url-filter" } }
        struct Action: Decodable { let type: String }
        let trigger: Trigger
        let action: Action
    }
    func blocked(_ url: String, allowing: Set<String> = []) throws -> Bool {
        let rules = try JSONDecoder().decode([Rule].self, from: Data(LocalAddress.contentRules(allowing: allowing).utf8))
        var verdict = false
        for rule in rules {
            let re = try NSRegularExpression(pattern: rule.trigger.urlFilter, options: [.caseInsensitive])
            guard re.firstMatch(in: url, range: NSRange(url.startIndex..., in: url)) != nil else { continue }
            verdict = rule.action.type == "block"
        }
        return verdict
    }
    for url in [
        "http://localhost/", "http://localhost.:8080/", "http://app.localhost./x", "ws://localhost:5173/", "http://127.0.0.1:3000/",
        "http://0.0.0.0:3000/", "http://172.20.1.1/", "http://100.100.100.100/", "http://192.168.1.1/admin", "http://user@10.0.0.1/",
        "http://[::]:8080/", "http://[::1]/", "http://[::ffff:7f00:1]/", "http://[fe80::1]/", "http://[64:ff9b::7f00:1]/", "http://[2001:db8::1]/", "https://255.255.255.255/",
    ] {
        #expect(try blocked(url), "\(url)")
    }
    for url in ["https://example.com/", "https://10.example.com/", "https://250.com/", "http://8.8.8.8/", "https://[2001:4860:4860::8888]/", "https://local.example/"] {
        #expect(try !blocked(url), "\(url)")
    }
    // The project preview: its own addresses, and nothing else local (another port, the router).
    let preview: Set<String> = ["localhost:5173", "127.0.0.1:5173"]
    #expect(try !blocked("http://localhost:5173/", allowing: preview))
    #expect(try !blocked("ws://localhost:5173/?token=x", allowing: preview))
    #expect(try !blocked("http://0.0.0.0:5173/src/main.ts", allowing: preview))
    #expect(try !blocked("http://127.0.0.1:5173/", allowing: preview))
    #expect(try blocked("http://localhost:51730/", allowing: preview))
    #expect(try blocked("http://localhost:8080/", allowing: preview))
    #expect(try blocked("http://192.168.1.1/", allowing: preview))
    #expect(try !blocked("http://localhost/", allowing: ["localhost:80"]))
}
