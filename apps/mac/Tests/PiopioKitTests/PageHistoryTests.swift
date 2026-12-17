import PiopioKit
import Testing

struct PageHistoryTests {
    private let all: (String) -> Bool = { _ in true }

    /// Home → A → B, opened by hand.
    private func visited() -> PageHistory {
        var h = PageHistory()
        h.leave("home")
        h.leave("a")
        return h
    }

    @Test func backAndForwardWalkTheWayYouCame() {
        var h = visited()
        #expect(h.goBack(from: "b", isValid: all) == "a")
        #expect(h.goBack(from: "a", isValid: all) == "home")
        #expect(h.goBack(from: "home", isValid: all) == nil)
        #expect(h.goForward(from: "home", isValid: all) == "a")
        #expect(h.goForward(from: "a", isValid: all) == "b")
        #expect(h.goForward(from: "b", isValid: all) == nil)
        #expect(h.backTarget(from: "b", isValid: all) == "a")
    }

    @Test func openingSomethingNewEmptiesForward() {
        var h = visited()
        _ = h.goBack(from: "b", isValid: all)
        #expect(h.forwardTarget(from: "a", isValid: all) == "b")
        h.leave("a")
        #expect(h.forward.isEmpty)
        #expect(h.backTarget(from: "c", isValid: all) == "a")
    }

    @Test func pagesYouPassThroughAreNeverReturnedTo() {
        var h = PageHistory()
        h.leave("home")
        h.leave(nil)  // left a start page for the new conversation
        #expect(h.goBack(from: "chat:1", isValid: all) == "home")
        // Back from a start page: it isn't kept for Forward either.
        var g = PageHistory()
        g.leave("home")
        #expect(g.goBack(from: nil, isValid: all) == "home")
        #expect(g.forward.isEmpty)
    }

    @Test func goneAndCurrentPlacesAreSkipped() {
        var h = PageHistory()
        h.leave("home")
        h.leave("chat:gone")
        h.leave("a")
        let valid: (String) -> Bool = { $0 != "chat:gone" }
        // "a" is where you are again (back through a start page): not a step.
        #expect(h.backList(from: "a", isValid: valid) == ["home"])
        #expect(h.goBack(from: "a", isValid: valid) == "home")
        #expect(!h.back.contains("chat:gone"))
    }

    @Test func jumpingFromTheMenuKeepsThePassedPlacesForForward() {
        var h = PageHistory()
        for page in ["home", "a", "b", "c"] { h.leave(page) }
        #expect(h.backList(from: "d", isValid: all) == ["c", "b", "a", "home"])
        #expect(h.goBack(to: "a", from: "d", isValid: all) == "a")
        #expect(h.forwardList(from: "a", isValid: all) == ["b", "c", "d"])
        #expect(h.goForward(to: "d", from: "a", isValid: all) == "d")
        #expect(h.backList(from: "d", isValid: all) == ["c", "b", "a", "home"])
        #expect(h.goBack(to: "nowhere", from: "d", isValid: all) == nil)
    }

    @Test func keepsTheLastFifty() {
        var h = PageHistory()
        for i in 0..<80 { h.leave("p\(i)") }
        #expect(h.back.count == PageHistory.limit)
        #expect(h.back.first == "p30")
        h.leave("p79")
        #expect(h.back.count == PageHistory.limit)  // no repeat of the last one
    }
}
