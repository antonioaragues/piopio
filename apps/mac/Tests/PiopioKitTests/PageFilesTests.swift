import Foundation
import Testing
@testable import PiopioKit

// Security audit 2026-12-11, M-3: an HTML page in the file viewer names its own files; only those in the folder it may
// read are watched or opened, and only so many.
@Test func aPageReachesOnlyTheFilesOfItsOwnFolder() throws {
    let base = FileManager.default.temporaryDirectory.appendingPathComponent("pagefiles-\(UUID().uuidString)").resolvingSymlinksInPath()
    let home = base.appendingPathComponent("home")
    let site = home.appendingPathComponent("Downloads/site")
    try FileManager.default.createDirectory(at: site.appendingPathComponent("css"), withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: base) }
    let page = site.appendingPathComponent("index.html")

    #expect(PageFiles.readable(for: page, home: home).path == site.path)
    #expect(PageFiles.allows(site.appendingPathComponent("css/app.css"), page: page, home: home))
    #expect(PageFiles.allows(URL(string: "\(page.absoluteString)#intro")!, page: page, home: home))
    #expect(!PageFiles.allows(home.appendingPathComponent(".ssh/id_ed25519"), page: page, home: home))
    #expect(!PageFiles.allows(site.appendingPathComponent("../../.ssh/id_ed25519"), page: page, home: home))
    #expect(!PageFiles.allows(home.appendingPathComponent("Downloads/site-other/x.css"), page: page, home: home))
    #expect(!PageFiles.allows(URL(string: "https://example.com/app.css")!, page: page, home: home))

    // A page right in the home folder reads only itself.
    let loose = home.appendingPathComponent("page.html")
    #expect(PageFiles.readable(for: loose, home: home).path == loose.path)
    #expect(!PageFiles.allows(home.appendingPathComponent("notes.txt"), page: loose, home: home))

    // Each file once, at most `maxWatched`, none from elsewhere.
    let many = (0..<200).map { site.appendingPathComponent("f\($0).css") }
    let named = [page, page, home.appendingPathComponent(".aws/credentials")] + many
    let watched = PageFiles.watchable(named, page: page, home: home)
    #expect(watched.count == PageFiles.maxWatched)
    #expect(watched.first == page)
    #expect(!watched.contains { $0.path.contains(".aws") })
}
